import "server-only";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { authMode } from "@/lib/auth";
// 纯函数模块，没有反向依赖 —— 归因规则改了之后要靠它重算存量行。
import { attributeChannel } from "@/lib/attribution";
import { normalizePagePath } from "@/lib/page-path";
import { AI_KEY_PURPOSE, SEALED_PREFIX, seal, sealingAvailable } from "@/lib/secrets";
import { currentTenantId } from "@/lib/tenant-context";
const storageDir=process.env.OPS_DESK_DATA_DIR||path.join(process.cwd(),"data");
mkdirSync(storageDir,{recursive:true});

/**
 * 每个租户一个库文件。
 *
 * 选分库而不是「单库 + tenant_id 列」:SQLite 没有 Postgres 那种 RLS,单库方案下
 * 所有隔离都靠应用层每条 SQL 手写租户过滤,漏一条就是跨租户泄漏,而且不报错。
 * 分库把这件事交给文件系统 —— 下面那 23 张表因此一列都不用加。
 *
 * 文件名由 tenant_id 直接推出,不落库。存一份「租户→路径」的映射意味着多一个可能
 * 与现实不一致的真相来源,而对不上的后果是打开别人的库。
 */
const connections=new Map<string,DatabaseSync>();
const migrated=new Set<string>();

function databaseName(): string {
  // single 模式沿用原来的文件名 —— 现有部署零迁移，行为完全不变。
  if (authMode() !== "reacho") return "operations-desk";
  const tenantId = currentTenantId();
  if (tenantId === null) {
    // 绝不退回默认库。多租户下「拿不到租户」若静默走默认库，就是把 A 的数据写进
    // 公共库、或把公共库的数据当成 A 的读出来 —— 分库方案唯一真正的失败模式。
    // 走到这里一定是某个路由忘了 withTenant / 某段后台任务没有 runWithTenant。
    throw new Error(
      "多租户模式下缺少租户上下文：请求未经 withTenant 包裹，或后台任务未用 runWithTenant。拒绝回退到默认库。",
    );
  }
  return `tenant-${tenantId}`;
}

function connection(): DatabaseSync {
  const name = databaseName();
  let conn = connections.get(name);
  if (conn === undefined) {
    conn = new DatabaseSync(path.join(storageDir, `${name}.sqlite`));
    connections.set(name, conn);
  }
  return conn;
}

/** 给已存在的表补列。SQLite 没有 ADD COLUMN IF NOT EXISTS，只能先查再加。 */
function addColumn(conn: DatabaseSync, table: string, column: string, definition: string) {
  const columns = conn.prepare("PRAGMA table_info(" + table + ")").all() as Array<{ name: string }>;
  if (columns.some((row) => String(row.name) === column)) return;
  conn.exec("ALTER TABLE " + table + " ADD COLUMN " + column + " " + definition);
}

/** 建表 + 补列。按库记账：每接一个新租户，它那个空库都要完整跑一遍。 */
export function initializeDatabase() { const name=databaseName(); ensureSchema(name); }

function ensureSchema(name: string) { if(migrated.has(name)) return; const conn=connections.get(name) ?? connection(); conn.exec(`
 PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS sites (id TEXT PRIMARY KEY,name TEXT NOT NULL,domain TEXT NOT NULL UNIQUE,ga4_property_id TEXT,gsc_site_url TEXT,currency TEXT NOT NULL DEFAULT 'USD',timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',target_country TEXT NOT NULL DEFAULT '',language TEXT NOT NULL DEFAULT 'en',enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sync_runs (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,source TEXT NOT NULL,status TEXT NOT NULL,started_at TEXT NOT NULL,finished_at TEXT,records_synced INTEGER NOT NULL DEFAULT 0,error_message TEXT,FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE TABLE IF NOT EXISTS ga_daily_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,page_views INTEGER NOT NULL,engagement_rate REAL NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date));
 CREATE TABLE IF NOT EXISTS ga_page_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,page_path TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,page_views INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,page_path));
 CREATE TABLE IF NOT EXISTS ga_channel_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,channel TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,channel));
 CREATE TABLE IF NOT EXISTS ga_event_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,event_name TEXT NOT NULL,event_count INTEGER NOT NULL,users INTEGER NOT NULL,PRIMARY KEY(site_id,date,event_name));
 CREATE TABLE IF NOT EXISTS ga_country_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,country TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,country));
 CREATE TABLE IF NOT EXISTS ga_device_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,device TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,device));
 CREATE TABLE IF NOT EXISTS ga_outbound_clicks (site_id TEXT NOT NULL,date TEXT NOT NULL,link_domain TEXT NOT NULL,channel TEXT NOT NULL,events INTEGER NOT NULL,users INTEGER NOT NULL,PRIMARY KEY(site_id,date,link_domain,channel));
 CREATE TABLE IF NOT EXISTS ga_source_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,source TEXT NOT NULL,medium TEXT NOT NULL,users INTEGER NOT NULL,sessions INTEGER NOT NULL,conversions INTEGER NOT NULL,PRIMARY KEY(site_id,date,source,medium));
 CREATE TABLE IF NOT EXISTS ai_providers (id TEXT PRIMARY KEY,name TEXT NOT NULL,protocol TEXT NOT NULL,endpoint TEXT NOT NULL,api_key TEXT NOT NULL,model TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS gsc_daily_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,date));
 CREATE TABLE IF NOT EXISTS gsc_query_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,query TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,date,query));
 CREATE TABLE IF NOT EXISTS gsc_page_metrics (site_id TEXT NOT NULL,date TEXT NOT NULL,page_url TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,date,page_url));
 CREATE TABLE IF NOT EXISTS gsc_query_window_metrics (site_id TEXT NOT NULL,snapshot_date TEXT NOT NULL,window_days INTEGER NOT NULL,query TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,snapshot_date,window_days,query));
 CREATE TABLE IF NOT EXISTS gsc_page_window_metrics (site_id TEXT NOT NULL,snapshot_date TEXT NOT NULL,window_days INTEGER NOT NULL,page_url TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,snapshot_date,window_days,page_url));
 CREATE TABLE IF NOT EXISTS gsc_query_page_metrics (site_id TEXT NOT NULL,snapshot_date TEXT NOT NULL,window_days INTEGER NOT NULL,query TEXT NOT NULL,page_url TEXT NOT NULL,clicks INTEGER NOT NULL,impressions INTEGER NOT NULL,ctr REAL NOT NULL,average_position REAL NOT NULL,PRIMARY KEY(site_id,snapshot_date,window_days,query,page_url));
 CREATE TABLE IF NOT EXISTS url_inspections (site_id TEXT NOT NULL,url TEXT NOT NULL,verdict TEXT NOT NULL,coverage_state TEXT NOT NULL,robots_txt_state TEXT NOT NULL,indexing_state TEXT NOT NULL,last_crawl_time TEXT,google_canonical TEXT,checked_at TEXT NOT NULL,PRIMARY KEY(site_id,url));
 CREATE TABLE IF NOT EXISTS sitemap_status (site_id TEXT NOT NULL,path TEXT NOT NULL,submitted INTEGER NOT NULL,last_downloaded TEXT,checked_at TEXT NOT NULL,PRIMARY KEY(site_id,path));
 CREATE TABLE IF NOT EXISTS keyword_catalog (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,keyword TEXT NOT NULL,sources TEXT NOT NULL,intent TEXT,target_country TEXT,target_page TEXT,product_line TEXT,content_status TEXT,manual_status INTEGER NOT NULL DEFAULT 0,notes TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(site_id,keyword),FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE INDEX IF NOT EXISTS idx_keyword_catalog_site ON keyword_catalog(site_id);
 CREATE TABLE IF NOT EXISTS keyword_trend_metrics (site_id TEXT NOT NULL,keyword TEXT NOT NULL,source TEXT NOT NULL,country TEXT NOT NULL,period TEXT NOT NULL,monthly_searches INTEGER,competition TEXT,cpc_low REAL,cpc_high REAL,interest REAL,data_state TEXT NOT NULL,captured_at TEXT NOT NULL,PRIMARY KEY(site_id,keyword,source,country,period));
 CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,external_id TEXT NOT NULL,source_system TEXT NOT NULL,created_at TEXT NOT NULL,name TEXT,email TEXT,company TEXT,phone TEXT,country TEXT,message TEXT,landing_page TEXT,referrer TEXT,utm_source TEXT,utm_medium TEXT,utm_campaign TEXT,utm_term TEXT,utm_content TEXT,channel TEXT NOT NULL,keyword TEXT,product_line TEXT,owner TEXT,stage TEXT NOT NULL,qualified INTEGER NOT NULL DEFAULT 0,estimated_amount REAL,currency TEXT NOT NULL DEFAULT 'USD',first_response_at TEXT,reacho_prospect_id INTEGER,raw_json TEXT,imported_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(site_id,external_id),FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE INDEX IF NOT EXISTS idx_leads_site_created ON leads(site_id,created_at);
 CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email);
 CREATE TABLE IF NOT EXISTS lead_aliases (site_id TEXT NOT NULL,external_id TEXT NOT NULL,lead_id TEXT NOT NULL,source_system TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(site_id,external_id),FOREIGN KEY(lead_id) REFERENCES leads(id));
 CREATE INDEX IF NOT EXISTS idx_lead_aliases_lead ON lead_aliases(lead_id);
 CREATE TABLE IF NOT EXISTS lead_stage_events (id TEXT PRIMARY KEY,lead_id TEXT NOT NULL,from_stage TEXT,to_stage TEXT NOT NULL,occurred_at TEXT NOT NULL,source TEXT NOT NULL,note TEXT,FOREIGN KEY(lead_id) REFERENCES leads(id));
 CREATE INDEX IF NOT EXISTS idx_stage_events_lead ON lead_stage_events(lead_id,occurred_at);
 CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,lead_id TEXT,external_id TEXT NOT NULL,order_no TEXT,customer_name TEXT,customer_email TEXT,amount REAL NOT NULL DEFAULT 0,currency TEXT NOT NULL DEFAULT 'USD',status TEXT NOT NULL,ordered_at TEXT NOT NULL,source_system TEXT NOT NULL,raw_json TEXT,imported_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(site_id,external_id),FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE INDEX IF NOT EXISTS idx_orders_site_date ON orders(site_id,ordered_at);
 CREATE TABLE IF NOT EXISTS data_import_runs (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,label TEXT,started_at TEXT NOT NULL,finished_at TEXT,total_rows INTEGER NOT NULL DEFAULT 0,created_rows INTEGER NOT NULL DEFAULT 0,updated_rows INTEGER NOT NULL DEFAULT 0,failed_rows INTEGER NOT NULL DEFAULT 0,error_report TEXT,FOREIGN KEY(site_id) REFERENCES sites(id));
 CREATE TABLE IF NOT EXISTS alert_notifications (key TEXT PRIMARY KEY,channel TEXT NOT NULL,last_sent_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS alerts (id TEXT PRIMARY KEY,site_id TEXT NOT NULL,severity TEXT NOT NULL,message TEXT NOT NULL,created_at TEXT NOT NULL,resolved_at TEXT,FOREIGN KEY(site_id) REFERENCES sites(id));
 `);
 // 首次响应目标时长（小时）。超过它的询盘会进告警和周报待办。
 addColumn(conn, "sites", "response_sla_hours", "INTEGER NOT NULL DEFAULT 24");
 // 大洲跟着国家一起存，让目标市场能按「欧洲」这种区域设置。
 // GA4 Data API 只有 continent，没有 subContinent —— 次区域靠国家清单展开。
 addColumn(conn, "ga_country_metrics", "continent", "TEXT");
 // 当天疑似自动化的会话数（desktop + Linux 的会话，无头爬虫的代理指标）。
 // 存下来而不是只在同步时判断，是因为判定规则要跟历史一起演进：规则改了之后
 // 重新算一遍存量日期，不用为此重拉 90 天 GA。判定本身见 lib/traffic-quality。
 addColumn(conn, "ga_daily_metrics", "automated_sessions", "INTEGER NOT NULL DEFAULT 0");
 // 「回过了」和「什么时候回的」是两件事：从 CRM 同步来的线索能确定前者、拿不到后者。
 // 只有 first_response_at 的话，要么误报超时未响应，要么被迫编一个时间。
 addColumn(conn, "leads", "responded", "INTEGER NOT NULL DEFAULT 0");
 sealExistingAiKeys(conn);
 recomputeLeadChannels(conn);
 normalizeExistingPagePaths(conn);
 migrated.add(name); }

/**
 * 按当前规则重写存量落地页路径。每个库跑一次（跟着 ensureSchema）。
 *
 * 同步只重拉最近 90 天，比这更早的行不会再被覆盖 —— 不补一次的话，90 天视图里
 * 一半路径已归一化、另一半还带着 `?batch3-local=5`，同一个页面被劈成两行，
 * 而且永远不会自愈。
 *
 * 合并用加法而不是覆盖：十几个变体归一化之后落到同一个 (site_id,date,page_path)
 * 上，覆盖的话只剩最后一个变体的数字。
 */
function normalizeExistingPagePaths(conn: DatabaseSync) {
  const rows = conn
    .prepare("SELECT site_id,date,page_path,users,sessions,page_views,conversions FROM ga_page_metrics WHERE page_path LIKE '%?%'")
    .all() as Array<{ site_id: string; date: string; page_path: string; users: number; sessions: number; page_views: number; conversions: number }>;
  const stale = rows.filter((row) => normalizePagePath(row.page_path) !== row.page_path);
  if (!stale.length) return;
  const remove = conn.prepare("DELETE FROM ga_page_metrics WHERE site_id=? AND date=? AND page_path=?");
  const merge = conn.prepare("INSERT INTO ga_page_metrics (site_id,date,page_path,users,sessions,page_views,conversions) VALUES (?,?,?,?,?,?,?) ON CONFLICT(site_id,date,page_path) DO UPDATE SET users=users+excluded.users,sessions=sessions+excluded.sessions,page_views=page_views+excluded.page_views,conversions=conversions+excluded.conversions");
  conn.exec("BEGIN IMMEDIATE");
  try {
    // 先全部删掉再合并写入：删和写交错的话，某个变体归一化后的目标路径可能正好是
    // 另一个还没处理的变体，那一行会被后面的 DELETE 连着刚合并进去的数字一起删掉。
    for (const row of stale) remove.run(row.site_id, row.date, row.page_path);
    for (const row of stale) merge.run(row.site_id, row.date, normalizePagePath(row.page_path), row.users, row.sessions, row.page_views, row.conversions);
    conn.exec("COMMIT");
  } catch (error) {
    conn.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 按当前归因规则重算存量询盘的渠道。每个库跑一次（跟着 ensureSchema）。
 *
 * channel 是写入时算好存下来的，所以规则改了之后，老数据会一直挂着按旧规则算出的
 * 值 —— 而询盘总共就几十条，等它们被重新同步一遍是等不到的（Reacho 那批不会变，
 * D1 连接器还关着）。2026-08-05 加落地页归因时就有一条 ChatGPT 来的询盘卡在
 * 「直接流量」上。
 *
 * 只更新算出来跟存量不一样的行，所以重复执行是空操作。全表扫描在这里可以接受：
 * 单站点询盘量是几十到几百的量级；真到了十万级要改成按 updated_at 增量。
 */
function recomputeLeadChannels(conn: DatabaseSync) {
  const rows = conn
    .prepare("SELECT id,channel,utm_source,utm_medium,referrer,landing_page FROM leads")
    .all() as Array<{ id: string; channel: string; utm_source: string | null; utm_medium: string | null; referrer: string | null; landing_page: string | null }>;
  if (!rows.length) return;
  const update = conn.prepare("UPDATE leads SET channel=? WHERE id=?");
  for (const row of rows) {
    const channel = attributeChannel({
      utmSource: row.utm_source, utmMedium: row.utm_medium, referrer: row.referrer, landingPage: row.landing_page,
    });
    if (channel !== row.channel) update.run(channel, row.id);
  }
}

/**
 * 把迁移前明文写下的模型 API key 就地密封。每个库跑一次(跟着 ensureSchema)。
 *
 * 读取侧两种形态都认(见 lib/ai-analysis 的 openApiKey),所以这一步只是让**已经**
 * 落库的那些不再以明文留在文件里 —— 多租户下它们是别人的凭证。
 * 没配密钥就跳过:single 模式不要求配,那时明文本来就是既定行为。
 */
function sealExistingAiKeys(conn: DatabaseSync) {
  if (!sealingAvailable()) return;
  const rows = conn
    .prepare("SELECT id,api_key FROM ai_providers WHERE api_key<>'' AND api_key NOT LIKE ?")
    .all(`${SEALED_PREFIX}%`) as Array<{ id: string; api_key: string }>;
  if (!rows.length) return;
  const update = conn.prepare("UPDATE ai_providers SET api_key=? WHERE id=?");
  for (const row of rows) update.run(seal(row.api_key, AI_KEY_PURPOSE), row.id);
}

/**
 * 业务代码里的 `db` —— 每次属性访问才解析到当前租户的连接。
 *
 * 用 Proxy 而不是导出一个 getConnection() 函数，是为了让那 16 个文件、135 处
 * `db.prepare(...)` 原样不动:改签名的方案里，漏改一处就是跨租户泄漏且不报错;
 * 这里漏包 withTenant 只会在 databaseName() 抛错，响一声，不会串数据。
 *
 * 取连接时顺带保证建表。原来这件事靠各个函数自己记得调 initializeDatabase() ——
 * 单人版永远有人先调过所以看不出问题，但多租户下每个租户的库都是全新的:
 * `addSite` 就漏了，导致新租户的第一次建站撞「表不存在」，还被路由的裸 catch
 * 报成「域名已存在」。放在这里之后，这类漏调不可能再发生。
 * migrated 是个 Set，第一次之后只剩一次哈希查找。
 */
const db = new Proxy({} as DatabaseSync, {
  get(_target, property) {
    const name = databaseName();
    const conn = connection();
    ensureSchema(name);
    const value = Reflect.get(conn as object, property) as unknown;
    return typeof value === "function" ? value.bind(conn) : value;
  },
});

export default db;
