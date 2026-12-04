import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CheckCircle2, Clock, Mail, Package, Wrench } from "lucide-react";
import { getUserSession } from "@/lib/user-auth";
import { getOrderGroup, groupOrderNumber, listOrdersForGroup, quoteState } from "@/lib/orders";
import { materialById, variantLabel } from "@/lib/options";
import { signLabel } from "@/lib/sign-text";
import VatPrice from "@/components/ui/VatPrice";
import { formatEur } from "@/lib/vat";
import { bankAccount, variableSymbol } from "@/lib/bank";
import { INSTALLATION_METHOD } from "@/lib/payment-methods";
import { afterMadeText, deliveryPlace, DELIVERY_METHOD_LABEL, PRODUCTION_TIME } from "@/lib/shipping";
import AwaitPayment from "@/components/orders/AwaitPayment";
import { getT } from "@/lib/i18n/server";
import { rich } from "@/lib/i18n/rich";

export const metadata: Metadata = {
  title: "Ďakujeme za objednávku | rozsvieťTO",
  robots: { index: false },
};

// Where the customer lands once the order is in: back from Stripe after
// paying by card, or straight from the cart after choosing a bank transfer or
// an order with installation. It thanks them, says plainly where the order
// stands, and what happens next — and for a transfer it is where the payment
// details are.
//
// Whether an order is paid is read from the row, which only the verified
// Stripe webhook writes; the redirect decides nothing.

type Props = { params: Promise<{ id: string }> };

export default async function ThankYouPage({ params }: Props) {
  const { t } = await getT();
  const session = await getUserSession();
  if (!session) redirect("/prihlasenie");

  const { id } = await params;
  const group = await getOrderGroup(id);
  if (!group || group.userId !== session.userId) notFound();
  const orders = await listOrdersForGroup(id);

  const no = groupOrderNumber(group);
  const paid = group.paymentStatus === "paid";
  const installation = group.deliveryMethod === INSTALLATION_METHOD;
  const quote = quoteState(group);
  const card = group.paymentMethod === "card";
  const transfer = group.paymentMethod === "transfer";
  const waitingForCard = card && !paid && group.paymentStatus !== "failed";
  const bank = transfer && !paid ? bankAccount() : null;
  const vs = orders[0] ? variableSymbol(orders[0].id) : null;

  const status = paid
    ? { tone: "ok" as const, title: t("Platba prebehla"), text: t("Zaplatili ste {amount}. Ďakujeme!", { amount: formatEur(group.totalCents / 100) }) }
    : quote === "requested"
      ? { tone: "info" as const, title: t("Pripravíme cenovú ponuku"), text: t("Objednávka s montážou nevyžaduje platbu vopred. Pošleme vám cenovú ponuku s montážou a ozveme sa telefonicky.") }
      : waitingForCard
        ? { tone: "wait" as const, title: t("Platbu overujeme…"), text: t("Potvrdenie od banky zvyčajne príde do pár sekúnd. Stránka sa obnoví sama.") }
        : group.paymentStatus === "failed"
          ? { tone: "warn" as const, title: t("Platba neprebehla"), text: t("Nič sme vám nestrhli. Objednávku máme uloženú a zaplatiť ju môžete znova v detaile objednávky.") }
          : transfer
            ? { tone: "info" as const, title: t("Čakáme na platbu prevodom"), text: t("Pošlite prosím sumu na účet nižšie. Výrobu začneme hneď, ako platba príde.") }
            : { tone: "info" as const, title: t("Objednávku sme prijali"), text: t("Ozveme sa vám s potvrdením ceny, termínu a platby.") };

  const tones = {
    ok:   { bg: "#f0fdf4", border: "#bbf7d0", fg: "#166534" },
    wait: { bg: "#fffbeb", border: "#fde68a", fg: "#92400e" },
    warn: { bg: "#fef2f2", border: "#fecaca", fg: "#991b1b" },
    info: { bg: "var(--color-surface)", border: "var(--color-border)", fg: "var(--color-foreground)" },
  }[status.tone];

  const steps = [
    { Icon: Mail, text: t("Potvrdenie objednávky sme poslali na {email}.", { email: group.customerEmail }) },
    installation
      ? { Icon: Wrench, text: quote === "requested" ? t("Pripravíme cenovú ponuku s montážou. Po jej úhrade začneme vyrábať.") : group.installationRequest?.price ? t("Inštalácia je súčasťou objednávky. Výrobu začneme hneď po platbe a keď bude nápis hotový, dohodneme termín montáže.") : t("Po prijatí platby za nápis vás budeme kontaktovať — dohodneme montáž a realizáciu: termín, detaily a cenu montáže. Výrobu začneme hneď po platbe.") }
      : { Icon: Clock, text: `${t(PRODUCTION_TIME)} ${t("Výrobu začneme po prijatí platby.")}` },
    ...(installation ? [] : [{ Icon: Package, text: t(afterMadeText(group.deliveryMethod)) }]),
  ];

  const where = installation
    ? deliveryPlace(group)
    : [DELIVERY_METHOD_LABEL[group.deliveryMethod] ? t(DELIVERY_METHOD_LABEL[group.deliveryMethod]) : null, deliveryPlace(group)].filter(Boolean).join(" — ");

  return (
    <main className="px-5 py-14 md:py-20" style={{ background: "var(--color-background)" }}>
      {waitingForCard && <AwaitPayment />}
      <div className="mx-auto max-w-2xl">
        <div className="text-center">
          <span
            className="mx-auto flex h-16 w-16 items-center justify-center rounded-full"
            style={{ background: "var(--accent)", color: "#000" }}
            aria-hidden="true"
          >
            <CheckCircle2 size={34} strokeWidth={2.2} />
          </span>
          <h1 className="main-heading mt-5 text-3xl md:text-4xl" style={{ color: "var(--color-foreground)" }}>
            {t("Ďakujeme za objednávku!")}
          </h1>
          <p className="mt-3 text-[15px]" style={{ color: "var(--color-muted)" }}>
            {rich(t("Číslo objednávky {number}"), { number: <strong style={{ color: "var(--color-foreground)" }}>{no}</strong> })}
          </p>
        </div>

        <div
          role="status"
          className="mt-8 rounded-3xl px-5 py-4"
          style={{ background: tones.bg, border: `1px solid ${tones.border}`, color: tones.fg }}
        >
          <p className="text-[16px] font-extrabold">{status.title}</p>
          <p className="mt-1 text-[14px] leading-6">{status.text}</p>
        </div>

        {bank && vs && (
          <dl
            className="mt-4 space-y-2 rounded-3xl p-5 text-sm"
            style={{ background: "#fff7ed", border: "1px solid #fed7aa" }}
          >
            <p className="mb-1 text-[14px] font-extrabold" style={{ color: "#111" }}>{t("Platobné údaje")}</p>
            <Row label={t("Suma")} value={formatEur(group.totalCents / 100)} />
            <Row label={t("IBAN")} value={bank.iban} />
            {bank.bic && <Row label={t("BIC / SWIFT")} value={bank.bic} />}
            <Row label={t("Variabilný symbol")} value={vs} />
            <Row label={t("Príjemca")} value={bank.holder} />
            <Row label={t("Správa pre príjemcu")} value={t("Objednávka {number}", { number: no })} />
          </dl>
        )}

        <section className="mt-8">
          <h2 className="text-[15px] font-extrabold" style={{ color: "var(--color-foreground)" }}>{t("Čo bude nasledovať")}</h2>
          <ol className="mt-3 space-y-2.5">
            {steps.map(({ Icon, text }, i) => (
              <li
                key={i}
                className="flex items-start gap-3 rounded-2xl px-4 py-3"
                style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)" }}
              >
                <span
                  className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                  style={{ background: "var(--color-background)", border: "1px solid var(--color-border-strong)" }}
                  aria-hidden="true"
                >
                  <Icon size={15} strokeWidth={2.2} />
                </span>
                <span className="text-[14px] leading-6" style={{ color: "var(--color-foreground-soft)" }}>{text}</span>
              </li>
            ))}
          </ol>
        </section>

        <section
          className="mt-8 rounded-3xl p-5"
          style={{ background: "var(--color-surface)", border: "1px solid var(--color-border)" }}
        >
          <h2 className="text-[15px] font-extrabold" style={{ color: "var(--color-foreground)" }}>{t("Súhrn")}</h2>
          <ul className="mt-3 space-y-2">
            {orders.map((o) => (
              <li key={o.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-bold" style={{ color: "var(--color-foreground)" }}>
                    {signLabel(o.config) || t("Váš nápis")}
                  </p>
                  <p className="text-[12.5px]" style={{ color: "var(--color-muted)" }}>
                    {t(materialById(o.config.material).displayName)} · {o.config.height} mm · {t(variantLabel(o.config))}
                  </p>
                </div>
                <span className="shrink-0 text-[14px] font-black" style={{ color: "var(--color-foreground)" }}>
                  <VatPrice gross={(o.priceCents ?? o.price * 100) / 100} />
                </span>
              </li>
            ))}
          </ul>
          <dl className="mt-4 space-y-1.5 border-t pt-3 text-[13.5px]" style={{ borderColor: "var(--color-border)" }}>
            {where && <Row label={installation ? t("Adresa inštalácie") : t("Doprava")} value={where} />}
            {!installation && group.deliveryCents > 0 && <Row label={t("Cena dopravy")} value={formatEur(group.deliveryCents / 100)} />}
            <div className="flex items-baseline justify-between pt-1">
              <dt className="font-bold" style={{ color: "var(--color-muted)" }}>
                {quote === "requested" || quote === "pending" || quote === "consult" ? t("Za nápisy s DPH") : t("Spolu s DPH")}
              </dt>
              <dd className="text-xl font-black" style={{ color: "var(--color-foreground)" }}>
                <VatPrice gross={group.totalCents / 100} />
              </dd>
            </div>
          </dl>
        </section>

        <div className="mt-8 flex flex-wrap justify-center gap-2">
          <Link
            href={`/objednavka/${group.id}`}
            className="rounded-2xl px-6 py-3.5 text-sm font-bold transition hover:-translate-y-px"
            style={{ background: "var(--color-background)", color: "var(--color-foreground)", border: "2px solid var(--color-foreground)" }}
          >
            {t("Detail objednávky")}
          </Link>
          <Link
            href="/#konfigurator"
            className="rounded-2xl px-6 py-3.5 text-sm font-black transition hover:-translate-y-px"
            style={{ background: "var(--accent)", color: "#000", border: "2px solid var(--accent)" }}
          >
            {t("Navrhnúť ďalší nápis")}
          </Link>
        </div>

        <p className="mt-6 text-center text-[13px]" style={{ color: "var(--color-muted)" }}>
          {rich(t("Otázky? Napíšte na {email} alebo zavolajte na {phone}."), {
            email: <a href="mailto:info@4frommedia.sk" className="font-semibold underline">info@4frommedia.sk</a>,
            phone: <a href="tel:+421907907097" className="font-semibold underline">+421 907 907 097</a>,
          })}
        </p>
      </div>
    </main>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt style={{ color: "var(--color-muted)" }}>{label}</dt>
      <dd className="text-right font-semibold" style={{ color: "var(--color-foreground)" }}>{value}</dd>
    </div>
  );
}
