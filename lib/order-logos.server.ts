import "server-only";

import { getDb } from "@/lib/db";

// The customer's logo file for a sign ordered from it — kept on the server
// from the moment it goes into the cart, because the cart itself lives in the
// browser and can carry only an id.
//
// Beside the file are the few numbers the price is worked out from, measured
// when the configurator traced the logo (lib/logo.ts logoSignSize): how wide
// it is for its height, and how much of that the separate pieces cover. The
// server prices the order from these, never from a price the browser sends.
//
// Created on first use like every other table here (lib/db.ts).

export type LogoKind = "cut" | "box";

export type OrderLogoMetrics = {
  kind: LogoKind;
  /** Width ÷ height. */
  aspect: number;
  /** The pieces' own rectangles added up, in logo heights². */
  partsArea: number;
  inkRatio: number;
  maxPartW: number;
  maxPartH: number;
};

export type OrderLogoFile = { filename: string; contentType: string; content: Buffer };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

let tableReady: Promise<void> | null = null;

async function ensureTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      const sql = await getDb();
      await sql`
        CREATE TABLE IF NOT EXISTS order_logos (
          id TEXT PRIMARY KEY,
          filename TEXT NOT NULL,
          content_type TEXT NOT NULL,
          size INTEGER NOT NULL,
          b64 TEXT NOT NULL,
          kind TEXT NOT NULL,
          aspect DOUBLE PRECISION NOT NULL,
          parts_area DOUBLE PRECISION NOT NULL,
          ink_ratio DOUBLE PRECISION NOT NULL,
          max_part_w DOUBLE PRECISION NOT NULL,
          max_part_h DOUBLE PRECISION NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
    })().catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  return tableReady;
}

export async function saveOrderLogo(input: {
  id: string;
  filename: string;
  contentType: string;
  content: Buffer;
  metrics: OrderLogoMetrics;
}): Promise<void> {
  await ensureTable();
  const sql = await getDb();
  const m = input.metrics;
  await sql`
    INSERT INTO order_logos (id, filename, content_type, size, b64, kind, aspect, parts_area, ink_ratio, max_part_w, max_part_h)
    VALUES (${input.id}, ${input.filename}, ${input.contentType}, ${input.content.length}, ${input.content.toString("base64")},
            ${m.kind}, ${m.aspect}, ${m.partsArea}, ${m.inkRatio}, ${m.maxPartW}, ${m.maxPartH})
  `;
}

export async function getOrderLogoMetrics(id: string): Promise<(OrderLogoMetrics & { filename: string }) | null> {
  await ensureTable();
  const sql = await getDb();
  const rows = (await sql`
    SELECT filename, kind, aspect, parts_area, ink_ratio, max_part_w, max_part_h FROM order_logos WHERE id = ${id}
  `) as Row[];
  const r = rows[0];
  if (!r) return null;
  return {
    filename: r.filename,
    kind: r.kind === "box" ? "box" : "cut",
    aspect: Number(r.aspect),
    partsArea: Number(r.parts_area),
    inkRatio: Number(r.ink_ratio),
    maxPartW: Number(r.max_part_w),
    maxPartH: Number(r.max_part_h),
  };
}

export async function getOrderLogoFile(id: string): Promise<OrderLogoFile | null> {
  await ensureTable();
  const sql = await getDb();
  const rows = (await sql`SELECT filename, content_type, b64 FROM order_logos WHERE id = ${id}`) as Row[];
  const r = rows[0];
  if (!r) return null;
  return { filename: r.filename, contentType: r.content_type, content: Buffer.from(r.b64, "base64") };
}
