/**
 * 登录闸门的纯函数级断言 —— 密封、会话过期、open redirect、cookie 解析。
 *
 * 不起服务、不连库。这几条挂了的后果分别是:会话可伪造、过期不生效、登录跳去外站、
 * 取错 cookie。都是那种「功能看着正常、洞悄悄开着」的失败。
 */
import assert from "node:assert/strict";
import test from "node:test";

process.env.OPS_DESK_SESSION_SECRET = "test-secret-at-least-32-characters-long!!";

const { seal, open, sealJson, openJson, constantTimeEqual } = await import("../lib/secrets.ts");
const { decodeSession, encodeSession, safeReturnTo, sessionExpiry } = await import("../lib/session.ts");
const { readCookie } = await import("../lib/cookies.ts");

test("密封后能原样解开", () => {
  const sealed = seal("rcho_secret_token", "reacho-token");
  assert.notEqual(sealed, "rcho_secret_token");
  assert.equal(open(sealed, "reacho-token"), "rcho_secret_token");
});

test("换了用途就解不开 —— 会话密文打不开 token 表的行", () => {
  const sealed = seal("rcho_secret_token", "reacho-token");
  assert.equal(open(sealed, "session"), null);
});

test("改一个字节就解不开（GCM 认证标签生效）", () => {
  const sealed = sealJson({ a: 1 }, "session");
  const parts = sealed.split(".");
  // 动密文，不动 iv 和 tag
  const flipped = Buffer.from(parts[2], "base64url");
  flipped[0] ^= 0xff;
  parts[2] = flipped.toString("base64url");
  assert.equal(openJson(parts.join("."), "session"), null);
});

test("密钥太短直接抛，不静默降级", () => {
  const original = process.env.OPS_DESK_SESSION_SECRET;
  process.env.OPS_DESK_SESSION_SECRET = "short";
  assert.throws(() => seal("x", "session"), /OPS_DESK_SESSION_SECRET/);
  process.env.OPS_DESK_SESSION_SECRET = original;
});

const baseSession = {
  tenantId: 7,
  tenantName: "示例工厂",
  tenantSlug: "demo",
  userId: 42,
  email: "a@example.com",
  name: "A",
  role: "owner",
  expiresAt: sessionExpiry(),
};

test("会话往返保留租户和角色", () => {
  const session = decodeSession(encodeSession(baseSession));
  assert.equal(session.tenantId, 7);
  assert.equal(session.userId, 42);
  assert.equal(session.role, "owner");
});

test("过期的会话解出来是 null", () => {
  const expired = encodeSession({ ...baseSession, expiresAt: Math.floor(Date.now() / 1000) - 1 });
  assert.equal(decodeSession(expired), null);
});

test("乱七八糟的 cookie 值不会抛，只返回 null", () => {
  for (const value of [undefined, "", "not-sealed", "v1.a.b.c", "v2." + "x".repeat(40)]) {
    assert.equal(decodeSession(value), null, String(value));
  }
});

test("safeReturnTo 挡掉 open redirect", () => {
  assert.equal(safeReturnTo("/sites/1"), "/sites/1");
  assert.equal(safeReturnTo("//evil.com"), "/");
  assert.equal(safeReturnTo("/\\evil.com"), "/");
  assert.equal(safeReturnTo("https://evil.com"), "/");
  assert.equal(safeReturnTo(null), "/");
  assert.equal(safeReturnTo(""), "/");
});

test("readCookie 按名字精确匹配，不被后缀同名的 cookie 骗到", () => {
  const header = "x_ops_desk_oauth=wrong; ops_desk_oauth=right; other=z";
  assert.equal(readCookie(header, "ops_desk_oauth"), "right");
  assert.equal(readCookie(header, "missing"), undefined);
  assert.equal(readCookie(null, "ops_desk_oauth"), undefined);
});

test("readCookie 保住值里的等号（base64 padding 不会被截断）", () => {
  assert.equal(readCookie("a=b=c=", "a"), "b=c=");
});

test("constantTimeEqual 长度不等时返回 false 而不是抛", () => {
  assert.equal(constantTimeEqual("abc", "abc"), true);
  assert.equal(constantTimeEqual("abc", "abcd"), false);
  assert.equal(constantTimeEqual("abc", "abd"), false);
});
