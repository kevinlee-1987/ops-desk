/**
 * 控制库 —— 租户注册表 + 各租户的 Reacho token。
 *
 * 为什么独立于 operations-desk.sqlite:阶段 2 要按租户分库,而「哪个租户用哪个库」
 * 这条信息不可能存在租户自己的库里。所以它从一开始就得是一张单独的、全局的表。
 * 分库时这里再加 db_path 一列即可,不用搬家。
 *
 * token 落库前用 lib/secrets 密封。库文件跟业务库同目录(OPS_DESK_DATA_DIR),
 * 备份和权限沿用 deploy/DEPLOY.md 里 /var/lib/ops-desk 那套。
 */
import "server-only";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { open, seal } from "@/lib/secrets";

const TOKEN_PURPOSE = "reacho-token";

// 懒建连接：single 模式根本用不到控制库，模块一加载就 new DatabaseSync 的话，
// 单人部署的数据目录里会凭空多出一个永远是空的 .sqlite，让人以为漏了什么。
let db: DatabaseSync | undefined;

function initialize(): DatabaseSync {
  if (db !== undefined) return db;
  const storageDir = process.env.OPS_DESK_DATA_DIR || path.join(process.cwd(), "data");
  mkdirSync(storageDir, { recursive: true });
  db = new DatabaseSync(path.join(storageDir, "ops-desk-control.sqlite"));
  db.exec(`
 PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS tenants (
   tenant_id INTEGER PRIMARY KEY,
   name TEXT NOT NULL,
   slug TEXT NOT NULL,
   status TEXT NOT NULL,
   first_seen_at TEXT NOT NULL,
   last_seen_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS reacho_tokens (
   tenant_id INTEGER NOT NULL,
   user_id INTEGER NOT NULL,
   token_sealed TEXT NOT NULL,
   scopes TEXT NOT NULL,
   expires_at TEXT NOT NULL,
   updated_at TEXT NOT NULL,
   PRIMARY KEY(tenant_id,user_id));
 CREATE INDEX IF NOT EXISTS idx_reacho_tokens_tenant ON reacho_tokens(tenant_id,expires_at);
 `);
  return db;
}

export type TenantRecord = {
  tenantId: number;
  name: string;
  slug: string;
  status: string;
};

/** 每次登录都写一遍 —— 租户改名/改状态能跟着更新,不用另做同步。 */
export function upsertTenant(tenant: TenantRecord): void {
  const conn = initialize();
  const now = new Date().toISOString();
  conn.prepare(
    `INSERT INTO tenants (tenant_id,name,slug,status,first_seen_at,last_seen_at) VALUES (?,?,?,?,?,?)
     ON CONFLICT(tenant_id) DO UPDATE SET name=excluded.name, slug=excluded.slug,
       status=excluded.status, last_seen_at=excluded.last_seen_at`,
  ).run(tenant.tenantId, tenant.name, tenant.slug, tenant.status, now, now);
}

/**
 * 存某个用户这次授权拿到的 token。
 *
 * 按 (租户,用户) 存而不是每租户一条:Reacho 签发时只撤销「同客户端 + 同用户」的旧 token
 * (见其 oauth.py 结尾),所以同一租户不同用户的 token 是并存的。每租户只留一条的话,
 * B 一登录就把 A 的记录冲掉,而 A 那个 token 其实还有效 —— 白白少一个可用凭证。
 */
export function saveReachoToken(input: {
  tenantId: number;
  userId: number;
  accessToken: string;
  scopes: string[];
  expiresAt: string;
}): void {
  const conn = initialize();
  conn.prepare(
    `INSERT INTO reacho_tokens (tenant_id,user_id,token_sealed,scopes,expires_at,updated_at) VALUES (?,?,?,?,?,?)
     ON CONFLICT(tenant_id,user_id) DO UPDATE SET token_sealed=excluded.token_sealed,
       scopes=excluded.scopes, expires_at=excluded.expires_at, updated_at=excluded.updated_at`,
  ).run(
    input.tenantId,
    input.userId,
    seal(input.accessToken, TOKEN_PURPOSE),
    input.scopes.join(" "),
    input.expiresAt,
    new Date().toISOString(),
  );
}

/**
 * 取该租户当前可用的 token —— 未过期的里面最近更新的那个。
 *
 * 返回 null 有两种含义,调用方必须分开报:该租户从没授权过,或者所有 token 都过期了。
 * 后者是「请重新登录授权」,不是「同步失败」—— Reacho 的 token 60 天到期且没有
 * refresh grant,后台同步会在第 61 天开始一直失败,报错文案必须能让人直接想到这件事。
 */
export function getReachoToken(tenantId: number): string | null {
  const conn = initialize();
  const row = conn
    .prepare(
      `SELECT token_sealed FROM reacho_tokens WHERE tenant_id=? AND expires_at>?
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(tenantId, new Date().toISOString()) as { token_sealed: string } | undefined;
  if (!row) return null;
  return open(row.token_sealed, TOKEN_PURPOSE);
}

/** 该租户有没有过 token(不论是否过期)—— 用来区分「没授权」和「授权过期了」。 */
export function hasEverAuthorized(tenantId: number): boolean {
  const conn = initialize();
  const row = conn.prepare("SELECT 1 AS present FROM reacho_tokens WHERE tenant_id=? LIMIT 1").get(tenantId) as
    | { present: number }
    | undefined;
  return row !== undefined;
}

export function listTenants(): TenantRecord[] {
  const conn = initialize();
  return (
    conn.prepare("SELECT tenant_id,name,slug,status FROM tenants ORDER BY tenant_id").all() as Array<{
      tenant_id: number;
      name: string;
      slug: string;
      status: string;
    }>
  ).map((row) => ({ tenantId: row.tenant_id, name: row.name, slug: row.slug, status: row.status }));
}
