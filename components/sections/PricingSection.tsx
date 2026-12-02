import Link from "next/link";
import EyebrowPill from "@/components/ui/EyebrowPill";
import { LIGHT_BOX_LIT, LIGHT_BOX_PLAIN, MATERIALS } from "@/lib/options";
import { MIN_PRICE_GROSS } from "@/lib/pricing";
import { netToGross, formatEur } from "@/lib/vat";
import { getT } from "@/lib/i18n/server";
import type { PriceTier } from "@/lib/types";

// Cenník on the home page ("Ceny" in the menu). Every figure is read from the
// same tables the configurator prices with (lib/options.ts), with VAT added
// the same way (lib/vat.ts) — so the list and the quote can never disagree.
// The exact price of a sign is still the configurator's: it measures the
// letters themselves.

const BANDS = ["do 3 m²", "3 – 5 m²", "nad 5 m²"] as const;

function perM2(tiers: PriceTier[] | undefined): string[] | null {
  if (!tiers || tiers.length === 0) return null;
  return BANDS.map((_, i) => {
    const tier = tiers[Math.min(i, tiers.length - 1)];
    return `${formatEur(Math.round(netToGross(tier.perM2)))}`;
  });
}

type Row = { name: string; lit: string[] | null; plain: string[] | null; note?: string };

export default async function PricingSection() {
  const { t } = await getT();

  const rows: Row[] = MATERIALS.map((m) => {
    if (m.volumePricePerCm3) {
      const cm3 = netToGross(m.volumePricePerCm3).toLocaleString("sk-SK", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
      return { name: m.displayName, lit: null, plain: null, note: t("{price} € za cm³ vytlačeného materiálu", { price: cm3 }) };
    }
    return { name: m.displayName, lit: perM2(m.litPrice), plain: perM2(m.plainPrice) };
  });
  rows.push({ name: "Svetelný box (logo na farebnom pozadí)", lit: perM2(LIGHT_BOX_LIT), plain: perM2(LIGHT_BOX_PLAIN) });

  const cell = "px-3 py-2.5 text-right tabular-nums whitespace-nowrap";

  return (
    <section id="ceny" className="px-6 py-20 md:py-28" style={{ background: "var(--color-surface)" }}>
      <div className="mx-auto max-w-6xl">
        <div className="mx-auto mb-12 max-w-2xl text-center">
          <div className="mb-4 flex justify-center">
            <EyebrowPill>{t("Ceny")}</EyebrowPill>
          </div>
          <h2 className="section-heading text-4xl sm:text-5xl" style={{ color: "var(--color-foreground)" }}>
            {t("Koľko stojí svetelný nápis")}
          </h2>
          <p className="mx-auto mt-4 max-w-xl leading-7" style={{ color: "var(--color-muted)" }}>
            {t("Platíte za plochu písmen — každé písmeno v svojom obdĺžniku, medzery medzi slovami nie. Čím väčší nápis, tým nižšia cena za m². Presnú cenu vášho nápisu vypočíta konfigurátor.")}
          </p>
        </div>

        {/* Phones: one card per build. */}
        <div className="grid gap-3 md:hidden">
          {rows.map((r) => (
            <div key={r.name} className="rounded-field p-4" style={{ border: "1px solid var(--color-border)", background: "var(--color-background)", color: "var(--color-foreground)" }}>
              <p className="text-[15px] font-extrabold">{t(r.name)}</p>
              {r.note ? (
                <p className="mt-2 text-[13px]" style={{ color: "var(--color-foreground-soft)" }}>{r.note}</p>
              ) : (
                ([[t("Svetelné"), r.lit], [t("Nesvetelné"), r.plain]] as const).filter(([, v]) => v).map(([label, v]) => (
                  <div key={label} className="mt-3">
                    <p className="text-[12px] font-bold" style={{ color: "var(--color-muted)" }}>{label}</p>
                    <div className="mt-1 grid grid-cols-3 gap-2 text-[13px]">
                      {BANDS.map((b, i) => (
                        <div key={b}>
                          <div className="text-[11px]" style={{ color: "var(--color-muted)" }}>{t(b)}</div>
                          <div className="font-bold tabular-nums">{v![i]}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          ))}
        </div>

        <div className="hidden overflow-x-auto rounded-field md:block" style={{ border: "1px solid var(--color-border)", background: "var(--color-background)" }}>
          <table className="w-full min-w-[720px] border-collapse text-[14px]" style={{ color: "var(--color-foreground)" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--color-border)" }}>
                <th rowSpan={2} className="px-4 py-3 text-left font-extrabold">{t("Prevedenie")}</th>
                <th colSpan={3} className="px-3 pt-3 text-center font-extrabold">{t("Svetelné")}</th>
                <th colSpan={3} className="px-3 pt-3 text-center font-extrabold" style={{ borderLeft: "1px solid var(--color-border)" }}>{t("Nesvetelné")}</th>
              </tr>
              <tr className="text-[12px]" style={{ color: "var(--color-muted)", borderBottom: "1px solid var(--color-border)" }}>
                {BANDS.map((b) => <th key={`l${b}`} className="px-3 pb-3 text-right font-semibold">{t(b)}</th>)}
                {BANDS.map((b, i) => (
                  <th key={`p${b}`} className="px-3 pb-3 text-right font-semibold" style={i === 0 ? { borderLeft: "1px solid var(--color-border)" } : undefined}>{t(b)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} style={{ borderBottom: "1px solid var(--color-border)" }}>
                  <td className="px-4 py-2.5 font-bold">{t(r.name)}</td>
                  {r.note ? (
                    <td colSpan={6} className="px-3 py-2.5 text-center" style={{ color: "var(--color-foreground-soft)" }}>{r.note}</td>
                  ) : (
                    <>
                      {(r.lit ?? BANDS.map(() => "—")).map((v, i) => <td key={`l${i}`} className={cell}>{v}</td>)}
                      {(r.plain ?? BANDS.map(() => "—")).map((v, i) => (
                        <td key={`p${i}`} className={cell} style={i === 0 ? { borderLeft: "1px solid var(--color-border)" } : undefined}>{v}</td>
                      ))}
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-6 grid gap-3 text-[13px] leading-6 sm:grid-cols-3" style={{ color: "var(--color-muted)" }}>
          <p>{t("Ceny sú za m² vrátane 23 % DPH. Svetelné spredu aj zozadu stoja rovnako.")}</p>
          <p>{t("Najnižšia cena za jeden nápis je {price}.", { price: formatEur(MIN_PRICE_GROSS) })}</p>
          <p>{t("Doprava: osobný odber v Prievidzi alebo v Bratislave zadarmo, kuriér DPD 18,45 €.")}</p>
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
