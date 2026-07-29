import "server-only";

import db, { initializeDatabase } from "@/lib/db";
import { authMode } from "@/lib/auth";
import { PRODUCT_NAME_ZH } from "@/lib/product";
import { getDashboardSnapshot } from "@/lib/dashboard-data";
import type { Alert } from "@/lib/types";

/**
 * 企业微信机器人告警推送。
 *
 * 面板只在本机/tailnet 运行，所以推送时机跟着自动同步走 —— 面板没开就不会推，
 * 这是本地部署的固有限制，不是缺陷；文档里也这么写。
 *
 * 同一条告警在冷却期内不重复推：告警是每次读取实时算出来的，一条持续存在的
 * 问题会在每轮同步里反复出现，不去重就会变成每 6 小时一次的骚扰。
 */
const COOLDOWN_HOURS = 24;
const CHANNEL = "wecom";

export type NotifyResult = { status: "sent" | "nothing_to_send" | "needs_configuration" | "failed"; message: string; sent: number; skipped: number };

const severityMark: Record<string, string> = { error: "🔴", warning: "🟠", info: "🔵" };

function buildMarkdown(alerts: Alert[]) {
  const lines = ["**" + PRODUCT_NAME_ZH + "告警** · " + new Date().toLocaleString("zh-CN")];
  for (const alert of alerts) {
    lines.push("");
    lines.push((severityMark[alert.severity] ?? "•") + " **" + alert.siteName + "**");
    lines.push("> " + alert.message);
  }
  const text = lines.join("\n");
  // 企微单条消息上限 4096 字节，超了就截断并说明，不能整条发不出去。
  return Buffer.byteLength(text, "utf8") > 3800 ? text.slice(0, 1500) + "\n\n> ……还有更多告警，请打开面板查看。" : text;
}

export async function pushAlerts(options: { force?: boolean } = {}): Promise<NotifyResult> {
  initializeDatabase();
  // WECOM_WEBHOOK_URL 是服务端全局的一个群机器人 —— 多租户下继续用它，等于把每个
  // 租户的站点名、询盘数、告警内容全部推进运维方自己的微信群。这不是配置疏忽，
  // 是数据泄漏。按租户配置通知渠道是另一件事，在那之前一律不推。
  if (authMode() === "reacho") {
    return { status: "needs_configuration", message: "多租户模式下暂未开放告警推送（通知渠道尚未按租户配置）。", sent: 0, skipped: 0 };
  }
  const url = process.env.WECOM_WEBHOOK_URL;
  if (!url) return { status: "needs_configuration", message: "Set WECOM_WEBHOOK_URL in .env to enable alert push.", sent: 0, skipped: 0 };

  const snapshot = getDashboardSnapshot();
  // info 级只是状态说明（例如「尚未连接」），不值得打扰人；只推 warning 与 error。
  const candidates = snapshot.alerts.filter((alert) => alert.severity !== "info");
  if (!candidates.length) return { status: "nothing_to_send", message: "No warning or error alerts right now.", sent: 0, skipped: 0 };

  const cutoff = new Date(Date.now() - COOLDOWN_HOURS * 3600 * 1000).toISOString();
  const seen = new Map((db.prepare("SELECT key,last_sent_at AS lastSentAt FROM alert_notifications WHERE channel=?").all(CHANNEL) as Array<{ key: string; lastSentAt: string }>).map((row) => [String(row.key), String(row.lastSentAt)]));
  const keyOf = (alert: Alert) => alert.siteName + "|" + alert.id;
  const fresh = options.force ? candidates : candidates.filter((alert) => (seen.get(keyOf(alert)) ?? "") < cutoff);
  const skipped = candidates.length - fresh.length;
  if (!fresh.length) return { status: "nothing_to_send", message: "All " + candidates.length + " active alerts were already pushed within the last " + COOLDOWN_HOURS + "h.", sent: 0, skipped };

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ msgtype: "markdown", markdown: { content: buildMarkdown(fresh) } }),
      signal: AbortSignal.timeout(10000),
    });
    const body = await response.json().catch(() => ({})) as { errcode?: number; errmsg?: string };
    // 企微即使 HTTP 200 也可能在 body 里报错，必须看 errcode。
    if (!response.ok || (body.errcode !== undefined && body.errcode !== 0)) {
      return { status: "failed", message: "WeCom rejected the message: " + (body.errmsg ?? response.status), sent: 0, skipped };
    }
  } catch (error) {
    return { status: "failed", message: error instanceof Error ? error.message.slice(0, 200) : "Push request failed.", sent: 0, skipped };
  }

  const now = new Date().toISOString();
  const record = db.prepare("INSERT INTO alert_notifications (key,channel,last_sent_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET last_sent_at=excluded.last_sent_at,channel=excluded.channel");
  for (const alert of fresh) record.run(keyOf(alert), CHANNEL, now);
  return { status: "sent", message: "Pushed " + fresh.length + " alert(s) to WeCom" + (skipped ? ", " + skipped + " suppressed by the " + COOLDOWN_HOURS + "h cooldown" : "") + ".", sent: fresh.length, skipped };
}
