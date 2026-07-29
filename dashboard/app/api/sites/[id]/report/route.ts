import { NextResponse } from "next/server";
import { getWeeklyReport } from "@/lib/weekly-report";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withTenant(getHandler);
async function getHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const requested = Number(new URL(request.url).searchParams.get("weeks") ?? "1");
  const weeks = [1, 2, 4].includes(requested) ? requested : 1;
  const report = getWeeklyReport(id, weeks);
  if (!report) return NextResponse.json({ error: "Site not found." }, { status: 404 });
  return NextResponse.json({ report });
}
