import type { Metadata } from "next";
import { formatDateTime } from "@/lib/dates";
import { signLabel } from "@/lib/sign-text";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getUserSession } from "@/lib/user-auth";
import {
  listGroupsByIds,
  listOrdersForUser,
  orderCountLabel,
  ORDER_STATUS_LABEL,
  QUOTE_STATE_LABEL,
  quoteState,
} from "@/lib/orders";
import { fontOptions, MATERIALS, depthMmFor, faceColorOf, variantLabel } from "@/lib/options";
import VatPrice from "@/components/ui/VatPrice";
import StatusBadge from "@/components/orders/StatusBadge";
import AccountShell from "@/components/account/AccountShell";
import { AccountSection } from "@/components/account/AccountSection";
import { getT } from "@/lib/i18n/server";
import { rich } from "@/lib/i18n/rich";

export const metadata: Metadata = {
  title: "Moje objednávky | rozsvieťTO",
};

// No middleware involved — same pattern as app/admin/page.tsx: read our own
// session cookie (lib/user-auth.ts) and redirect here if it's missing.
export default async function AccountOrdersPage() {
  const { t } = await getT();
  const session = await getUserSession();
  if (!session) redirect("/prihlasenie");

  const orders = await listOrdersForUser(session.userId);
  // The checkout each sign belongs to — where payment, delivery and, for an
  // order with installation, the quote live.
  const groups = await listGroupsByIds(orders.map((o) => o.groupId ?? ""));

  return (
    <AccountShell title={t("Moje objednávky")} description={t("Tu nájdete svoje objednávky, ich stav a históriu.")}>
      <AccountSection
        title={t("História objednávok")}
        badge={
          <div
            className="shrink-0 rounded-full px-3 py-1 text-xs font-semibold"
            style={{ background: "var(--color-surface)", color: "var(--color-muted)" }}
          >
            {orderCountLabel(orders.length, t)}
          </div>
        }
      >
        {orders.length === 0 ? (
          <div
            className="mt-6 rounded-2xl p-6 text-sm"
            style={{
              border: "1px dashed var(--color-border-strong)",
              background: "var(--color-surface)",
              color: "var(--color-muted)",
            }}
          >
            {rich(t("Zatiaľ tu nevidíte žiadne objednávky. {link}."), {
              link: (
                <Link
                  href="/#konfigurator"
                  className="font-semibold underline underline-offset-2"
                  style={{ color: "var(--color-foreground)" }}
                >
                  {t("Navrhnite si nápis")}
                </Link>
              ),
            })}
          </div>
        ) : (
          <div className="mt-6 space-y-3">
            {orders.map((o) => {
              const font     = fontOptions.find((f) => f.id === o.config.font);
              const material = MATERIALS.find((m) => m.id === o.config.material);
              const group = o.groupId ? groups.get(o.groupId) : undefined;
              const quote = group ? quoteState(group) : null;

              const cardStyle = { background: "var(--color-surface)", border: "1px solid var(--color-border)" };
              const body = (
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-full"
                          style={{ background: faceColorOf(o.config), border: `3px solid ${o.config.bodyColor}` }}
                          aria-hidden="true"
                        />
                        <p className="truncate text-base font-extrabold" style={{ color: "var(--color-foreground)" }}>
                          {signLabel(o.config) || t("Váš text")}
                        </p>
                      </div>
                      <p className="mt-1 text-[13px]" style={{ color: "var(--color-muted)" }}>
                        {font?.name ?? o.config.font} · {material ? t(material.displayName) : o.config.material} ·{" "}
                        {t(variantLabel(o.config))} ·{" "}
                        {o.config.height} mm / {depthMmFor(o.config.material, o.config.height)} mm
                      </p>
                      <p className="mt-1.5 text-xs" style={{ color: "var(--color-muted)" }}>
                        {t("Objednávka {number}", { number: o.number })} · {formatDateTime(o.createdAt)}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="text-lg font-extrabold" style={{ color: "var(--color-foreground)" }}>
                        <VatPrice gross={o.price} />
                      </p>
                      <div className="mt-1.5">
                        <StatusBadge status={o.status} label={t(ORDER_STATUS_LABEL[o.status])} />
                      </div>
                      {quote && (
                        <p
                          className="mt-1.5 text-xs font-bold"
                          style={{ color: quote === "sent" ? "#ea580c" : "var(--color-accent-text)" }}
                        >
                          {t(QUOTE_STATE_LABEL[quote])}
                        </p>
                      )}
                      {o.groupId && (
                        <span
                          className="mt-1.5 inline-block text-xs font-semibold underline underline-offset-2"
                          style={{ color: "var(--color-foreground)" }}
                        >
                          {quote === "sent" ? t("Zobraziť predfaktúru") : t("Detail objednávky")} →
                        </span>
                      )}
                    </div>
                  </div>
              );
              // The whole card opens the order — the "Detail" line is only its label.
              return o.groupId ? (
                <Link
                  key={o.id}
                  href={`/objednavka/${o.groupId}`}
                  className="block rounded-2xl p-5 transition hover:-translate-y-0.5 hover:shadow-md"
                  style={cardStyle}
                >
                  {body}
                </Link>
              ) : (
                <article key={o.id} className="rounded-2xl p-5" style={cardStyle}>
                  {body}
                </article>
              );
            })}
          </div>
        )}
      </AccountSection>
    </AccountShell>
  );
}
