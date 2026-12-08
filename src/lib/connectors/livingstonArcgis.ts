import { normalizeAddress } from "@/lib/address";

// Livingston County ArcGIS Online parcel service.
// Requires org credentials: ARCGIS_USERNAME + ARCGIS_PASSWORD for livgov.maps.arcgis.com
// Set TOKEN_URL and LAYER_URL to the actual county FeatureServer URLs once verified.
// NOTE: ingestLivingston() is currently unused — Howell/Brighton use Regrid instead.

const TOKEN_URL = "https://livgov.maps.arcgis.com/sharing/rest/generateToken";
const LAYER_URL =
  "https://livgov.maps.arcgis.com/sharing/rest/content/items/REPLACE_WITH_ITEM_ID/FeatureServer/0/query";

const PAGE_SIZE = 2000;

export interface LivingstonParcel {
  parcel_id: string;
  owner_name: string;
  address_raw: string;
  address_std: string;
  city: string | null;
  state: string;
  zip: string | null;
  mailing_address: string | null;
  assessed_value: number | null;
  taxable_value: number | null;
  class_code: string | null;
}

async function getToken(): Promise<string> {
  const username = process.env.ARCGIS_USERNAME;
  const password = process.env.ARCGIS_PASSWORD;
  if (!username || !password) {
    throw new Error(
      "ARCGIS_USERNAME and ARCGIS_PASSWORD are required for Livingston ArcGIS. " +
        "Set them in .env.local or Vercel environment variables."
    );
  }

  const body = new URLSearchParams({
    username,
    password,
    client: "referer",
    referer: "https://dre-offmarket.vercel.app",
    expiration: "60",
    f: "json",
  });

  const res = await fetch(TOKEN_URL, { method: "POST", body });
  if (!res.ok) throw new Error(`ArcGIS token request failed: ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(`ArcGIS token error: ${data.error.message}`);
  return data.token as string;
}

function parseFeature(
  attrs: Record<string, unknown>
): LivingstonParcel | null {
  const parcelId =
    (attrs.PARCEL_ID as string) ||
    (attrs.PIN as string) ||
    (attrs.APN as string) ||
    null;
  const address =
    (attrs.SITE_ADDRESS as string) ||
    (attrs.SITEADDRESS as string) ||
    (attrs.ADDRESS as string) ||
    null;
  if (!parcelId || !address) return null;

  return {
    parcel_id: parcelId,
    owner_name: (attrs.OWNER_NAME as string) || "Unknown",
    address_raw: address,
    address_std: normalizeAddress(address),
    city: (attrs.CITY as string) || null,
    state: "MI",
    zip: (attrs.ZIP as string) || null,
    mailing_address: (attrs.MAILING_ADDRESS as string) || null,
    assessed_value: (attrs.ASSESSED_VALUE as number) ?? null,
    taxable_value: (attrs.TAXABLE_VALUE as number) ?? null,
    class_code: (attrs.CLASS_CODE as string) || (attrs.USE_CODE as string) || null,
  };
}

export async function fetchLivingstonResidential(): Promise<LivingstonParcel[]> {
  const token = await getToken();
  const parcels: LivingstonParcel[] = [];
  let offset = 0;
  let hasMore = true;

  // MI residential class codes start with 4xx; adjust WHERE clause after verifying fields
  const where = "CLASS_CODE LIKE '4%' AND SITE_ADDRESS IS NOT NULL";

  while (hasMore) {
    const params = new URLSearchParams({
      where,
      outFields: "*",
      f: "json",
      token,
      resultRecordCount: String(PAGE_SIZE),
      resultOffset: String(offset),
      orderByFields: "OBJECTID",
    });

    const res = await fetch(`${LAYER_URL}?${params.toString()}`);
    if (!res.ok) throw new Error(`Livingston ArcGIS query failed: ${res.status}`);

    const data = await res.json();
    if (data.error) throw new Error(`Livingston ArcGIS error: ${data.error.message}`);

    for (const feat of data.features ?? []) {
      const p = parseFeature(feat.attributes);
      if (p) parcels.push(p);
    }

    hasMore = data.exceededTransferLimit === true;
    offset += PAGE_SIZE;
  }

  return parcels;
}
