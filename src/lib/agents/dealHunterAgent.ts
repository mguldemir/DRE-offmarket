import { SupabaseClient } from "@supabase/supabase-js";
import { computeDealScore } from "@/lib/scoring/dealScoreV2";

interface AgentResult {
  propertiesScored: number;
  newHot: number;
  alertsCreated: number;
  errors: string[];
}

export async function runDealHunterAgent(
  supabase: SupabaseClient
): Promise<AgentResult> {
  const result: AgentResult = {
    propertiesScored: 0,
    newHot: 0,
    alertsCreated: 0,
    errors: [],
  };

  // 1. Fetch all properties
  const { data: properties, error: propErr } = await supabase
    .from("properties")
    .select("id, county, deal_score, first_hot_at, lead_status");

  if (propErr || !properties) {
    result.errors.push(`Failed to fetch properties: ${propErr?.message}`);
    return result;
  }

  for (const prop of properties) {
    try {
      // 2. Fetch signals for this property
      const { data: signals } = await supabase
        .from("tax_signals")
        .select("signal_type, stage")
        .eq("property_id", prop.id);

      // 3. Fetch PropStream data if linked
      const { data: psRecords } = await supabase
        .from("propstream_records")
        .select("equity_percent, absentee_owner, vacant, owner_occupied")
        .eq("property_id", prop.id)
        .limit(1);

      const ps = psRecords?.[0];

      // 4. Compute score
      const scoreResult = computeDealScore({
        signals: signals || [],
        equity_percent: ps?.equity_percent,
        absentee_owner: ps?.absentee_owner,
        vacant: ps?.vacant,
        owner_occupied: ps?.owner_occupied,
        county: prop.county,
      });

      // 5. Update property
      const wasHot = prop.deal_score >= 85;
      const isNowHot = scoreResult.score >= 85;
      const updateData: Record<string, unknown> = {
        deal_score: scoreResult.score,
        score_breakdown: scoreResult,
        last_scored_at: new Date().toISOString(),
      };

      if (isNowHot && !prop.first_hot_at) {
        updateData.first_hot_at = new Date().toISOString();
      }

      // Newly HOT properties go to research_pending for manual review —
      // never auto-queued for outreach. lead_status defaults to 'new' (not
      // null) in the schema, so only advance it from that untouched default;
      // never overwrite a status a human has already moved further along.
      if (isNowHot && !wasHot && prop.lead_status === "new") {
        updateData.lead_status = "research_pending";
      }

      await supabase.from("properties").update(updateData).eq("id", prop.id);
      result.propertiesScored++;

      // 6. Detect newly HOT
      if (isNowHot && !wasHot) {
        result.newHot++;

        // Create deal alert
        await supabase.from("deal_alerts").insert({
          property_id: prop.id,
          alert_type: "newly_hot",
        });
        result.alertsCreated++;
      }
    } catch (err) {
      result.errors.push(`Error scoring ${prop.id}: ${err}`);
    }
  }

  return result;
}
