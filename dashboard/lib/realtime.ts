import "server-only";

import { google } from "googleapis";
import db, { initializeDatabase } from "@/lib/db";
import type { RealtimeSnapshot } from "@/lib/types";

// 实时数据不落库：GA4 实时报表只覆盖最近 30 分钟，存下来没有回溯价值，
// 而且 PRD 明确要求「打开详情页时请求」。
export type RealtimeResult =
  | { status: "ok"; realtime: RealtimeSnapshot }
  | { status: "needs_configuration" | "not_found" | "failed"; message: string };

export async function getRealtime(siteId: string): Promise<RealtimeResult> {
  initializeDatabase();
  const site = db.prepare("SELECT ga4_property_id FROM sites WHERE id=?").get(siteId) as { ga4_property_id: string | null } | undefined;
  if (!site) return { status: "not_found", message: "Site not found." };
  if (!site.ga4_property_id || !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return { status: "needs_configuration", message: "Add a GA4 property ID and local Google credentials first." };
  }

  try {
    const auth = new google.auth.GoogleAuth({ scopes: ["https://www.googleapis.com/auth/analytics.readonly"] });
    const ga = google.analyticsdata({ version: "v1beta", auth });
    const property = "properties/" + site.ga4_property_id;
    const [total, pages, countries] = await Promise.all([
      ga.properties.runRealtimeReport({ property, requestBody: { metrics: [{ name: "activeUsers" }] } }),
      ga.properties.runRealtimeReport({ property, requestBody: { dimensions: [{ name: "unifiedScreenName" }], metrics: [{ name: "activeUsers" }], limit: "10" } }),
      ga.properties.runRealtimeReport({ property, requestBody: { dimensions: [{ name: "country" }], metrics: [{ name: "activeUsers" }], limit: "10" } }),
    ]);
    const number = (value: string | null | undefined) => Number(value ?? 0);
    return {
      status: "ok",
      realtime: {
        activeUsers: number(total.data.rows?.[0]?.metricValues?.[0]?.value),
        pages: (pages.data.rows ?? []).map((row) => ({ path: row.dimensionValues?.[0]?.value ?? "(not set)", activeUsers: number(row.metricValues?.[0]?.value) })).sort((a, b) => b.activeUsers - a.activeUsers),
        countries: (countries.data.rows ?? []).map((row) => ({ label: row.dimensionValues?.[0]?.value ?? "(not set)", activeUsers: number(row.metricValues?.[0]?.value) })).sort((a, b) => b.activeUsers - a.activeUsers),
        fetchedAt: new Date().toISOString(),
      },
    };
  } catch (error) {
    return { status: "failed", message: error instanceof Error ? error.message.slice(0, 300) : "GA4 realtime request failed." };
  }
}
