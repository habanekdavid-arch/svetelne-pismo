import type { Metadata } from "next";
import { formatDateTime, formatDate } from "@/lib/dates";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getAdminIdentity } from "@/lib/admin-auth";
import {
  getOrder,
  getOrderGroup,
  listOrdersForGroup,
  listOrdersForUser,
  PAYMENT_STATUS_LABEL,
  type OrderGroup,
} from "@/lib/orders";
import { getUserProfile, type Address } from "@/lib/profile";
import { isVerified } from "@/lib/email-verification.server";
import { prisma } from "@/lib/prisma";
import { previewIds } from "@/lib/order-previews.server";
import {
  fontOptions,
  MATERIALS,
  depthMmFor,
  hasSeparateFace,
  faceColorOf,
  colorLabel,
  variantLabel,
} from "@/lib/options";
import { formatEur, formatNetOf } from "@/lib/vat";
import { signLabel } from "@/lib/sign-text";
import StatusBadge from "@/components/orders/StatusBadge";
import AdminOrderActions from "@/components/admin/AdminOrderActions";
import PreviewImage from "@/components/orders/PreviewImage";
import AdminNav from "@/components/admin/AdminNav";
import { Label, SpecLine, DeliveryPanel } from "@/components/admin/OrderBits";

export const metadata: Metadata = {
  title: "Detail objednávky | rozsvieťTO",
  robots: { index: false, follow: false },
};

// One order on its own page: everything about the customer written out
// (account, company, both addresses), the sign in full, delivery and payment
// with the actions that go with them, and the other signs from the same
// checkout.
export default async function AdminOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminIdentity();
  // Only a signed-in account listed in ADMIN_EMAILS gets in; anyone else
  // sees an ordinary 404, as if there were no admin at all.
  if (!session) notFound();

  const { id } = await params;
  const order = await getOrder(Number(id));
  if (!order) notFound();

  const group: OrderGroup | null = order.groupId ? await getOrderGroup(order.groupId) : null;
  const [profile, user, verified, userOrders] = await Promise.all([
    getUserProfile(order.userId).catch(() => null),
    prisma.user.findUnique({ where: { id: order.userId } }).catch(() => null),
    isVerified(order.userId).catch(() => true),
    listOrdersForUser(order.userId).catch(() => []),
  ]);
  const hasPreview = (await previewIds([order.id]).catch(() => new Set<number>())).has(order.id);
  const siblings = group ? (await listOrdersForGroup(group.id)).filter((o) => o.id !== order.id) : [];

  const font = fontOptions.find((f) => f.id === order.config.font);
  const material = MATERIALS.find((m) => m.id === order.config.material);
  const phone = group?.customerPhone || profile?.phone || "";
  const company = profile?.accountType === "COMPANY";

  return (
    <main className="min-h-screen px-5 py-12" style={{ background: "var(--color-surface)" }}>
      <div className="mx-auto max-w-6xl">
        <AdminNav active="orders" />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/admin" className="text-sm font-semibold underline underline-offset-4" style={{ color: "var(--color-muted)" }}>
            ← Späť na objednávky
          </Link>
          {/* Everything for the workshop in one ZIP — summary, previews, logo files. */}
          <a
            href={`/api/admin/order-files/${order.id}`}
            className="rounded-full px-5 py-2.5 text-sm font-extrabold"
            style={{ background: "var(--accent)", color: "var(--accent-foreground)" }}
          >
            Stiahnuť všetky podklady (ZIP)
          </a>
        </div>

        {/* Header — number, state, price, date, and what to do next */}
        <div
          className="mt-4 flex flex-wrap items-start justify-between gap-6 rounded-3xl border p-6"
          style={{ background: "var(--color-background)", borderColor: "var(--color-border)" }}
        >
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight" style={{ color: "var(--color-foreground)" }}>
              {order.number}
            </h1>
            <p className="mt-1 text-sm" style={{ color: "var(--color-muted)" }}>
              Prijatá{" "}
              {formatDateTime(order.createdAt)}{" "}
              · #{order.id}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <StatusBadge status={order.status} />
              {group && (
                <span
                  className="inline-flex rounded-full border px-3 py-1 text-xs font-bold"
                  style={{ borderColor: "var(--color-border)", color: "var(--color-foreground-soft)" }}
                >
                  Platba: {PAYMENT_STATUS_LABEL[group.paymentStatus]}
                </span>
              )}
            </div>
          </div>
          <div className="text-right">
            <Label>Cena nápisu s DPH</Label>
            <p className="text-3xl font-extrabold" style={{ color: "var(--color-foreground)" }}>
              {formatEur(order.price)}
            </p>
            <p className="text-xs" style={{ color: "var(--color-muted)" }}>{formatNetOf(order.price)} bez DPH</p>
            {group && (
              <p className="mt-1 text-xs" style={{ color: "var(--color-muted)" }}>
                Celá objednávka {formatEur(group.totalCents / 100)} vrátane dopravy
              </p>
            )}
          </div>
          <div className="w-full sm:w-auto">
            <AdminOrderActions
              orderId={order.id}
              orderNumber={order.number}
              status={order.status}
              customerEmail={order.customerEmail}
              hasPreview={hasPreview}
            />
          </div>
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-3">
          {/* Customer */}
          <Card title="Zákazník">
            <dl className="space-y-1.5">
              <SpecLine label="Meno" value={order.customerName} />
              <Row label="E-mail">
                <a href={`mailto:${order.customerEmail}`} className="underline">{order.customerEmail}</a>
              </Row>
              {phone && (
                <Row label="Telefón">
                  <a href={`tel:${phone.replace(/\s/g, "")}`} className="underline">{phone}</a>
                </Row>
              )}
              <SpecLine label="E-mail overený" value={verified ? "áno" : "nie"} />
              <SpecLine label="Typ účtu" value={company ? "Firma" : profile?.soleTrader ? "Živnostník" : "Súkromná osoba"} />
              {company && <SpecLine label="Firma" value={profile?.companyName || "—"} />}
              {(company || profile?.soleTrader) && (
                <>
                  <SpecLine label="IČO" value={profile?.ico || "—"} />
                  <SpecLine label="DIČ" value={profile?.dic || "—"} />
                  {profile?.vatPayer && <SpecLine label="IČ DPH" value={profile.icDph || "—"} />}
                </>
              )}
              {user && (
                <SpecLine
                  label="Registrovaný od"
                  value={formatDate(user.createdAt)}
                />
              )}
              <SpecLine label="Objednávok spolu" value={String(userOrders.length)} />
            </dl>

            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
              <AddressBlock title="Fakturačná adresa" address={profile?.billing} fallback="Rovnaká ako dodacia" />
              <AddressBlock title="Dodacia adresa z účtu" address={profile?.shipping} />
            </div>
            {!profile && (
              <p className="mt-3 text-xs" style={{ color: "var(--color-muted)" }}>
                Zákazník nemá vyplnený profil (starší účet).
              </p>
            )}
            {user && (
              <Link
                href={`/admin/pouzivatelia#${user.id}`}
                className="mt-4 inline-block text-xs font-bold underline"
                style={{ color: "var(--color-foreground)" }}
              >
                Zobraziť zákazníka v zozname používateľov
              </Link>
            )}
          </Card>

          {/* The sign */}
          <Card title={order.config.logo ? "Logo" : "Nápis"}>
            {hasPreview && (
              <PreviewImage
                src={`/api/orders/${order.id}/preview`}
                alt={`Náhľad nápisu ${signLabel(order.config)}`}
                className="mb-4 rounded-2xl border border-[var(--color-border)]"
              />
            )}
            <p className="whitespace-pre-line text-xl font-extrabold" style={{ color: "var(--color-foreground)" }}>
              {order.config.logo ? signLabel(order.config) : order.config.text}
            </p>
            {order.config.logo && (
              <a
                href={`/api/admin/order-logo/${order.config.logo.id}`}
                className="mt-2 inline-block rounded-full px-4 py-2 text-xs font-bold"
                style={{ background: "var(--accent)", color: "var(--accent-foreground)" }}
              >
                Stiahnuť súbor loga
              </a>
            )}
            <dl className="mt-4 space-y-1.5">
              <SpecLine label="Svietenie" value={variantLabel(order.config)} />
              <SpecLine label="Prevedenie" value={material?.displayName ?? order.config.material} />
              {order.config.logo ? (
                <>
                  <SpecLine label="Vyhotovenie" value={order.config.logo.kind === "box" ? "svetelný box (logo s pozadím)" : "vyrezané logo"} />
                  <SpecLine label="Čelo" value={order.config.logo.facePrint ? "potlač z loga" : "jednofarebné"} />
                </>
              ) : (
                <SpecLine label="Font" value={font?.name ?? order.config.font} />
              )}
              <SpecLine label={order.config.logo ? "Výška loga" : "Výška písmen"} value={`${order.config.height} mm`} />
              <SpecLine label="Hrúbka" value={`${depthMmFor(order.config.material, order.config.height)} mm`} />
              {hasSeparateFace(order.config.material) ? (
                <>
                  <SpecLine label="Čelo" value={colorLabel(faceColorOf(order.config))} />
                  <SpecLine label="Telo" value={colorLabel(order.config.bodyColor)} />
                </>
              ) : (
                <SpecLine label="Farba" value={colorLabel(order.config.bodyColor)} />
              )}
            </dl>
          </Card>

          {/* Delivery and payment, with the quote form / "Platba prijatá" */}
          <Card title="Doprava a platba">
            <DeliveryPanel group={group} />
          </Card>
        </div>

        {siblings.length > 0 && (
          <div className="mt-6">
            <Card title={`Ďalšie nápisy v tej istej objednávke (${siblings.length})`}>
              <ul className="space-y-2">
                {siblings.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 text-sm">
                    <Link href={`/admin/objednavka/${s.id}`} className="font-bold underline" style={{ color: "var(--color-foreground)" }}>
                      {s.number} — {signLabel(s.config)}
                    </Link>
                    <span style={{ color: "var(--color-muted)" }}>{formatEur(s.price)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        )}
      </div>
    </main>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section
      className="rounded-3xl border p-6 text-sm"
      style={{ background: "var(--color-background)", borderColor: "var(--color-border)", color: "var(--color-foreground-soft)" }}
    >
      <h2 className="mb-4 text-base font-extrabold" style={{ color: "var(--color-foreground)" }}>{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt style={{ color: "var(--color-muted)" }}>{label}</dt>
      <dd className="truncate font-semibold">{children}</dd>
    </div>
  );
}

function AddressBlock({ title, address, fallback }: { title: string; address?: Address; fallback?: string }) {
  const filled = address && (address.street || address.city || address.zip);
  return (
    <div>
      <Label>{title}</Label>
      {filled ? (
        <p className="font-semibold leading-6" style={{ color: "var(--color-foreground)" }}>
          {address.street}
          <br />
          {address.zip} {address.city}
          {address.country && (
            <>
              <br />
              {address.country}
            </>
          )}
        </p>
      ) : (
        <p style={{ color: "var(--color-muted)" }}>{fallback ?? "—"}</p>
      )}
    </div>
  );
}
