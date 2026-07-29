import { NextResponse } from "next/server";
import { getDashboardSnapshot } from "@/lib/dashboard-data";
import { syncSite } from "@/lib/site-sync";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";

export const POST = withTenant(postHandler);
async function postHandler(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await syncSite(id);
  const status = result.status === "success" ? 200 : result.status === "not_found" ? 404 : result.status === "needs_configuration" ? 400 : 502;
  return NextResponse.json({ ...result, snapshot: getDashboardSnapshot(id) }, { status });
}
