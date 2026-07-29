import { NextResponse } from "next/server";
import { getFunnelSnapshot } from "@/lib/funnel-data";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withTenant(getHandler);
async function getHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const requested = Number(new URL(request.url).searchParams.get("days") ?? "28");
  const days = [7, 28, 90].includes(requested) ? requested : 28;
  return NextResponse.json({ funnel: getFunnelSnapshot(id, days) });
}
