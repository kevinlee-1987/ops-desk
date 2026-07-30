/**
 * 对称密封 —— 会话 cookie 和落库的 Reacho token 共用这一套。
 *
 * AES-256-GCM。选它而不是「HMAC 签名的明文 JSON」是因为要装的东西里有 Reacho
 * access token:签名只防篡改、不防读,token 会以 base64 明文躺在浏览器和库里。
 *
 * 不 import "server-only" —— proxy.ts(Next 16 的中间件)也要解会话,那是独立的
 * server bundle,但 server-only 在某些打包路径下会误伤。这里只用 node:crypto,
 * 没有任何 DB / React 依赖,放哪都安全。
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

const VERSION = "v1";

/** 租户自己填的模型 API key。放这儿是为了让 lib/db.ts 的回填迁移也能用同一个用途串。 */
export const AI_KEY_PURPOSE = "ai-provider-key";

/** 密文一律以此开头 —— 用来把「已密封」和「迁移前写下的明文」区分开。 */
export const SEALED_PREFIX = `${VERSION}.`;

/**
 * 有没有配密钥。
 *
 * single 模式不要求配 `OPS_DESK_SESSION_SECRET`(没有会话、没有 token 要存),所以
 * 密封只能是「能封就封」而不是「必须封」——否则现有单人部署一保存 AI provider 就抛错。
 */
export function sealingAvailable(): boolean {
  return (process.env.OPS_DESK_SESSION_SECRET ?? "").length >= 32;
}

/** 每个用途派生独立的 key —— 会话 cookie 的密文永远解不开 token 表的行,反之亦然。 */
function keyFor(purpose: string): Buffer {
  const secret = process.env.OPS_DESK_SESSION_SECRET ?? "";
  if (secret.length < 32) {
    throw new Error(
      "OPS_DESK_SESSION_SECRET 未设置或短于 32 字符。生成:node -e \"console.log(require('node:crypto').randomBytes(32).toString('base64url'))\"",
    );
  }
  return Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.alloc(0), Buffer.from(purpose, "utf8"), 32));
}

/** 明文 → `v1.<iv>.<密文>.<tag>`,全部 base64url。 */
export function seal(plaintext: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(purpose), iv);
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), body.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
}

/** 解不开就返回 null —— 密钥轮换、cookie 被改、格式变了都走这条,调用方一律当未登录处理。 */
export function open(sealed: string, purpose: string): string | null {
  const parts = sealed.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyFor(purpose), Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[3], "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[2], "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function sealJson(value: unknown, purpose: string): string {
  return seal(JSON.stringify(value), purpose);
}

export function openJson<T>(sealed: string, purpose: string): T | null {
  const raw = open(sealed, purpose);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * 「能封就封」的凭证落库 —— 给那些在 single 模式下也要能用的列(目前是模型 API key)。
 *
 * 与 seal 的区别只有一条:没配 OPS_DESK_SESSION_SECRET 时返回明文而不是抛错。
 * single 模式本就不要求配那个密钥(没有会话、没有 token 要存),强行密封会让现有
 * 单人部署一保存 provider 就炸。
 */
export function sealCredential(raw: string, purpose: string): string {
  return sealingAvailable() ? seal(raw, purpose) : raw;
}

/**
 * 读回凭证。密文和迁移前写下的明文都认 —— 靠 v1. 前缀区分。
 *
 * 解不开返回空串(换过 SESSION_SECRET 就是这种情况),让调用方走「没有可用 key」
 * 那条路提示重填,而不是把一段解不开的密文当 key 发出去。
 */
export function openCredential(stored: string, purpose: string): string {
  if (!stored.startsWith(SEALED_PREFIX)) return stored;
  return open(stored, purpose) ?? "";
}

/** OAuth state 比对。长度不等时 timingSafeEqual 会抛,所以先挡掉。 */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}
