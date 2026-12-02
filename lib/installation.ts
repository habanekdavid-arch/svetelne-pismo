// What mounting a sign costs — the formula from the price list of 2. 12. 2026,
// shared by the cart (to show it) and the server (to charge it).
//
//   doprava    km × 2 × 1,20 €              there and back, per kilometre
//   čas        (km / 50 × 2) × 3 × 27,00 €  hours on the road (50 km/h, both
//                                           ways) for a crew of three
//   inštalácia 3 × 6 h × 27,00 €            three people for six hours
//   plošina    350 € / deň                  optional — a lift for a sign up high
//
// The km are by road from the workshop in Prievidza to the address the sign
// goes up at (lib/installation.server.ts). Every figure is net; VAT is added
// like everywhere else (lib/vat.ts).

import { netToGross } from "@/lib/vat";

export const INSTALL_ORIGIN = "4from media, s.r.o., M. Hodžu 393/5, 971 01 Prievidza";
export const KM_RATE = 1.2;
export const HOURLY_RATE = 27;
export const CREW = 3;
export const AVG_SPEED_KMH = 50;
export const INSTALL_HOURS = 6;
export const PLATFORM_PER_DAY = 350;

/** The sentence the customer has to tick before ordering a mounting. */
export const ELECTRICITY_NOTICE =
  "Svetelné reklamy budú pripojené na predpripravený elektrický kábel. Elektrifikáciu je potrebné zabezpečiť zo strany klienta.";

export type InstallationPrice = {
  /** One way, by road, whole kilometres. */
  km: number;
  /** Each part with VAT, in cents. */
  travelCents: number;
  timeCents: number;
  workCents: number;
  platformCents: number;
  totalCents: number;
  /** True when the route could not be worked out and the km are a straight-line estimate. */
  estimated: boolean;
};

const cents = (net: number) => Math.round(netToGross(net) * 100);

export function installationPrice(km: number, platform: boolean, estimated = false): InstallationPrice {
  const k = Math.max(0, Math.round(km));
  const travelCents = cents(k * 2 * KM_RATE);
  const timeCents = cents((k / AVG_SPEED_KMH) * 2 * CREW * HOURLY_RATE);
  const workCents = cents(CREW * INSTALL_HOURS * HOURLY_RATE);
  const platformCents = platform ? cents(PLATFORM_PER_DAY) : 0;
  return {
    km: k,
    travelCents,
    timeCents,
    workCents,
    platformCents,
    totalCents: travelCents + timeCents + workCents + platformCents,
    estimated,
  };
}
