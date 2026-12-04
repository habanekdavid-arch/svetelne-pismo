import "server-only";

import type { DeliveryAddress } from "@/lib/orders";
import { installationPrice, type InstallationPrice } from "@/lib/installation";

// How far the address a sign is to be mounted at is from the workshop, by
// road — for the mounting price (lib/installation.ts).
//
// OpenStreetMap does both halves: Nominatim turns the address into a point,
// OSRM drives the route. Both are free public services with fair-use rules
// (an identifying User-Agent, about one request a second), which a shop's
// checkout keeps well inside — and every answer is remembered here, so the
// cart asking again as the customer types, and the order re-checking the
// price, cost nothing.

/** M. Hodžu 393/5, Prievidza — where the crew sets out from. */
const ORIGIN = { lat: 48.7697246, lon: 18.6242797 };
const USER_AGENT = "rozsvietto.sk (cena instalacie)";
/** Road distance is about this much longer than the straight line, in Slovakia. */
const ROAD_FACTOR = 1.3;

type Point = { lat: number; lon: number; label: string };

const geoCache = new Map<string, Point | null>();
// Bumped with the geocoding rules, so answers worked out the old way are not reused.
const GEO_VERSION = 2;
const routeCache = new Map<string, number | null>();

function key(a: DeliveryAddress): string {
  return [GEO_VERSION, ...[a.street, a.houseNumber, a.zip, a.city, a.country].map((s) => s.trim().toLowerCase())].join("|");
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, "Accept-Language": "sk" },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

type Hit = { lat: string; lon: string; display_name?: string; address?: Record<string, string> };

/** "Banská Bystrica" and "banska bystrica" are the same town. */
function norm(v: string): string {
  return v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Whether the map's hit lies in the town the customer typed — not a street of the same name elsewhere. */
function inTown(hit: Hit, city: string): boolean {
  const want = norm(city);
  if (!want) return true;
  const a = hit.address ?? {};
  const names = [a.city, a.town, a.village, a.municipality, a.suburb, a.city_district, a.borough, a.county]
    .filter((v): v is string => typeof v === "string")
    .map(norm);
  // "Bratislava - Petržalka", "Košice-Juh": the typed town may name the district too.
  return names.some((n) => n && (n === want || want.startsWith(n) || n.startsWith(want)));
}

async function geocode(a: DeliveryAddress): Promise<Point | null> {
  const k = key(a);
  if (geoCache.has(k)) return geoCache.get(k)!;
  const country = (a.country || "sk").toLowerCase();
  const zip = a.zip.replace(/\s/g, "");
  // Most exact first. Each answer has to lie in the town the customer typed:
  // a street OpenStreetMap does not know in that town used to fall through to
  // a street of the same name in another village under the same postcode.
  const tries: Array<{ q: URLSearchParams; checkTown: boolean }> = [
    { q: new URLSearchParams({ street: `${a.houseNumber} ${a.street}`, city: a.city, postalcode: zip }), checkTown: true },
    { q: new URLSearchParams({ street: `${a.houseNumber} ${a.street}`, city: a.city }), checkTown: true },
    // A house number the map does not know: the street will do for km.
    { q: new URLSearchParams({ street: a.street, city: a.city }), checkTown: true },
    // Not even the street: the town itself.
    { q: new URLSearchParams({ city: a.city }), checkTown: true },
    { q: new URLSearchParams({ city: a.city, postalcode: zip }), checkTown: false },
  ];
  for (const { q, checkTown } of tries) {
    q.set("countrycodes", country);
    q.set("format", "json");
    q.set("limit", "5");
    q.set("addressdetails", "1");
    try {
      const data = (await fetchJson(`https://nominatim.openstreetmap.org/search?${q}`)) as Hit[];
      const hit = data.find((h) => !checkTown || inTown(h, a.city));
      if (hit) {
        const p = { lat: Number(hit.lat), lon: Number(hit.lon), label: placeLabel(hit) };
        if (Number.isFinite(p.lat) && Number.isFinite(p.lon)) {
          geoCache.set(k, p);
          return p;
        }
      }
    } catch (err) {
      console.error("[inštalácia] adresu sa nepodarilo nájsť:", (err as Error).message);
      break;
    }
  }
  geoCache.set(k, null);
  return null;
}

/** "Národná 1, Žilina" — what the map found, short enough for the cart. */
function placeLabel(hit: { display_name?: string; address?: Record<string, string> }): string {
  const a = hit.address ?? {};
  const street = [a.road ?? a.pedestrian ?? a.square ?? "", a.house_number ?? ""].join(" ").trim();
  const town = a.city ?? a.town ?? a.village ?? a.municipality ?? a.county ?? "";
  const label = [street, [a.postcode, town].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return label || (hit.display_name ?? "").split(",").slice(0, 3).join(",").trim();
}

async function roadKm(to: Point): Promise<number | null> {
  const k = `${to.lat.toFixed(5)},${to.lon.toFixed(5)}`;
  if (routeCache.has(k)) return routeCache.get(k)!;
  try {
    const data = (await fetchJson(
      `https://router.project-osrm.org/route/v1/driving/${ORIGIN.lon},${ORIGIN.lat};${to.lon},${to.lat}?overview=false`,
    )) as { code?: string; routes?: Array<{ distance: number }> };
    const m = data.code === "Ok" ? data.routes?.[0]?.distance : undefined;
    const km = typeof m === "number" ? m / 1000 : null;
    routeCache.set(k, km);
    return km;
  } catch (err) {
    console.error("[inštalácia] trasu sa nepodarilo vypočítať:", (err as Error).message);
    return null;
  }
}

function straightKm(to: Point): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(to.lat - ORIGIN.lat);
  const dLon = rad(to.lon - ORIGIN.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(ORIGIN.lat)) * Math.cos(rad(to.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * The mounting price for this address, or null when the address cannot be
 * found at all. When the route service is down the km are estimated from the
 * straight line, and the result says so.
 */
export async function priceInstallation(address: DeliveryAddress, platform: boolean): Promise<InstallationPrice | null> {
  const point = await geocode(address);
  if (!point) return null;
  const km = await roadKm(point);
  if (km !== null) return installationPrice(km, platform, false, point.label);
  return installationPrice(straightKm(point) * ROAD_FACTOR, platform, true, point.label);
}
