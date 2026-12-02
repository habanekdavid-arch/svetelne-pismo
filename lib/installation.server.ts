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

type Point = { lat: number; lon: number };

const geoCache = new Map<string, Point | null>();
const routeCache = new Map<string, number | null>();

function key(a: DeliveryAddress): string {
  return [a.street, a.houseNumber, a.zip, a.city, a.country].map((s) => s.trim().toLowerCase()).join("|");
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

async function geocode(a: DeliveryAddress): Promise<Point | null> {
  const k = key(a);
  if (geoCache.has(k)) return geoCache.get(k)!;
  const country = (a.country || "sk").toLowerCase();
  const tries = [
    new URLSearchParams({ street: `${a.houseNumber} ${a.street}`, city: a.city, postalcode: a.zip.replace(/\s/g, ""), countrycodes: country }),
    // A house number OpenStreetMap does not know: the street will do for km.
    new URLSearchParams({ street: a.street, city: a.city, countrycodes: country }),
    new URLSearchParams({ city: a.city, postalcode: a.zip.replace(/\s/g, ""), countrycodes: country }),
    new URLSearchParams({ postalcode: a.zip.replace(/\s/g, ""), countrycodes: country }),
  ];
  for (const q of tries) {
    q.set("format", "json");
    q.set("limit", "1");
    try {
      const data = (await fetchJson(`https://nominatim.openstreetmap.org/search?${q}`)) as Array<{ lat: string; lon: string }>;
      if (data[0]) {
        const p = { lat: Number(data[0].lat), lon: Number(data[0].lon) };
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
  if (km !== null) return installationPrice(km, platform);
  return installationPrice(straightKm(point) * ROAD_FACTOR, platform, true);
}
