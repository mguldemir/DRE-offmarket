import Papa from "papaparse";
import { normalizeAddress } from "@/lib/address";

export interface PropStreamRecord {
  address_raw: string;
  address_std: string;
  city: string | null;
  state: string | null;
  zip: string | null;
  county: string | null;
  parcel_id: string | null;
  equity_percent: number | null;
  estimated_value: number | null;
  last_sale_date: string | null;
  owner_occupied: boolean | null;
  absentee_owner: boolean | null;
  vacant: boolean | null;
  tax_delinquent: boolean | null;
  foreclosure_status: string | null;
  owner_name: string | null;
  mailing_address: string | null;
  phone: string | null;
  email: string | null;
  raw_row: Record<string, unknown>;
}

// Common PropStream column name variations
function findCol(row: Record<string, string>, ...keys: string[]): string | null {
  for (const k of keys) {
    const lower = k.toLowerCase();
    for (const col of Object.keys(row)) {
      if (col.toLowerCase().replace(/[_\s]/g, "") === lower.replace(/[_\s]/g, "")) {
        return row[col]?.trim() || null;
      }
    }
  }
  return null;
}

function toBool(val: string | null): boolean | null {
  if (!val) return null;
  const v = val.toLowerCase().trim();
  return v === "yes" || v === "true" || v === "1" || v === "y";
}

function toNum(val: string | null): number | null {
  if (!val) return null;
  const n = parseFloat(val.replace(/[$,%]/g, ""));
  return isNaN(n) ? null : n;
}

// Maps a free-text foreclosure/auction status (PropWire's "Status" column,
// or similar from other sources) to one of the signal_type keys the scoring
// engine (dealScoreV2.ts DISTRESS_SCORES) recognizes. Returns null if the
// status is blank — distinguishing "no distress reported" from "distress
// reported but of an unrecognized kind" (which still scores as a generic
// foreclosure_signal rather than being silently dropped).
export function mapForeclosureStatusToSignalType(
  status: string | null
): string | null {
  if (!status) return null;
  const s = status.toLowerCase();
  if (s.includes("show cause") || s.includes("show-cause")) return "show_cause_notice";
  if (
    s.includes("pre-foreclosure") ||
    s.includes("preforeclosure") ||
    s.includes("lis pendens") ||
    s.includes("notice of default") ||
    s === "nod"
  ) {
    return "pre_foreclosure";
  }
  if (s.includes("forfeit")) return "forfeited_notice";
  if (s.includes("tax") && (s.includes("delinq") || s.includes("default") || s.includes("lien"))) {
    return "tax_delinquent_list";
  }
  // Any other non-blank foreclosure/auction status (e.g. "AUCTION", "REO")
  // still indicates distress — score it generically rather than drop it.
  return "foreclosure_signal";
}

function buildOwnerName(row: Record<string, string>): string | null {
  // PropWire splits owner into first + last
  const first = findCol(row, "Owner1FirstName", "Owner 1 First Name");
  const last = findCol(row, "Owner1LastName", "Owner 1 Last Name");
  if (first || last) return [first, last].filter(Boolean).join(" ");
  // PropStream / other formats use a combined column
  return findCol(row, "OwnerName", "Owner1FullName", "OwnerFullName");
}

function buildMailingAddress(row: Record<string, string>): string | null {
  // PropWire: separate mailing fields
  const street = findCol(row, "OwnerMailingAddress", "Owner Mailing Address");
  const city = findCol(row, "OwnerMailingCity", "Owner Mailing City");
  const state = findCol(row, "OwnerMailingState", "Owner Mailing State");
  const zip = findCol(row, "OwnerMailingZip", "Owner Mailing Zip");
  if (street) return [street, city, state, zip].filter(Boolean).join(", ");
  // PropStream: combined
  return findCol(row, "MailingAddress", "MailingFullAddress", "OwnerAddress");
}

// Just the mailing street line (no city/state/zip) — used to compare against
// the property's own street address to determine absentee-owner status.
function mailingStreet(row: Record<string, string>): string | null {
  return findCol(
    row,
    "OwnerMailingAddress",
    "Owner Mailing Address",
    "MailingAddress",
    "MailingFullAddress",
    "OwnerAddress"
  );
}

export function parsePropStreamCsv(csvText: string): PropStreamRecord[] {
  const parsed = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  const results: PropStreamRecord[] = [];

  for (const row of parsed.data) {
    const address_raw =
      findCol(row, "PropertyAddress", "Address", "PropertyFullAddress", "SitusAddress") || "";
    if (!address_raw) continue;

    // PropWire: "Vacant?" (with question mark) — normalize via findCol which strips punctuation
    const vacantRaw = findCol(row, "Vacant?", "Vacant");

    const ownerOccRaw = findCol(row, "OwnerOccupied", "Owner Occupied");
    const ownerOcc = toBool(ownerOccRaw);

    // Absentee owner: PropWire's own "Owner Occupied" column is often blank and
    // isn't a reliable absentee signal on its own (e.g. condo/investment units
    // where the mailing address is the property itself). Prefer comparing the
    // owner's mailing street against the property street — this matches what
    // PropWire's own "Absentee Owner" search filter is based on. Fall back to
    // an explicit absentee column, then to the owner_occupied inverse, only
    // when there's no mailing address to compare.
    const absenteeRaw = findCol(row, "AbsenteeOwner", "Absentee");
    const mailStreet = mailingStreet(row);
    let absentee: boolean | null;
    if (absenteeRaw) {
      absentee = toBool(absenteeRaw);
    } else if (mailStreet) {
      absentee = normalizeAddress(mailStreet) !== normalizeAddress(address_raw);
    } else if (ownerOcc === false) {
      absentee = true;
    } else {
      absentee = null;
    }

    // Equity: PropWire uses "Estimated Equity Percent"
    const equityRaw = findCol(
      row,
      "EstimatedEquityPercent",
      "Estimated Equity Percent",
      "EquityPercent",
      "Equity%",
      "EstimatedEquity"
    );

    results.push({
      address_raw,
      address_std: normalizeAddress(address_raw),
      city: findCol(row, "City", "SitusCity", "PropertyCity"),
      state: findCol(row, "State", "SitusState", "PropertyState"),
      zip: findCol(row, "Zip", "ZipCode", "SitusZip", "PropertyZip"),
      county: findCol(row, "County", "SitusCounty", "PropertyCounty"),
      parcel_id: findCol(row, "APN", "ParcelNumber", "ParcelID"),
      equity_percent: toNum(equityRaw),
      estimated_value: toNum(
        findCol(row, "EstimatedValue", "Estimated Value", "MarketValue", "AVM")
      ),
      last_sale_date: findCol(row, "LastSaleDate", "Last Sale Date", "SaleDate"),
      owner_occupied: ownerOcc,
      absentee_owner: absentee,
      vacant: toBool(vacantRaw),
      tax_delinquent: toBool(findCol(row, "TaxDelinquent", "TaxDefault")),
      foreclosure_status: findCol(row, "ForeclosureStatus", "PreForeclosure", "Status"),
      owner_name: buildOwnerName(row),
      mailing_address: buildMailingAddress(row),
      phone: findCol(row, "Phone", "Phone1", "OwnerPhone"),
      email: findCol(row, "Email", "OwnerEmail"),
      raw_row: row as Record<string, unknown>,
    });
  }

  return results;
}
