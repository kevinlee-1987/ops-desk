import { NextResponse } from "next/server";
import { getKeywordSnapshot, rebuildCatalog, updateKeyword } from "@/lib/keywords";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withTenant(getHandler);
async function getHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const days = Number(url.searchParams.get("days") ?? "28");
  // 首次打开时把 GSC 词和询盘词并进关键词库，用户不必手动点一次「重建」。
  if (url.searchParams.get("rebuild") !== "false") rebuildCatalog(id);
  return NextResponse.json({ keywords: getKeywordSnapshot(id, days) });
}

export const PATCH = withTenant(patchHandler);
async function patchHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await request.json() as { keyword?: string; patch?: Record<string, string | null> };
  if (!body.keyword || !body.patch) return NextResponse.json({ error: "keyword and patch are required." }, { status: 400 });
  const updated = updateKeyword(id, body.keyword, body.patch);
  if (!updated) return NextResponse.json({ error: "Keyword not found." }, { status: 404 });
  return NextResponse.json({ status: "updated" });
}
