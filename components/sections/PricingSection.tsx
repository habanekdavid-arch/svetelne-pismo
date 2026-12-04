import Link from "next/link";
import EyebrowPill from "@/components/ui/EyebrowPill";
import { LIGHT_BOX_LIT, LIGHT_BOX_PLAIN, MATERIALS } from "@/lib/options";
import { MIN_PRICE_GROSS, MIN_PRICE_NET } from "@/lib/pricing";
import { DELIVERY_PRICES } from "@/lib/shipping";
import { CREW, HOURLY_RATE, INSTALL_HOURS, PLATFORM_PER_DAY, TRANSPORT_CAP_NET } from "@/lib/installation";
import { netToGross, netFromGross, formatEur } from "@/lib/vat";
import { getT } from "@/lib/i18n/server";
import type { PriceTier } from "@/lib/types";

// Cenník on the home page ("Ceny" in the menu). Every figure is read from the
// tables the configurator and the cart price with (lib/options.ts,
// lib/shipping.ts, lib/installation.ts), VAT added the same way (lib/vat.ts) —
// so the list and the quote can never disagree. The exact price of a sign is
// still the configurator's: it measures the letters themselves.

const BANDS = ["do 3 m²", "3 – 5 m²", "nad 5 m²"] as const;

type Money = { gross: string; net: string };

const money = (net: number): Money => ({
  gross: formatEur(Math.round(netToGross(net))),
  net: formatEur(Math.round(net * 100) / 100),
});

function tiers(list: PriceTier[] | undefined): Money[] | null {
  if (!list || list.length === 0) return null;
  return BANDS.map((_, i) => money(list[Math.min(i, list.length - 1)].perM2));
}

type Card = {
  name: string;
  tagline: string;
  lit: Money[] | null;
  plain: Money[] | null;
  note?: string;
};

export default async function PricingSection() {
  const { t } = await getT();

  const cards: Card[] = MATERIALS.map((m) => ({
    name: m.displayName,
    tagline: m.tagline,
    lit: m.volumePricePerCm3 ? null : tiers(m.litPrice),
    plain: m.volumePricePerCm3 ? null : tiers(m.plainPrice),
    note: m.volumePricePerCm3
      ? t("{price} € za cm³ vytlačeného materiálu s DPH ({net} € bez DPH)", {
          price: netToGross(m.volumePricePerCm3).toLocaleString("sk-SK", { minimumFractionDigits: 3, maximumFractionDigits: 3 }),
          net: m.volumePricePerCm3.toLocaleString("sk-SK", { minimumFractionDigits: 2, maximumFractionDigits: 3 }),
        })
      : undefined,
  }));
  cards.push({
    name: "Svetelný box",
    tagline: "Logo na farebnom pozadí",
    lit: tiers(LIGHT_BOX_LIT),
    plain: tiers(LIGHT_BOX_PLAIN),
  });

  const netOf = (n: number) => t("{price} bez DPH", { price: formatEur(Math.round(n * 100) / 100) });
  const extras: Array<[string, string, string, string | null]> = [
    [t("Osobný odber"), t("Prievidza alebo Bratislava"), t("zadarmo"), null],
    [t("Kuriér DPD"), t("na vašu adresu"), formatEur(DELIVERY_PRICES.dpd), netOf(netFromGross(DELIVERY_PRICES.dpd))],
    [
      t("Inštalácia"),
      t("montáž + doprava podľa vzdialenosti z Prievidze (doprava najviac {cap} € bez DPH) — presnú sumu vypočíta košík podľa adresy", { cap: TRANSPORT_CAP_NET }),
      t("od {price}", { price: formatEur(netToGross(CREW * INSTALL_HOURS * HOURLY_RATE)) }),
      t("od {price}", { price: netOf(CREW * INSTALL_HOURS * HOURLY_RATE) }),
    ],
    [
      t("Plošina"),
      t("ak bude reklama vo výške"),
      t("{price} / deň", { price: formatEur(netToGross(PLATFORM_PER_DAY)) }),
      netOf(PLATFORM_PER_DAY),
    ],
  ];

  return (
    <section id="ceny" className="px-6 py-20 md:py-28" style={{ background: "var(--color-surface)" }}>
      <div className="mx-auto max-w-6xl">
        {/* Heading */}
        <div className="mx-auto mb-10 max-w-2xl text-center">
          <div className="mb-4 flex justify-center">
            <EyebrowPill>{t("Ceny")}</EyebrowPill>
          </div>
          <h2 className="section-heading text-4xl sm:text-5xl" style={{ color: "var(--color-foreground)" }}>
            {t("Koľko stojí svetelný nápis")}
          </h2>
          <p className="mx-auto mt-4 max-w-xl leading-7" style={{ color: "var(--color-muted)" }}>
            {t("Platíte za plochu písmen — každé písmeno v svojom obdĺžniku, medzery medzi slovami nie. Čím väčší nápis, tým nižšia cena za m².")}
          </p>
        </div>

        {/* Three facts */}
        <div className="mx-auto mb-10 flex max-w-3xl flex-wrap justify-center gap-2">
          {[
            t("Ceny za m² s DPH aj bez DPH"),
            t("Svetelné spredu aj zozadu za rovnakú cenu"),
            t("Najmenej {net} bez DPH ({price} s DPH) za nápis", { net: formatEur(MIN_PRICE_NET), price: formatEur(MIN_PRICE_GROSS) }),
          ].map((f) => (
            <span
              key={f}
              className="rounded-full px-4 py-1.5 text-[13px] font-semibold"
              style={{ background: "var(--color-background)", border: "1px solid var(--color-border)", color: "var(--color-foreground-soft)" }}
            >
              {f}
            </span>
          ))}
        </div>

        {/* One card per build */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c) => (
            <article
              key={c.name}
              className="flex flex-col rounded-field p-5"
              style={{ background: "var(--color-background)", border: "1px solid var(--color-border)" }}
            >
              <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--color-accent-text)" }}>
                {t(c.tagline)}
              </p>
              <h3 className="mt-1 text-lg font-extrabold tracking-tight" style={{ color: "var(--color-foreground)" }}>
                {t(c.name)}
              </h3>

              {c.note ? (
                <div className="mt-4 flex flex-1 items-center rounded-xl px-4 py-3" style={{ background: "var(--color-surface)" }}>
                  <p className="text-sm font-bold" style={{ color: "var(--color-foreground)" }}>{c.note}</p>
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {([["lit", t("Svetelné"), c.lit], ["plain", t("Nesvetelné"), c.plain]] as const).map(([kind, label, v]) => (
                    <div key={kind}>
                      <p className="mb-1.5 flex items-center gap-1.5 text-[12px] font-bold" style={{ color: "var(--color-muted)" }}>
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ background: kind === "lit" ? "var(--accent)" : "var(--color-border-strong)" }}
                          aria-hidden="true"
                        />
                        {label}
                      </p>
                      {v ? (
                        <div className="grid grid-cols-3 gap-1.5">
                          {BANDS.map((b, i) => (
                            <div key={b} className="rounded-lg px-2 py-1.5 text-center" style={{ background: "var(--color-surface)" }}>
                              <div className="text-[10px]" style={{ color: "var(--color-muted)" }}>{t(b)}</div>
                              <div className="text-[14px] font-extrabold tabular-nums" style={{ color: "var(--color-foreground)" }}>{v[i].gross}</div>
                              <div className="text-[10px] tabular-nums" style={{ color: "var(--color-muted)" }}>{t("{price} bez DPH", { price: v[i].net })}</div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="rounded-lg px-2 py-2 text-center text-[12px]" style={{ background: "var(--color-surface)", color: "var(--color-muted)" }}>
                          {t("v tomto prevedení sa nevyrába")}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>

        {/* Delivery, mounting, lift */}
        <div className="mt-10 overflow-hidden rounded-field" style={{ background: "var(--color-background)", border: "1px solid var(--color-border)" }}>
          <p className="px-5 pt-4 text-[13px] font-extrabold" style={{ color: "var(--color-foreground)" }}>
            {t("Doprava a montáž")}
          </p>
          <div>
            {extras.map(([name, sub, price, net], i) => (
              <div
                key={name}
                className="flex items-center justify-between gap-4 px-5 py-3"
                style={i > 0 ? { borderTop: "1px solid var(--color-border)" } : undefined}
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold" style={{ color: "var(--color-foreground)" }}>{name}</p>
                  <p className="text-[12px] leading-5" style={{ color: "var(--color-muted)" }}>{sub}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-extrabold tabular-nums" style={{ color: "var(--color-foreground)" }}>{price}</p>
                  {net && <p className="text-[11px] tabular-nums" style={{ color: "var(--color-muted)" }}>{net}</p>}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-8 flex justify-center">
          <Link
            href="/#konfigurator"
            className="btn-press rounded-2xl px-10 py-4 text-base font-black tracking-wide"
            style={{ background: "var(--accent)", color: "var(--accent-foreground)" }}
          >
            {t("Vypočítať cenu môjho nápisu")}
          </Link>
        </div>
      </div>
    </section>
  );
}
