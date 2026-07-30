/**
 * 凭证落库的密封 —— 模型 API key 用的那套。
 *
 * 挂了的后果:租户填的 key 以明文留在 sqlite 文件里(本来就是这次要修的),
 * 或者迁移前的旧明文读不回来、AI 分析突然全线报「没有 key」。
 */
import assert from "node:assert/strict";
import test from "node:test";

process.env.OPS_DESK_SESSION_SECRET = "test-secret-at-least-32-characters-long!!";

const { AI_KEY_PURPOSE, SEALED_PREFIX, openCredential, sealCredential, sealingAvailable } =
  await import("../lib/secrets.ts");

test("配了密钥时凭证是密封的，且能原样读回", () => {
  const sealed = sealCredential("sk-live-abc123", AI_KEY_PURPOSE);
  assert.ok(sealed.startsWith(SEALED_PREFIX));
  assert.ok(!sealed.includes("sk-live-abc123"));
  assert.equal(openCredential(sealed, AI_KEY_PURPOSE), "sk-live-abc123");
});

test("迁移前写下的明文照样读得回来 —— 回填之前不能把人的 key 读没了", () => {
  assert.equal(openCredential("sk-live-plaintext", AI_KEY_PURPOSE), "sk-live-plaintext");
});

test("换了用途解不开 —— 跟会话、token 的密文互不通用", () => {
  const sealed = sealCredential("sk-live-abc123", AI_KEY_PURPOSE);
  assert.equal(openCredential(sealed, "session"), "");
});

test("解不开时返回空串，而不是把密文当 key 发出去", () => {
  // 换过 OPS_DESK_SESSION_SECRET 就是这种情况：调用方据此提示「重填一次」。
  const sealed = sealCredential("sk-live-abc123", AI_KEY_PURPOSE);
  const previous = process.env.OPS_DESK_SESSION_SECRET;
  process.env.OPS_DESK_SESSION_SECRET = "another-secret-at-least-32-characters!!!!";
  try {
    assert.equal(openCredential(sealed, AI_KEY_PURPOSE), "");
  } finally {
    process.env.OPS_DESK_SESSION_SECRET = previous;
  }
});

test("没配密钥时退回明文，不抛 —— single 模式不要求配这个密钥", () => {
  const previous = process.env.OPS_DESK_SESSION_SECRET;
  delete process.env.OPS_DESK_SESSION_SECRET;
  try {
    assert.equal(sealingAvailable(), false);
    assert.equal(sealCredential("sk-live-abc123", AI_KEY_PURPOSE), "sk-live-abc123");
    assert.equal(openCredential("sk-live-abc123", AI_KEY_PURPOSE), "sk-live-abc123");
  } finally {
    process.env.OPS_DESK_SESSION_SECRET = previous;
  }
});
