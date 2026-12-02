import { getAdminIdentity } from "@/lib/admin-auth";
import { getOrderLogoFile } from "@/lib/order-logos.server";

export const runtime = "nodejs";

// The logo file of a sign ordered from a logo — for the admin only, always as
// a download: an uploaded SVG must never run on this site's origin.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getAdminIdentity())) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const file = /^[0-9a-f-]{36}$/i.test(id) ? await getOrderLogoFile(id).catch(() => null) : null;
  if (!file) return new Response("Not found", { status: 404 });
  const ascii = file.filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  return new Response(new Uint8Array(file.content), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
