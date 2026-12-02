import { NextResponse } from "next/server";
import { priceInstallation } from "@/lib/installation.server";
import type { DeliveryAddress } from "@/lib/orders";

// The mounting price for the address the customer is typing in the cart
// (lib/installation.ts). The same is worked out again when the order is
// placed (app/api/orders), so this one is only ever shown, never charged.

export const runtime = "nodejs";

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const a = body?.address ?? {};
  const address: DeliveryAddress = {
    street: str(a.street, 64),
    houseNumber: str(a.houseNumber, 16),
    city: str(a.city, 64),
    zip: str(a.zip, 16),
    country: (str(a.country, 2) || "sk").toLowerCase(),
  };
  if (!address.city || (!address.zip && !address.street)) {
    return NextResponse.json({ error: "address_incomplete" }, { status: 400 });
  }
  const price = await priceInstallation(address, body?.platform === true);
  if (!price) return NextResponse.json({ error: "address_not_found" }, { status: 422 });
  return NextResponse.json({ price });
}
