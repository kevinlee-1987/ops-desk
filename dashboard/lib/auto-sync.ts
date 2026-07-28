import "server-only";

import db, { initializeDatabase } from "@/lib/db";
import { getSites } from "@/lib/dashboard-data";
import { syncSite } from "@/lib/site-sync";

const intervalMs = 6 * 60 * 60 * 1000;
type Scheduler = { timer: ReturnType<typeof setInterval>; running: boolean };
const schedulerKey = "__operationsDeskAutoSync__" as const;
type SchedulerGlobal = typeof globalThis & { [schedulerKey]?: Scheduler };

function isDue(siteId: string) {
  initializeDatabase();
  const row = db.prepare("SELECT MAX(finished_at) AS finished_at FROM sync_runs WHERE site_id=?").get(siteId) as { finished_at: string | null };
  return !row.finished_at || Date.now() - new Date(row.finished_at).getTime() >= intervalMs;
}

async function syncConfiguredSites(scheduler: Scheduler) {
  if (scheduler.running) return;
  scheduler.running = true;
  try {
    const sites = getSites().filter((site) => site.enabled && Boolean(site.ga4PropertyId && site.gscSiteUrl) && isDue(site.id));
    if (!sites.length) return;
    await Promise.allSettled(sites.map((site) => syncSite(site.id)));
    // 同步完再推告警：此时指标是最新的，判断才准。推送失败不能影响同步本身。
    try {
      const { pushAlerts } = await import("@/lib/notify");
      await pushAlerts();
    } catch { /* 推送是附加能力，静默降级 */ }
  } finally {
    scheduler.running = false;
  }
}

export function ensureAutoSync() {
  const scope = globalThis as SchedulerGlobal;
  if (scope[schedulerKey]) return;
  const scheduler: Scheduler = { timer: undefined as unknown as ReturnType<typeof setInterval>, running: false };
  scheduler.timer = setInterval(() => { void syncConfiguredSites(scheduler); }, intervalMs);
  scope[schedulerKey] = scheduler;
  void syncConfiguredSites(scheduler);
}
