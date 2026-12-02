import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { isLogoFile, MAX_LOGO_BYTES } from "@/lib/logo";
import { saveOrderLogo, type OrderLogoMetrics } from "@/lib/order-logos.server";

// A logo going into the cart: the file is kept here (lib/order-logos.server.ts)
// and the cart line carries only the id it gets back. With it come the numbers
// the configurator measured when it traced the logo — what the server prices
// the sign from — checked to be sensible numbers for a logo.

export const runtime = "nodejs";

function num(v: FormDataEntryValue | null): number {
  return typeof v === "string" ? Number(v) : NaN;
}

export async function POST(req: Request) {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  if (!isLogoFile(file.name)) return NextResponse.json({ error: "bad_type" }, { status: 400 });
  if (file.size <= 0 || file.size > MAX_LOGO_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413 });

  const metrics: OrderLogoMetrics = {
    kind: form.get("kind") === "box" ? "box" : "cut",
    aspect: num(form.get("aspect")),
    partsArea: num(form.get("partsArea")),
    inkRatio: num(form.get("inkRatio")),
    maxPartW: num(form.get("maxPartW")),
    maxPartH: num(form.get("maxPartH")),
  };
  const ok =
    Number.isFinite(metrics.aspect) && metrics.aspect >= 0.05 && metrics.aspect <= 40 &&
    Number.isFinite(metrics.partsArea) && metrics.partsArea > 0 && metrics.partsArea <= metrics.aspect * 1.05 &&
    Number.isFinite(metrics.inkRatio) && metrics.inkRatio > 0 && metrics.inkRatio <= 1 &&
    Number.isFinite(metrics.maxPartW) && metrics.maxPartW > 0 && metrics.maxPartW <= metrics.aspect * 1.05 &&
    Number.isFinite(metrics.maxPartH) && metrics.maxPartH > 0 && metrics.maxPartH <= 1.05;
  if (!ok) return NextResponse.json({ error: "bad_metrics" }, { status: 400 });
  // A light box is billed as the whole rectangle.
  if (metrics.kind === "box") metrics.partsArea = metrics.aspect;

  const id = randomUUID();
  await saveOrderLogo({
    id,
    filename: file.name.slice(0, 200),
    contentType: file.type || "application/octet-stream",
    content: Buffer.from(await file.arrayBuffer()),
    metrics,
  });
  return NextResponse.json({ id });
}
