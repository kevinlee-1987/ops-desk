import { NextResponse } from "next/server";
import { getRealtime } from "@/lib/realtime";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withTenant(getHandler);
async function getHandler(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await getRealtime(id);
  const status = result.status === "ok" ? 200 : result.status === "not_found" ? 404 : result.status === "needs_configuration" ? 400 : 502;
  return NextResponse.json(result, { status });
}
