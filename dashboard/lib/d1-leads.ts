/**
 * Cloudflare D1 询盘同步 —— 当前未启用，保留备用。
 *
 * 方向是对的，而且比 CRM 那条更好：elandmake.com 的表单把 referrer、landing_page、
 * source_host 一起存进了 D1，面板的归因逻辑能直接从 referrer 推出渠道 —— 这正是
 * 从 CRM 拿不到的那部分。
 *
 * 没有启用的原因（2026-07-28 实测）：
 *   - D1 里只有 1 条记录，且 referrer 为空，归因字段还没真正采到；
 *   - 它靠 `npx wrangler` 子进程取数，VPS 上没装 wrangler 也没有 Cloudflare 登录态，
 *     每轮自动同步都会失败一次，在导入记录里堆无用的 failed；
 *   - 它是唯一一个调外部 CLI 的连接器，其余都是 HTTP 或本地查询，多一类故障模式。
 *
 * 重新启用之前应当改成走 Cloudflare D1 的 HTTP API（配一个 API Token），
 * 这样服务器上也能跑，形态和其他连接器一致。
 */

import 'server-only';

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { toGa4Country } from '@/lib/countries';
import { beginImport, finishImport, upsertLead } from '@/lib/leads';

const run = promisify(execFile);
const SQL = `SELECT id,created_at,name,company,email,country,product,quantity,message,
page_url,ip_country,referrer,source_host,landing_page,email_sent
FROM leads WHERE created_at >= datetime('now','-180 days') ORDER BY id`;

type D1Row = {
  id: number;
  created_at: string;
  name: string | null;
  company: string | null;
  email: string | null;
  country: string | null;
  product: string | null;
  quantity: string | null;
  message: string | null;
  page_url: string | null;
  ip_country: string | null;
  referrer: string | null;
  source_host: string | null;
  landing_page: string | null;
  email_sent: number;
};

export type D1LeadResult = {
  status: 'success' | 'needs_configuration' | 'failed';
  message: string;
  matched?: number;
};

function utc(value: string) {
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) {
    return value.replace(' ', 'T') + 'Z';
  }
  return value;
}

async function query(database: string): Promise<D1Row[]> {
  if (!/^[A-Za-z0-9_-]+$/.test(database)) throw new Error('Invalid D1 database name.');
  const executable = process.env.WRANGLER_COMMAND ||
    (process.platform === 'win32' ? 'npx.cmd' : 'npx');
  const quote = String.fromCharCode(34);
  const command = process.platform === 'win32'
    ? quote + SQL.replace(/\r?\n/g, ' ') + quote
    : SQL;
  const args = executable.toLowerCase().includes('npx')
    ? ['wrangler', 'd1', 'execute', database, '--remote', '--command', command, '--json']
    : ['d1', 'execute', database, '--remote', '--command', command, '--json'];
  const { stdout } = await run(executable, args, {
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    shell: process.platform === 'win32',
  });
  const start = stdout.indexOf('[');
  const end = stdout.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('Wrangler returned no JSON result.');
  const payload = JSON.parse(stdout.slice(start, end + 1)) as Array<{
    success?: boolean;
    results?: D1Row[];
  }>;
  if (!payload.every((item) => item.success !== false)) throw new Error('D1 query failed.');
  return payload.flatMap((item) => item.results || []);
}

export async function syncD1Leads(
  siteId: string,
  domain: string,
): Promise<D1LeadResult> {
  if (domain.toLowerCase() !== 'elandmake.com') {
    return { status: 'success', matched: 0, message: 'D1: not configured for this site.' };
  }
  const database = process.env.ELANDMAKE_D1_DATABASE_NAME || 'elandmake-leads';
  const importId = beginImport(siteId, 'd1', 'elandmake.com website inquiries');
  try {
    const rows = await query(database);
    let created = 0;
    let updated = 0;
    for (const row of rows) {
      const result = upsertLead(siteId, 'd1', {
        externalId: 'd1:' + database + ':' + row.id,
        createdAt: utc(row.created_at),
        name: row.name,
        email: row.email,
        company: row.company,
        country: toGa4Country(row.country || row.ip_country),
        message: row.message,
        landingPage: row.landing_page || row.page_url,
        referrer: row.referrer,
        utmSource: row.source_host === '(direct)' ? '(direct)' : null,
        productLine: row.product,
        stage: 'inquiry',
        raw: row,
      });
      if (result.status === 'created') created += 1;
      else updated += 1;
    }
    finishImport(
      importId,
      'success',
      { total: rows.length, created, updated, failed: 0 },
      [],
    );
    return {
      status: 'success',
      matched: rows.length,
      message: `D1: ${rows.length} inquiries (${created} new, ${updated} updated).`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : 'D1 pull failed.';
    finishImport(
      importId,
      'failed',
      { total: 0, created: 0, updated: 0, failed: 1 },
      [{ row: 0, message }],
    );
    return { status: 'failed', message: 'D1 failed: ' + message };
  }
}
