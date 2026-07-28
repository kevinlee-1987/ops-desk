import { NextResponse } from "next/server";
import { syncReacho } from "@/lib/reacho";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await syncReacho(id);
  const status = result.status === "success" ? 200 : result.status === "needs_configuration" ? 400 : 502;
  return NextResponse.json(result, { status });
}
