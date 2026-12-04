import { zipSync, strToU8 } from "fflate";
import { getAdminIdentity } from "@/lib/admin-auth";
import { getOrder, getOrderGroup, groupOrderNumber, listOrdersForGroup, type Order } from "@/lib/orders";
import { getPreview } from "@/lib/order-previews.server";
import { getOrderLogoFile } from "@/lib/order-logos.server";
import { getUserProfile } from "@/lib/profile";
import {
  colorLabel,
  depthMmFor,
  faceColorOf,
  fontOptions,
  hasSeparateFace,
  materialById,
  variantLabel,
} from "@/lib/options";
import { signLabel } from "@/lib/sign-text";
import { deliveryPlace, DELIVERY_METHOD_LABEL, formatAddress } from "@/lib/shipping";
import { INSTALLATION_METHOD, PAYMENT_METHOD_LABEL } from "@/lib/payment-methods";
import { formatEur, formatNetOf } from "@/lib/vat";
import { formatDateTime } from "@/lib/dates";

export const runtime = "nodejs";

// "Stiahnuť všetky podklady" — everything the workshop needs for one order,
// in one ZIP: a summary of the order (customer, delivery or mounting, every
// sign with its full spec and price), the watermarked preview of each sign,
// and the customer's own logo file for a sign made from a logo. Admin only.

/** "Hlavná 12/A" safe as a file name inside the ZIP. */
function safe(name: string): string {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "subor";
}

function signLines(o: Order, i: number): string[] {
  const c = o.config;
  const font = fontOptions.find((f) => f.id === c.font)?.name ?? c.font;
  const cents = o.priceCents ?? o.price * 100;
  return [
    `${i + 1}. ${signLabel(c) || "Nápis"}`,
    c.logo ? null : `   Text: ${c.text.replace(/\n/g, " / ")}`,
    `   Svietenie: ${variantLabel(c)}`,
    `   Prevedenie: ${materialById(c.material).displayName}`,
    c.logo
      ? `   Logo: ${c.logo.name} — ${c.logo.kind === "box" ? "svetelný box (logo s pozadím)" : "vyrezané logo"}, čelo ${c.logo.facePrint ? "s potlačou z loga" : "jednofarebné"}`
      : `   Font: ${font}`,
    `   Výška: ${c.height} mm, hrúbka ${depthMmFor(c.material, c.height)} mm`,
    hasSeparateFace(c.material)
      ? `   Farby: čelo ${colorLabel(faceColorOf(c))}, telo ${colorLabel(c.bodyColor)}`
      : `   Farba: ${colorLabel(c.bodyColor)}`,
    `   Cena: ${formatEur(cents / 100)} s DPH (${formatNetOf(cents / 100)} bez DPH)`,
  ].filter((l): l is string => l !== null);
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminIdentity())) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const order = await getOrder(Number(id)).catch(() => null);
  if (!order) return new Response("Not found", { status: 404 });

  const group = order.groupId ? await getOrderGroup(order.groupId).catch(() => null) : null;
  const orders = group ? await listOrdersForGroup(group.id) : [order];
  const no = group ? groupOrderNumber(group) : order.number;
  const profile = await getUserProfile(order.userId).catch(() => null);

  const files: Record<string, Uint8Array> = {};
  const summary: string[] = [
    `Objednávka ${no}`,
    `Vytvorená: ${formatDateTime(group?.createdAt ?? order.createdAt)}`,
    "",
    "ZÁKAZNÍK",
    `${group?.customerName ?? order.customerName}`,
    profile?.companyName ? `${profile.companyName}${profile.ico ? `, IČO ${profile.ico}` : ""}${profile.dic ? `, DIČ ${profile.dic}` : ""}${profile.icDph ? `, IČ DPH ${profile.icDph}` : ""}` : null,
    `E-mail: ${group?.customerEmail ?? order.customerEmail}`,
    group?.customerPhone ? `Telefón: ${group.customerPhone}` : null,
    profile?.billing?.street ? `Fakturačná adresa: ${profile.billing.street}, ${profile.billing.zip} ${profile.billing.city}` : null,
    "",
  ].filter((l): l is string => l !== null);

  if (group) {
    const installation = group.deliveryMethod === INSTALLATION_METHOD;
    summary.push(installation ? "INŠTALÁCIA" : "DORUČENIE");
    if (installation) {
      const req = group.installationRequest;
      summary.push(`Miesto: ${req ? formatAddress(req.address) : deliveryPlace(group) ?? "—"}`);
      if (req?.price) {
        summary.push(`Vzdialenosť z Prievidze: ${req.price.km} km${req.price.estimated ? " (odhad)" : ""}`);
        if (req.price.place) summary.push(`Trasa počítaná na: ${req.price.place}`);
        summary.push(`Plošina: ${req.platform ? "áno" : "nie"}`);
        summary.push(`Elektrina: ${req.electricity ? "zákazník potvrdil, že prívod zabezpečí" : "—"}`);
      }
      if (req?.note) summary.push(`Poznámka: ${req.note}`);
    } else {
      summary.push(`${DELIVERY_METHOD_LABEL[group.deliveryMethod] ?? group.deliveryMethod}${deliveryPlace(group) ? ` — ${deliveryPlace(group)}` : ""}`);
      if (group.installationRequest) {
        summary.push(`Dopyt na inštaláciu: ${formatAddress(group.installationRequest.address)}${group.installationRequest.note ? ` — ${group.installationRequest.note}` : ""}`);
      }
    }
    summary.push(`Platba: ${group.paymentMethod ? PAYMENT_METHOD_LABEL[group.paymentMethod] : "—"} — ${group.paymentStatus === "paid" ? "zaplatené" : "nezaplatené"}`);
    summary.push("");
  }

  summary.push(`NÁPISY (${orders.length})`);
  for (const [i, o] of orders.entries()) {
    summary.push(...signLines(o, i), "");
    const prefix = `${String(i + 1).padStart(2, "0")}_${safe(signLabel(o.config) || "napis").slice(0, 40)}`;
    const preview = await getPreview(o.id).catch(() => null);
    if (preview) files[`${prefix}_nahlad.jpg`] = new Uint8Array(preview);
    if (o.config.logo) {
      const logo = await getOrderLogoFile(o.config.logo.id).catch(() => null);
      if (logo) files[`${prefix}_logo_${safe(logo.filename)}`] = new Uint8Array(logo.content);
    }
  }

  if (group) {
    const installation = group.deliveryMethod === INSTALLATION_METHOD;
    summary.push(
      "SPOLU",
      `Nápisy: ${formatEur(group.itemsCents / 100)} s DPH (${formatNetOf(group.itemsCents / 100)} bez DPH)`,
      `${installation ? "Inštalácia" : "Doprava"}: ${formatEur(group.deliveryCents / 100)} s DPH (${formatNetOf(group.deliveryCents / 100)} bez DPH)`,
      `Celkom: ${formatEur(group.totalCents / 100)} s DPH (${formatNetOf(group.totalCents / 100)} bez DPH)`,
    );
  }

  files["objednavka.txt"] = strToU8(summary.join("\r\n"));
  const zip = zipSync(files, { level: 6 });
  const name = `${safe(no)}-podklady.zip`;
  return new Response(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
