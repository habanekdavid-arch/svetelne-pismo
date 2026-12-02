import type { InstallationPrice } from "@/lib/installation";
import { getDb } from "@/lib/db";
import type { Config } from "@/lib/types";
import { INSTALLATION_METHOD, isPaymentMethod, type PaymentMethodId } from "@/lib/payment-methods";

export type OrderStatus = "new" | "in_progress" | "production" | "done" | "cancelled";

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  new:         "Nová",
  in_progress: "V spracovaní",
  production:  "Vo výrobe",
  done:        "Hotovo",
  cancelled:   "Zrušená",
};

export const ORDER_STATUSES: OrderStatus[] = ["new", "in_progress", "production", "done", "cancelled"];

/** How far along the way a sign is — cancelled is off the way altogether. */
export const ORDER_STATUS_STEP: Record<OrderStatus, number> = {
  new: 0, in_progress: 1, production: 2, done: 3, cancelled: -1,
};

/**
 * The order number people see: "ROZTO-" and the checkout's running number,
 * from 1450 up. A sign from before checkouts existed has no such number and
 * keeps its old "ROZ-0042" form, so it can never be mistaken for a new one.
 */
export function formatOrderNumber(groupNumber: number | null | undefined, orderId?: number): string {
  if (groupNumber != null) return `ROZTO-${groupNumber}`;
  return `ROZ-${String(orderId ?? 0).padStart(4, "0")}`;
}

/** "1 objednávka" / "3 objednávky" / "7 objednávok" — Slovak counts three ways. */
export function orderCountLabel(
  count: number,
  t: (text: string, vars?: Record<string, string | number>) => string = (s, v) => s.replace("{count}", String(v?.count ?? "")),
): string {
  if (count === 1) return t("{count} objednávka", { count });
  if (count >= 2 && count <= 4) return t("{count} objednávky", { count });
  return t("{count} objednávok", { count });
}

export type Order = {
  id: number;
  userId: string;
  customerName: string;
  customerEmail: string;
  config: Config;
  price: number;
  /** Cents, when the order went through checkout; null for older rows. */
  priceCents: number | null;
  /** The checkout this sign belonged to; null for older rows. */
  groupId: string | null;
  /** The order number to show — ROZTO-1450 — shared by every sign of one checkout. */
  number: string;
  status: OrderStatus;
  createdAt: string;
};

// The neon() tagged-template call resolves to a union type TS can't index
// or .map() without help — cast each query result to this shape (every
// column above is a plain scalar or jsonb, never array-mode/raw results).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

function mapRow(row: Row): Order {
  return {
    id: Number(row.id),
    userId: row.user_id,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    // Neon's HTTP driver already parses jsonb into an object, but guard
    // against a raw string just in case (e.g. a future driver/version change).
    config: typeof row.config === "string" ? JSON.parse(row.config) : row.config,
    price: Number(row.price),
    priceCents: row.price_cents == null ? null : Number(row.price_cents),
    groupId: row.group_id ?? null,
    number: formatOrderNumber(row.group_number == null ? null : Number(row.group_number), Number(row.id)),
    status: row.status as OrderStatus,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function createOrder(input: {
  userId: string;
  customerName: string;
  customerEmail: string;
  config: Config;
  price: number;
  /** Cents — the exact figure this sign contributes to what is charged. */
  priceCents?: number;
  /** The checkout this sign was part of, if it came through one. */
  groupId?: string | null;
}): Promise<Order> {
  const sql = await getDb();
  const rows = (await sql`
    INSERT INTO orders (
      user_id, customer_name, customer_email, config, price, price_cents, group_id
    )
    VALUES (
      ${input.userId},
      ${input.customerName},
      ${input.customerEmail},
      ${JSON.stringify(input.config)}::jsonb,
      ${input.price},
      ${input.priceCents ?? input.price * 100},
      ${input.groupId ?? null}
    )
    RETURNING *, (SELECT g.number FROM order_groups g WHERE g.id = orders.group_id) AS group_number
  `) as Row[];
  return mapRow(rows[0]);
}

export async function listOrdersForUser(userId: string): Promise<Order[]> {
  const sql = await getDb();
  const rows = (await sql`
    SELECT o.*, g.number AS group_number
    FROM orders o LEFT JOIN order_groups g ON g.id = o.group_id
    WHERE o.user_id = ${userId} ORDER BY o.created_at DESC
  `) as Row[];
  return rows.map(mapRow);
}

export async function getOrder(id: number): Promise<Order | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const sql = await getDb();
  const rows = (await sql`
    SELECT o.*, g.number AS group_number
    FROM orders o LEFT JOIN order_groups g ON g.id = o.group_id
    WHERE o.id = ${id}
  `) as Row[];
  return rows[0] ? mapRow(rows[0]) : null;
}

export async function listAllOrders(): Promise<Order[]> {
  const sql = await getDb();
  const rows = (await sql`
    SELECT o.*, g.number AS group_number
    FROM orders o LEFT JOIN order_groups g ON g.id = o.group_id
    ORDER BY o.created_at DESC
  `) as Row[];
  return rows.map(mapRow);
}

/**
 * Deletes one sign for good — the admin's "Vymazať". Its picture goes with
 * it, and so does the checkout it belonged to once no sign is left in it.
 */
export async function deleteOrder(id: number): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  const sql = await getDb();
  const rows = (await sql`DELETE FROM orders WHERE id = ${id} RETURNING group_id`) as Row[];
  if (rows.length === 0) return false;
  await sql`DELETE FROM order_previews WHERE order_id = ${id}`.catch(() => {});
  const groupId = rows[0].group_id as string | null;
  if (groupId) {
    await sql`
      DELETE FROM order_groups g
      WHERE g.id = ${groupId} AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.group_id = g.id)
    `;
  }
  return true;
}

/**
 * Sets one sign's status. Returns the checkout it belongs to (null for signs
 * placed before checkouts existed) and what it was before, so the caller can
 * tell a real change from a repeat click.
 */
export async function updateOrderStatus(
  id: number,
  status: OrderStatus,
): Promise<{ groupId: string | null; previous: OrderStatus | null }> {
  const sql = await getDb();
  const before = (await sql`SELECT status, group_id FROM orders WHERE id = ${id}`) as { status: string; group_id: string | null }[];
  await sql`UPDATE orders SET status = ${status} WHERE id = ${id}`;
  return {
    groupId: before[0]?.group_id ?? null,
    previous: (before[0]?.status as OrderStatus | undefined) ?? null,
  };
}

// ── Order groups ─────────────────────────────────────────────────────────────
// One checkout: the signs (rows in `orders`), how they get delivered, and what
// was charged for them. Everything about money and shipping lives here, never
// on the individual sign, because a basket of three signs is still one
// payment and one packet.

export type PaymentStatus = "unpaid" | "pending" | "paid" | "failed" | "refunded";

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid:   "Nezaplatené",
  pending:  "Čaká na platbu",
  paid:     "Zaplatené",
  failed:   "Platba zlyhala",
  refunded: "Vrátené",
};

/** A Packeta pick-up point — only on orders placed while Packeta was offered. */
export type DeliveryPoint = {
  /** Branch ID for Packeta's own points, carrier's code for external ones. */
  id: string;
  name: string;
  place?: string | null;
  street?: string | null;
  city?: string | null;
  zip?: string | null;
  country?: string | null;
  /** Set for an external carrier's point — it goes in a different field. */
  carrierId?: string | null;
  carrierPickupPoint?: string | null;
};

export type DeliveryAddress = {
  street: string;
  houseNumber: string;
  city: string;
  zip: string;
  /** ISO 3166-1 alpha-2, lower case. */
  country: string;
};

export type InstallationRequest = {
  address: DeliveryAddress;
  note: string;
  /** A lift ordered with the mounting (350 € / deň + DPH). */
  platform?: boolean;
  /** The customer confirmed the electricity is theirs to provide. */
  electricity?: boolean;
  /** The mounting as priced and paid with the order (lib/installation.ts); absent on older requests. */
  price?: InstallationPrice;
};

export type OrderGroup = {
  id: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  deliveryMethod: string;
  deliveryPoint: DeliveryPoint | null;
  deliveryAddress: DeliveryAddress | null;
  itemsCents: number;
  deliveryCents: number;
  totalCents: number;
  currency: string;
  paymentStatus: PaymentStatus;
  /** Card or transfer; null when nothing is paid at checkout (enquiry, consultation). */
  paymentMethod: PaymentMethodId | null;
  /** When the shop sent its quote for an installation order; null until then. */
  quoteSentAt: string | null;
  stripeSessionId: string | null;
  stripePaymentIntent: string | null;
  packetaPacketId: string | null;
  packetaBarcode: string | null;
  packetaError: string | null;
  /** The running order number (1450, 1451, …); see formatOrderNumber. */
  number: number | null;
  /** "Máte záujem aj o inštaláciu?" — the place and a note; the shop sends a quote. */
  installationRequest: InstallationRequest | null;
  createdAt: string;
};

/** "ROZTO-1450" for a checkout. */
export function groupOrderNumber(group: OrderGroup): string {
  return group.number != null ? formatOrderNumber(group.number) : group.id.split("-")[0].toUpperCase();
}

function json<T>(value: unknown): T | null {
  if (value == null) return null;
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

function mapGroup(row: Row): OrderGroup {
  return {
    id: row.id,
    userId: row.user_id,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    customerPhone: row.customer_phone ?? null,
    deliveryMethod: row.delivery_method,
    deliveryPoint: json<DeliveryPoint>(row.delivery_point),
    deliveryAddress: json<DeliveryAddress>(row.delivery_address),
    itemsCents: Number(row.items_cents),
    deliveryCents: Number(row.delivery_cents),
    totalCents: Number(row.total_cents),
    currency: row.currency,
    paymentStatus: row.payment_status as PaymentStatus,
    paymentMethod: isPaymentMethod(row.payment_method) ? row.payment_method : null,
    quoteSentAt: row.quote_sent_at ? new Date(row.quote_sent_at).toISOString() : null,
    stripeSessionId: row.stripe_session_id ?? null,
    stripePaymentIntent: row.stripe_payment_intent ?? null,
    packetaPacketId: row.packeta_packet_id ?? null,
    packetaBarcode: row.packeta_barcode ?? null,
    packetaError: row.packeta_error ?? null,
    number: row.number == null ? null : Number(row.number),
    installationRequest: json<InstallationRequest>(row.installation_request),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function createOrderGroup(input: {
  id: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  deliveryMethod: string;
  deliveryPoint?: DeliveryPoint | null;
  deliveryAddress?: DeliveryAddress | null;
  itemsCents: number;
  deliveryCents: number;
  paymentMethod?: PaymentMethodId | null;
  installationRequest?: InstallationRequest | null;
}): Promise<OrderGroup> {
  const sql = await getDb();
  const rows = (await sql`
    INSERT INTO order_groups (
      id, user_id, customer_name, customer_email, customer_phone,
      delivery_method, delivery_point, delivery_address,
      items_cents, delivery_cents, total_cents, payment_method, installation_request
    ) VALUES (
      ${input.id},
      ${input.userId},
      ${input.customerName},
      ${input.customerEmail},
      ${input.customerPhone ?? null},
      ${input.deliveryMethod},
      ${input.deliveryPoint ? JSON.stringify(input.deliveryPoint) : null}::jsonb,
      ${input.deliveryAddress ? JSON.stringify(input.deliveryAddress) : null}::jsonb,
      ${input.itemsCents},
      ${input.deliveryCents},
      ${input.itemsCents + input.deliveryCents},
      ${input.paymentMethod ?? null},
      ${input.installationRequest ? JSON.stringify(input.installationRequest) : null}::jsonb
    )
    RETURNING *
  `) as Row[];
  return mapGroup(rows[0]);
}

export async function getOrderGroup(id: string): Promise<OrderGroup | null> {
  const sql = await getDb();
  const rows = (await sql`SELECT * FROM order_groups WHERE id = ${id}`) as Row[];
  return rows[0] ? mapGroup(rows[0]) : null;
}

export async function getOrderGroupByStripeSession(
  sessionId: string,
): Promise<OrderGroup | null> {
  const sql = await getDb();
  const rows = (await sql`
    SELECT * FROM order_groups WHERE stripe_session_id = ${sessionId}
  `) as Row[];
  return rows[0] ? mapGroup(rows[0]) : null;
}

/** Remembers which Stripe session is paying for this order, and that it is in flight. */
export async function attachStripeSession(groupId: string, sessionId: string): Promise<void> {
  const sql = await getDb();
  await sql`
    UPDATE order_groups
    SET stripe_session_id = ${sessionId}, payment_status = 'pending'
    WHERE id = ${groupId}
  `;
}

/**
 * Marks the order paid — only ever called from the verified Stripe webhook.
 * Returns true when this call is what changed it, so the caller can do the
 * once-only work (create the packet, send the e-mail) exactly once however
 * many times Stripe retries the event.
 */
export async function markGroupPaid(
  groupId: string,
  paymentIntent: string | null,
): Promise<boolean> {
  const sql = await getDb();
  const rows = (await sql`
    UPDATE order_groups
    SET payment_status = 'paid', stripe_payment_intent = ${paymentIntent}
    WHERE id = ${groupId} AND payment_status <> 'paid'
    RETURNING id
  `) as Row[];
  return rows.length > 0;
}

/**
 * How long an unpaid order can still be finished and paid by card: a week
 * from when it was placed. After that the price may no longer hold.
 */
export const PAY_WINDOW_DAYS = 7;

export function payDeadline(group: Pick<OrderGroup, "createdAt">): Date {
  return new Date(new Date(group.createdAt).getTime() + PAY_WINDOW_DAYS * 24 * 60 * 60 * 1000);
}

export function payWindowClosed(group: Pick<OrderGroup, "createdAt">, now = new Date()): boolean {
  return now.getTime() > payDeadline(group).getTime();
}

/**
 * Claims the one "objednávka nie je dokončená" e-mail for an unpaid order.
 * True only the first time — a second abandoned payment does not mail again.
 */
export async function claimUnfinishedMail(groupId: string): Promise<boolean> {
  const sql = await getDb();
  const rows = (await sql`
    UPDATE order_groups SET unfinished_mail_at = now()
    WHERE id = ${groupId} AND unfinished_mail_at IS NULL AND payment_status <> 'paid'
    RETURNING id
  `) as Row[];
  return rows.length > 0;
}

export async function setGroupPaymentStatus(
  groupId: string,
  status: PaymentStatus,
): Promise<void> {
  const sql = await getDb();
  await sql`UPDATE order_groups SET payment_status = ${status} WHERE id = ${groupId}`;
}

export async function listOrdersForGroup(groupId: string): Promise<Order[]> {
  const sql = await getDb();
  const rows = (await sql`
    SELECT o.*, g.number AS group_number
    FROM orders o LEFT JOIN order_groups g ON g.id = o.group_id
    WHERE o.group_id = ${groupId} ORDER BY o.id ASC
  `) as Row[];
  return rows.map(mapRow);
}

/** The groups behind a set of orders, for the admin and the account pages. */
export async function listGroupsByIds(ids: string[]): Promise<Map<string, OrderGroup>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const sql = await getDb();
  try {
    const rows = (await sql`
      SELECT * FROM order_groups WHERE id = ANY(${unique})
    `) as Row[];
    return new Map(rows.map((r) => [r.id as string, mapGroup(r)]));
  } catch (err) {
    // This only decorates the admin list with delivery and payment. Losing it
    // is a missing panel; taking the whole page down with it would be worse.
    console.error("[objednávky] skupiny sa nepodarilo načítať:", err);
    return new Map();
  }
}

// ── Installation orders ──────────────────────────────────────────────────────
// Today an order with installation is paid like any other: the customer pays
// for the signs up front (card or transfer), and once the money is in the shop
// gets in touch to talk the mounting and the job through — price, date,
// details. The mounting is agreed and charged separately.
//
// Orders placed before that worked the other way round — nothing paid, the
// shop priced the mounting and sent a quote (sendInstallationQuote), and the
// quote was paid. Those keep their states: "requested", "sent", "paid".

export type QuoteState =
  | "pending"   // paying for the signs first (card not finished / transfer not in yet)
  | "consult"   // signs paid — talk the mounting through with the customer
  | "requested" // older order: waiting for the shop's quote
  | "sent"      // older order: quote sent, waiting for payment
  | "paid";     // older order: quote paid

/** Where an installation order stands; null for an ordinary order. */
export function quoteState(
  group: Pick<OrderGroup, "deliveryMethod" | "quoteSentAt" | "paymentStatus" | "paymentMethod">,
): QuoteState | null {
  if (group.deliveryMethod !== INSTALLATION_METHOD) return null;
  if (group.paymentStatus === "paid") return group.quoteSentAt ? "paid" : "consult";
  if (group.quoteSentAt) return "sent";
  return group.paymentMethod ? "pending" : "requested";
}

export const QUOTE_STATE_LABEL: Record<QuoteState, string> = {
  pending:   "Čaká na platbu za nápis",
  consult:   "Zaplatené — dohodnúť montáž",
  requested: "Čaká na cenovú ponuku",
  sent:      "Cenová ponuka pripravená",
  paid:      "Zaplatené",
};

/**
 * Sends the quote: the mounting price goes in beside the signs, the total is
 * what is now owed, and the order waits for payment. Refused once paid, so a
 * paid order's amount can never change under it.
 */
export async function sendInstallationQuote(
  groupId: string,
  installationCents: number,
  paymentMethod: PaymentMethodId | null,
): Promise<boolean> {
  const sql = await getDb();
  const rows = (await sql`
    UPDATE order_groups
    SET delivery_cents = ${installationCents},
        total_cents = items_cents + ${installationCents},
        payment_method = ${paymentMethod},
        quote_sent_at = now()
    WHERE id = ${groupId}
      AND delivery_method = ${INSTALLATION_METHOD}
      AND payment_status <> 'paid'
    RETURNING id
  `) as Row[];
  return rows.length > 0;
}
