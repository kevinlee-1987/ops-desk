import "server-only";

import db, { initializeDatabase } from "@/lib/db";
import { authMode } from "@/lib/auth";
import { listTenants } from "@/lib/control-db";
import { getSites } from "@/lib/dashboard-data";
import { syncSite } from "@/lib/site-sync";
import { runWithTenant } from "@/lib/tenant-context";

const intervalMs = 6 * 60 * 60 * 1000;
type Scheduler = { timer: ReturnType<typeof setInterval>; running: boolean };
const schedulerKey = "__operationsDeskAutoSync__" as const;
type SchedulerGlobal = typeof globalThis & { [schedulerKey]?: Scheduler };

function isDue(siteId: string) {
  initializeDatabase();
  const row = db.prepare("SELECT MAX(finished_at) AS finished_at FROM sync_runs WHERE site_id=?").get(siteId) as { finished_at: string | null };
  return !row.finished_at || Date.now() - new Date(row.finished_at).getTime() >= intervalMs;
}

/** 同步一个数据域里所有该同步的站点。调用方负责已经处在正确的租户上下文里。 */
async function syncCurrentScope() {
  // 不再要求「GA4 和 GSC 都填了」才纳入自动同步 —— 询盘来自 ReachoAI，与 Google 无关，
  // 而 syncSite 现在会先同步询盘、Google 那部分单独降级。按老条件过滤的话，新租户在
  // 完成 Google 授权之前一次自动同步都不会跑，询盘只能靠人工点。
  const sites = getSites().filter((site) => site.enabled && isDue(site.id));
  if (!sites.length) return;
  await Promise.allSettled(sites.map((site) => syncSite(site.id)));
  // 同步完再推告警：此时指标是最新的，判断才准。推送失败不能影响同步本身。
  try {
    const { pushAlerts } = await import("@/lib/notify");
    await pushAlerts();
  } catch { /* 推送是附加能力，静默降级 */ }
}

async function syncConfiguredSites(scheduler: Scheduler) {
  if (scheduler.running) return;
  scheduler.running = true;
  try {
    if (authMode() !== "reacho") {
      await syncCurrentScope();
      return;
    }
    // 多租户:定时器回调在请求之外跑，没有任何租户上下文 —— 必须自己按租户逐个进。
    // 挨个串行而不是并发：每个租户都要打 Google API，并发起来容易一起撞配额，
    // 而这是个 6 小时一次的后台任务，快慢无所谓。
    for (const tenant of listTenants()) {
      try {
        await runWithTenant(tenant.tenantId, () => syncCurrentScope());
      } catch (error) {
        // 一个租户失败不能拖垮其余租户的同步。
        console.error(`[auto-sync] 租户 ${tenant.tenantId}（${tenant.name}）同步失败:`, error);
      }
    }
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
