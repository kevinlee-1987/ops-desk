import { NextResponse } from "next/server";
import { createAiAnalysis } from "@/lib/ai-analysis";
import { withTenant } from "@/lib/with-tenant";

export const runtime = "nodejs";

export const POST = withTenant(postHandler);
async function postHandler(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>;
    const providerId = String(body.providerId ?? "").trim();
    const siteId = String(body.siteId ?? "").trim();
    const days = Number(body.days ?? 28);
    const language = body.language === "en" ? "en" : "zh";
    if (!providerId || !siteId) return NextResponse.json({ error: "Choose both a site and an AI provider." }, { status: 400 });
    const analysis = await createAiAnalysis({ providerId, siteId, days, language });
    return NextResponse.json({ analysis });
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI analysis failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
