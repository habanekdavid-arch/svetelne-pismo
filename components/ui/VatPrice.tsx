"use client";

import { formatEur, formatNetOf } from "@/lib/vat";
import { useT } from "@/lib/i18n/client";

// Every price the customer sees is shown both ways: with VAT, and without it
// beneath or beside it — the shop sells to companies as much as to people.
//
//   stacked  "308 €"  over  "250,41 € bez DPH"
//   inline   "308 € · 250,41 € bez DPH"

export default function VatPrice({
  gross,
  layout = "stacked",
  netClassName = "text-[11px] font-medium",
}: {
  gross: number;
  layout?: "stacked" | "inline";
  netClassName?: string;
}) {
  const t = useT();
  const net = (
    <span className={netClassName} style={{ color: "var(--color-muted)" }}>
      {t("{price} bez DPH", { price: formatNetOf(gross) })}
    </span>
  );
  if (layout === "inline") {
    return (
      <span>
        {formatEur(gross)} <span style={{ color: "var(--color-muted)" }}>·</span> {net}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      <span>{formatEur(gross)}</span>
      {net}
    </span>
  );
}
