/**
 * Cloudflare D1 询盘同步。
 *
 * 这条路比从 CRM 拉更有价值：站点表单把 referrer、landing_page、source_host 一起
 * 存进了 D1，面板据此能算出真实渠道 —— 而 Reacho 的 prospect 接口一个归因字段都没有，
 * 从那边同步来的询盘只能记「未知」。
 *
 * 2026-08-05 重写：原来靠 `npx wrangler` 子进程取数，VPS 上既没装 wrangler 也没有
 * Cloudflare 登录态，每轮自动同步都会失败一次，只能长期关着。现在走 D1 的 HTTP API，
 * 形态和其余连接器一致（一个 token + 一次 fetch），服务器上能跑了。
 *
 * 用 `SELECT *` 而不是列清单：两个站点的 leads 表是分别演进的（elandbag 的带 utm_*，
 * elandmake 的暂时没有），写死列名会让任何一边加列/缺列时整轮同步报错。这里宁可
 * 多取几列，缺的字段按 undefined 处理。
 */

import 'server-only';

import { toGa4Country } from '@/lib/countries';
import { beginImport, finishImport, upsertLead } from '@/lib/leads';

/** 只同步这个窗口内的询盘 —— 与站点侧的留存策略一致，更早的行在 D1 里已被删掉。 */
const RETENTION_DAYS = 180;

const SQL =
  `SELECT * FROM leads WHERE created_at >= datetime('now','-${RETENTION_DAYS} days') ORDER BY id`;

type D1Row = Record<string, unknown> & { id?: number };

export type D1LeadResult = {
  status: 'success' | 'needs_configuration' | 'failed';
  message: string;
  matched?: number;
};

/**
 * `域名=数据库ID` 的清单，例如：
 *   D1_LEADS_DATABASES=elandmake.com=3b6ff423-...,elandbag.com=9c1d...
 * 用一个变量装两个站点，加站点时不用改代码。数据库 ID 在 Cloudflare 控制台
 * Workers & Pages → D1 里，或 `npx wrangler d1 list` 能看到。
 */
function databaseFor(domain: string): string | null {
  const raw = process.env.D1_LEADS_DATABASES;
  if (!raw) return null;
  for (const entry of raw.split(',')) {
    const index = entry.indexOf('=');
    if (index < 0) continue;
    const host = entry.slice(0, index).trim().toLowerCase().replace(/^www\./, '');
    const id = entry.slice(index + 1).trim();
    if (host === domain && id) return id;
  }
  return null;
}

const str = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length ? text : null;
};

/** D1 存的是 `YYYY-MM-DD HH:MM:SS` 的 UTC 字面量，补上 T/Z 才不会被当成本地时间。 */
function utc(value: unknown): string | null {
  const text = str(value);
  if (!text) return null;
  return /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(text) ? text.replace(' ', 'T') + 'Z' : text;
}

async function query(accountId: string, databaseId: string, token: string): Promise<D1Row[]> {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: SQL }),
      signal: AbortSignal.timeout(30000),
    },
  );
  const body = (await response.json().catch(() => null)) as {
    success?: boolean;
    errors?: Array<{ message?: string }>;
    result?: Array<{ results?: D1Row[] }>;
  } | null;
  if (!response.ok || !body?.success) {
    // Cloudflare 把真正的原因放在 errors[].message（token 权限不足、库不存在…），
    // HTTP 状态码本身分辨不出来，所以带上它。
    const reason = body?.errors?.map((e) => e.message).filter(Boolean).join('; ');
    throw new Error(`D1 API ${response.status}${reason ? ': ' + reason : ''}`);
  }
  return (body.result ?? []).flatMap((item) => item.results ?? []);
}

export async function syncD1Leads(siteId: string, domain: string): Promise<D1LeadResult> {
  const host = domain.trim().toLowerCase().replace(/^www\./, '');
  const databaseId = databaseFor(host);
  // 没给这个站点配 D1 是常态（大多数站点没有自建表单库），静默跳过，不算故障。
  if (!databaseId) return { status: 'success', matched: 0, message: 'D1: not configured for this site.' };

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !token) {
    return {
      status: 'needs_configuration',
      message: 'D1: set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to pull website inquiries.',
    };
  }

  const importId = beginImport(siteId, 'd1', `${host} website inquiries`);
  try {
    const rows = await query(accountId, databaseId, token);
    let created = 0;
    let updated = 0;
    for (const row of rows) {
      const sourceHost = str(row.source_host);
      const result = upsertLead(siteId, 'd1', {
        externalId: `d1:${databaseId}:${row.id}`,
        createdAt: utc(row.created_at),
        name: str(row.name),
        email: str(row.email),
        company: str(row.company),
        phone: str(row.phone),
        country: toGa4Country(str(row.country) || str(row.ip_country)),
        message: str(row.message),
        // 落地页优先：它的查询串里带着 utm_*，是 referrer 被剥掉时唯一的归因来源。
        landingPage: str(row.landing_page) || str(row.page_url),
        referrer: str(row.referrer),
        // 站点表单存了 utm 就用真的；没存时退回 source_host —— 它的 '(direct)' 表示
        // 「确实没有 referrer」，是个真答案，但归因时会让位给落地页上的 utm。
        utmSource: str(row.utm_source) || (sourceHost === '(direct)' ? '(direct)' : null),
        utmMedium: str(row.utm_medium),
        utmCampaign: str(row.utm_campaign),
        utmTerm: str(row.utm_term),
        utmContent: str(row.utm_content),
        productLine: str(row.product),
        // 刻意不报阶段：网站表单不知道成交进度。写死 'inquiry' 会把 CRM 里已经
        // 推进的线索打回第一层（见 upsertLead 里 declaredStage 的注释）。
        // 新线索由 upsertLead 落到默认的 inquiry，效果一样。
        raw: row,
      });
      if (result.status === 'created') created += 1;
      else updated += 1;
    }
    finishImport(importId, 'success', { total: rows.length, created, updated, failed: 0 }, []);
    return {
      status: 'success',
      matched: rows.length,
      message: `D1: ${rows.length} inquiries from ${host} (${created} new, ${updated} updated).`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : 'D1 pull failed.';
    finishImport(importId, 'failed', { total: 0, created: 0, updated: 0, failed: 1 }, [{ row: 0, message }]);
    return { status: 'failed', message: 'D1 failed: ' + message };
  }
}
