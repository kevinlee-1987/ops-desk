import { NextResponse } from "next/server";
import { ensureAutoSync } from "@/lib/auto-sync";
import { addSite, getDashboardSnapshot, getSites, normalizeRangeDays } from "@/lib/dashboard-data";

export const runtime = "nodejs";

export async function GET(request: Request) {
  ensureAutoSync();
  const params = new URL(request.url).searchParams;
  const siteId = params.get("siteId") ?? undefined;
  const days = normalizeRangeDays(Number(params.get("days") ?? 28));
  return NextResponse.json({ sites: getSites(), snapshot: getDashboardSnapshot(siteId, days) });
}

export async function POST(request: Request) {
  const body = await request.json() as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  const domain = String(body.domain ?? "").trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  const ga4PropertyId = String(body.ga4PropertyId ?? "").trim() || null;
  const gscSiteUrl = String(body.gscSiteUrl ?? "").trim() || null;
  if (!name || !domain) return NextResponse.json({ error: "Site name and domain are required." }, { status: 400 });
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return NextResponse.json({ error: "Enter a valid domain, for example example.com." }, { status: 400 });
  try {
    const site = addSite({ name, domain, ga4PropertyId, gscSiteUrl, currency: "USD", timezone: "Asia/Shanghai", targetCountry: "", language: "en", enabled: true, responseSlaHours: 24 });
    return NextResponse.json({ site }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "This domain already exists." }, { status: 409 });
  }
}
