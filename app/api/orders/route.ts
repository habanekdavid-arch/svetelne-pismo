import { NextResponse, after } from "next/server";
import { mailOrderPlaced, mailShopNewOrder } from "@/lib/emails.server";
import { randomUUID } from "node:crypto";
import { getUserSession } from "@/lib/user-auth";
import { isVerified } from "@/lib/email-verification.server";
import { readPreview, savePreview } from "@/lib/order-previews.server";
import {
  createOrder,
  createOrderGroup,
  type DeliveryAddress,
  type InstallationRequest,
  type Order,
  type OrderGroup,
} from "@/lib/orders";
import {
  deliveryCents,
  quoteBasket,
  resolveDelivery,
  sanitizeConfig,
  type Quote,
} from "@/lib/quote.server";
import { isInBratislava } from "@/lib/shipping";
import { priceInstallation } from "@/lib/installation.server";
import { availablePaymentMethods } from "@/lib/payment.server";
import { INSTALLATION_METHOD, isPaymentMethod, type PaymentMethodId } from "@/lib/payment-methods";
import type { Config } from "@/lib/types";

// Placing an order. Called from the checkout once the customer is signed in
// (our own Prisma-backed session, lib/user-auth.ts), in one of two shapes:
//   · a standard order — delivery and payment chosen, terms agreed, and, when
//     paying by card, right before being sent to Stripe;
//   · an order with installation (`kind: "installation"`) — contact details
//     and the address the sign is to be mounted at; the signs are paid the
//     same way, and the mounting is talked through with the shop afterwards.
//
// Nothing about money or delivery is taken from the request: every sign is
// re-measured and re-priced here (lib/quote.server.ts), and the chosen
// delivery method is checked against what this consignment may actually be
// sent by. The request says WHAT was ordered; the server decides what it costs.

export const runtime = "nodejs";

const MAX_ITEMS = 20;

export async function POST(req: Request) {
  const session = await getUserSession();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!(await isVerified(session.userId))) {
    return NextResponse.json({ error: "email_not_verified" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);

  // Two shapes: `items` (a cart, one or more signs) or the original single
  // `config`. Both are accepted so an older client — or a page still posting
  // the single-sign body — keeps working.
  const rawItems: unknown[] = Array.isArray(body?.items)
    ? body.items
    : body?.config
      ? [body.config]
      : [];

  if (rawItems.length === 0) {
    return NextResponse.json({ error: "invalid_config" }, { status: 400 });
  }
  if (rawItems.length > MAX_ITEMS) {
    return NextResponse.json({ error: "too_many_items" }, { status: 400 });
  }

  const configs = rawItems
    .map((item) =>
      sanitizeConfig(
        item && typeof item === "object" && "config" in item
          ? (item as { config: unknown }).config
          : item,
      ),
    )
    .filter((c: Config | null): c is Config => c !== null);

  if (configs.length !== rawItems.length) {
    return NextResponse.json({ error: "invalid_config" }, { status: 400 });
  }

  const email = (typeof body?.email === "string" && body.email.trim()) || session.email;
  const name = (typeof body?.name === "string" && body.name.trim()) || session.name || "Zákazník";
  const phone = typeof body?.phone === "string" ? body.phone.trim().slice(0, 32) || null : null;

  const quote = await quoteBasket(configs);
  // A watermarked picture per sign, in the same order as the signs — optional.
  const pictures: (string | null)[] = Array.isArray(body?.previews)
    ? body.previews.slice(0, configs.length).map(readPreview)
    : [];

  // Card or transfer — only one the shop can actually take right now. With
  // neither set up the order is an enquiry and the shop confirms it by hand.
  const offered = availablePaymentMethods();
  let payment: PaymentMethodId | null = null;
  if (offered.length > 0) {
    if (!isPaymentMethod(body?.payment) || !offered.includes(body.payment)) {
      return NextResponse.json({ error: "payment_not_available", available: offered }, { status: 400 });
    }
    payment = body.payment;
  }

  // Same as vytlacto3d: the terms are agreed to before anything is ordered.
  if (body?.terms !== true) {
    return NextResponse.json({ error: "terms_required" }, { status: 400 });
  }

  // ── Order with installation ────────────────────────────────────────────────
  // The customer wants the sign mounted, and pays for the mounting with the
  // signs: its price is worked out here from the address (lib/installation),
  // never taken from the request — the km by road from Prievidza, the crew's
  // time, the work, and a lift if the sign goes up high. The crew brings the
  // sign along, so there is no courier on top. The customer has to have
  // agreed that the electricity is theirs to provide.
  if (body?.kind === "installation") {
    const site = readAddress(body?.installation?.address);
    if (!site) {
      return NextResponse.json({ error: "installation_address_required" }, { status: 400 });
    }
    if (!phone) {
      return NextResponse.json({ error: "phone_required" }, { status: 400 });
    }
    if (body?.installation?.electricity !== true) {
      return NextResponse.json({ error: "electricity_required" }, { status: 400 });
    }
    const platform = body?.installation?.platform === true;
    const price = await priceInstallation(site, platform);
    if (!price) {
      return NextResponse.json({ error: "installation_address_not_found" }, { status: 422 });
    }
    const groupId = randomUUID();
    const group = await createOrderGroup({
      id: groupId,
      userId: session.userId,
      customerName: name,
      customerEmail: email,
      customerPhone: phone,
      deliveryMethod: INSTALLATION_METHOD,
      deliveryAddress: site,
      itemsCents: quote.itemsCents,
      deliveryCents: price.totalCents,
      paymentMethod: payment,
      installationRequest: {
        address: site,
        note: str(body?.installation?.note, 1000) ?? "",
        platform,
        electricity: true,
        price,
      },
    });
    const { orders, previews } = await saveSigns(quote, session.userId, name, email, groupId, pictures);
    after(() => notifyPlaced(group, orders, previews));
    return NextResponse.json({
      groupId,
      orders,
      order: orders[0],
      totalCents: group.totalCents,
      deliveryMethod: INSTALLATION_METHOD,
      payment,
      payOnline: payment === "card" && group.totalCents > 0,
    });
  }

  // ── Standard order ─────────────────────────────────────────────────────────

  const methodId = typeof body?.delivery?.method === "string" ? body.delivery.method : "";
  const method = resolveDelivery(quote, methodId);
  if (!method) {
    // Either an unknown method, or one this consignment is too big or heavy
    // for. Say which, so the checkout can re-ask rather than fail silently.
    return NextResponse.json(
      { error: "delivery_not_available", available: quote.deliveryMethods.map((m) => m.id) },
      { status: 400 },
    );
  }

  const address = method.needsAddress ? readAddress(body?.delivery?.address) : null;
  if (method.needsAddress && !address) {
    return NextResponse.json({ error: "address_required" }, { status: 400 });
  }
  // Handed over in person, so only within the city.
  if (method.id === "pickup-bratislava" && address && !isInBratislava(address.city)) {
    return NextResponse.json({ error: "bratislava_only" }, { status: 400 });
  }

  // The courier calls the recipient, and a hand-over is arranged by phone;
  // asking for it after the money has moved is too late.
  if (!phone) {
    return NextResponse.json({ error: "phone_required" }, { status: 400 });
  }

  // "Máte záujem aj o inštaláciu?" — optional. Where the sign is to go up and
  // a note; the shop answers with a quote for the mounting.
  let installationRequest: InstallationRequest | null = null;
  if (body?.installationRequest) {
    const site = readAddress(body.installationRequest.address);
    if (!site) {
      return NextResponse.json({ error: "installation_address_required" }, { status: 400 });
    }
    installationRequest = { address: site, note: str(body.installationRequest.note, 1000) ?? "" };
  }

  // ── Persist ────────────────────────────────────────────────────────────────
  const groupId = randomUUID();
  const group = await createOrderGroup({
    id: groupId,
    userId: session.userId,
    customerName: name,
    customerEmail: email,
    customerPhone: phone,
    deliveryMethod: method.id,
    deliveryAddress: address,
    itemsCents: quote.itemsCents,
    deliveryCents: deliveryCents(method),
    paymentMethod: payment,
    installationRequest,
  });

  const { orders, previews } = await saveSigns(quote, session.userId, name, email, groupId, pictures);
  after(() => notifyPlaced(group, orders, previews));

  return NextResponse.json({
    groupId,
    orders,
    // `order` stays in the response for any caller still reading the old field.
    order: orders[0],
    totalCents: group.totalCents,
    deliveryMethod: method.id,
    payment,
    /** True when the next step is a redirect to Stripe. */
    payOnline: payment === "card" && group.totalCents > 0,
  });
}

/**
 * A heads-up to the shop, and the confirmation to the customer — except for a
 * card payment, which is confirmed only once it has gone through
 * (lib/fulfilment.server.ts); one left unfinished gets the "nie je dokončená"
 * e-mail instead (Stripe webhook, checkout.session.expired).
 */
async function notifyPlaced(group: OrderGroup, orders: Order[], previews: Map<number, string>): Promise<void> {
  const payingByCard = group.paymentMethod === "card" && group.totalCents > 0;
  await Promise.all([
    payingByCard ? Promise.resolve() : mailOrderPlaced(group, orders, previews),
    mailShopNewOrder(group, orders, previews),
  ]);
}

/** One order row per sign, all tied to the checkout they were part of. */
async function saveSigns(
  quote: Quote,
  userId: string,
  name: string,
  email: string,
  groupId: string,
  pictures: (string | null)[],
) {
  const orders = [];
  const previews = new Map<number, string>();
  for (const [i, item] of quote.items.entries()) {
    const order = await createOrder({
      userId,
      customerName: name,
      customerEmail: email,
      config: item.config,
      price: item.price,
      priceCents: item.priceCents,
      groupId,
    });
    orders.push(order);
    const picture = pictures[i];
    if (picture) {
      // A picture that does not store is no reason to lose the order.
      try {
        await savePreview(order.id, picture);
        previews.set(order.id, picture);
      } catch (err) {
        console.error("[objednávka] náhľad sa nepodarilo uložiť:", err);
      }
    }
  }
  return { orders, previews };
}

function str(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return v ? v.slice(0, max) : null;
}

function readAddress(raw: unknown): DeliveryAddress | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const street = str(a.street, 64);
  const houseNumber = str(a.houseNumber, 16);
  const city = str(a.city, 64);
  const zip = str(a.zip, 16);
  if (!street || !houseNumber || !city || !zip) return null;
  return { street, houseNumber, city, zip, country: (str(a.country, 2) ?? "sk").toLowerCase() };
}
