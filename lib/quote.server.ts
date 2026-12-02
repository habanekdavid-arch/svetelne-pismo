import "server-only";

import type { Config, SignLogo } from "@/lib/types";
import { calculatePrice } from "@/lib/pricing";
import { measureSign } from "@/lib/sign-metrics.server";
import {
  deliveryMethodsFor,
  estimateParcel,
  totalParcel,
  type DeliveryMethod,
  type DeliveryMethodId,
  type Parcel,
} from "@/lib/shipping";
import {
  MATERIALS,
  fontOptions,
  materialById,
  fontsFor,
  clampHeight,
  autoBuild,
  hasSeparateFace,
  clampFaceColor,
  clampBodyColor,
  clampLightColor,
  isOffered,
  variantOf,
  DEFAULT_LIGHT_COLOR,
  LIGHT_BOX_GROUP,
  LIGHT_BOX_VARIANTS,
  lightBoxMaxHeightMm,
} from "@/lib/options";
import { signLabel } from "@/lib/sign-text";
import { LOGO_RULE_TEXT, logoSignSize } from "@/lib/logo";
import { getOrderLogoMetrics } from "@/lib/order-logos.server";
import type { SignSize } from "@/lib/useSignSize";

// What a basket costs and how it can be sent — worked out on the server, from
// the server's own measurement of every sign.
//
// This is the only place an amount of money is decided. The configurator's
// running total is a preview; the checkout screen, the order row and the
// Stripe session all read this, so what the customer is shown before paying
// and what the card is charged cannot drift apart.

export type QuoteItem = {
  /** What this sign says, for the checkout list and the Stripe line item. */
  label: string;
  config: Config;
  /** € incl. VAT, whole euros — the figure shown beside the sign. */
  price: number;
  priceCents: number;
  widthMm: number;
  heightMm: number;
  parcel: Parcel;
};

export type Quote = {
  items: QuoteItem[];
  /** The whole basket as one consignment. */
  parcel: Parcel;
  /** Only the methods this consignment may actually be sent by. */
  deliveryMethods: DeliveryMethod[];
  itemsCents: number;
};

/**
 * A Config from the request, made safe to price — or null if it is not a sign
 * this shop makes. Everything a price depends on is checked against the
 * catalogue, because materialById() quietly falls back to the first build and
 * an unchecked id would be charged at the wrong rate.
 */
export function sanitizeConfig(raw: unknown): Config | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Partial<Config>;

  // A sign made from a logo: the file is on the server, the line names it.
  const logo = readLogo(c.logo);
  if (c.logo && !logo) return null;
  if (logo) c.text = LOGO_RULE_TEXT;
  if (typeof c.text !== "string" || !c.text.trim()) return null;
  if (c.signType !== "illuminated" && c.signType !== "plain") return null;
  // A lit sign is lit from the front or from behind — nothing else is made
  // (svietenie hranami left with the old price list).
  const lightMode = c.lightMode ?? "front";
  if (lightMode !== "front" && lightMode !== "back") return null;

  // The build has to be one this variant is actually made in, and the font
  // one that build is made in — the same two tables the configurator filters
  // its options with (hárky "struktura" a "fonty"). A `placement` from an
  // older browser is simply not read: the new price list does not ask.
  const asked = MATERIALS.find((m) => m.id === c.material);
  if (!asked) return null;
  const variant = variantOf({ signType: c.signType, lightMode });
  if (!isOffered(variant, asked.id)) return null;
  // Alurol veľké / malé písmená is decided by the text itself (lib/options.ts
  // autoBuild), here as in the configurator — the request does not choose it.
  const material = asked.group === "aluminium"
    ? MATERIALS.find((m) => m.id === autoBuild(variant, "aluminium", String(c.text), Number(c.height)))!
    : asked;

  // A light box is the box build only (lib/options.ts LIGHT_BOX_*).
  if (logo?.kind === "box" && (material.group !== LIGHT_BOX_GROUP || !LIGHT_BOX_VARIANTS.includes(variant))) return null;

  // A logo has no font; whatever the configurator held is replaced by one
  // the build is made in, so the line stays a valid Config.
  const asFont = fontOptions.find((f) => f.id === c.font);
  const font = asFont && fontsFor(material.id).some((f) => f.id === asFont.id)
    ? asFont
    : logo ? fontsFor(material.id)[0] : null;
  if (!font) return null;

  const height = Number(c.height);
  if (!Number.isFinite(height)) return null;

  return {
    text: c.text.slice(0, 120),
    font: font.id,
    material: material.id,
    signType: c.signType,
    lightMode,
    // Only one of the two whites — an old cart line may still carry a
    // coloured LED that is no longer made.
    lightColor: clampLightColor(typeof c.lightColor === "string" ? c.lightColor : DEFAULT_LIGHT_COLOR),
    // Checked against hárok "farby" like the face: 30 mm plexi, all one
    // piece of acrylic, only comes in colours light gets through.
    bodyColor: clampBodyColor(
      material.id,
      c.signType,
      lightMode,
      typeof c.bodyColor === "string" ? c.bodyColor.slice(0, 32) : "#ffffff",
    ),
    // Checked, not trusted: a front-lit face has to be a colour light gets
    // through, and 30 mm plexi has no separate face at all.
    faceColor: hasSeparateFace(material.id)
      ? clampFaceColor(
          material.id,
          c.signType,
          lightMode,
          typeof c.faceColor === "string" ? c.faceColor.slice(0, 32)
            : typeof c.bodyColor === "string" ? c.bodyColor.slice(0, 32) : "#ffffff",
        )
      : undefined,
    // Clamped, not rejected: the build's own range is what it is made in, and
    // a height just outside it is a stale cart line, not an attack.
    height: clampHeight(material.id, height),
    rotation: 0,
    ...(logo ? { logo } : {}),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readLogo(raw: unknown): SignLogo | null {
  if (!raw || typeof raw !== "object") return null;
  const l = raw as Partial<SignLogo>;
  if (typeof l.id !== "string" || !UUID.test(l.id)) return null;
  return {
    id: l.id,
    name: typeof l.name === "string" && l.name.trim() ? l.name.trim().slice(0, 120) : "logo",
    kind: l.kind === "box" ? "box" : "cut",
    facePrint: l.facePrint !== false,
  };
}

/**
 * How big a sign comes out — measured from the font for a text, read from the
 * numbers stored with the logo for a logo (lib/order-logos.server.ts). Null
 * when it cannot be told; a logo whose file is gone throws, because it cannot
 * be made at all.
 */
export async function sizeOfSign(config: Config): Promise<SignSize | null> {
  if (config.logo) {
    const m = await getOrderLogoMetrics(config.logo.id);
    if (!m) throw new Error(`logo ${config.logo.id} not found`);
    return logoSignSize({ aspect: m.aspect, partsArea: m.partsArea, inkRatio: m.inkRatio, maxPartW: m.maxPartW, maxPartH: m.maxPartH }, config.height);
  }
  return measureSign(config.text, config.font, config.height).catch((err) => {
    console.error("[cena] nápis sa nepodarilo zmerať:", config.font, err);
    return null;
  });
}

/** Prices a basket and works out how it can be delivered. */
export async function quoteBasket(configs: Config[]): Promise<Quote> {
  const items: QuoteItem[] = [];

  for (const config of configs) {
    // Measured here, never taken from the request: this is what the price is
    // worked out from.
    // A font the measuring cannot read is no reason to fail the whole basket:
    // the price then falls back to lib/pricing.ts's own estimate.
    // A logo made as a light box can be only so tall for its width (4 × 2 m).
    if (config.logo?.kind === "box") {
      const m = await getOrderLogoMetrics(config.logo.id);
      if (m) config.height = Math.min(config.height, lightBoxMaxHeightMm(m.aspect));
    }
    const size = await sizeOfSign(config);
    const price = calculatePrice(config, size, config.logo?.kind === "box");
    const material = materialById(config.material);

    items.push({
      label: `${signLabel(config) || "Nápis"} — ${material.displayName}`,
      config,
      price,
      priceCents: price * 100,
      widthMm: Math.round(size?.widthMm ?? 0),
      heightMm: Math.round(size?.heightMm ?? 0),
      parcel: estimateParcel(config, size),
    });
  }

  const parcel = totalParcel(items.map((i) => i.parcel));
  return {
    items,
    parcel,
    deliveryMethods: deliveryMethodsFor(parcel),
    itemsCents: items.reduce((sum, i) => sum + i.priceCents, 0),
  };
}

/**
 * The delivery the customer picked, checked against what this basket may be
 * sent by. Returns null when the method is not on offer for this consignment —
 * which is how a tampered request gets turned away.
 */
export function resolveDelivery(
  quote: Quote,
  methodId: string,
): DeliveryMethod | null {
  return quote.deliveryMethods.find((m) => m.id === methodId) ?? null;
}

/** Delivery in cents. A method quoted separately adds nothing to the card. */
export function deliveryCents(method: DeliveryMethod): number {
  return method.price === null ? 0 : Math.round(method.price * 100);
}

export type { DeliveryMethodId };
