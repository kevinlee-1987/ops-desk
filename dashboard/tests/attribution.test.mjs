import assert from "node:assert/strict";
import test from "node:test";
import { UNKNOWN, attributeChannel, isQualified, normalizeStage } from "../lib/attribution.ts";

test("UTM medium wins over everything else", () => {
  assert.equal(attributeChannel({ utmMedium: "cpc", utmSource: "google", referrer: "https://facebook.com/x" }), "Paid Search");
  assert.equal(attributeChannel({ utmMedium: "organic", utmSource: "bing" }), "Organic Search");
  assert.equal(attributeChannel({ utmMedium: "email" }), "Email");
  assert.equal(attributeChannel({ utmMedium: "social" }), "Organic Social");
  assert.equal(attributeChannel({ utmMedium: "none" }), "Direct");
});

test("falls back to utm_source, then referrer", () => {
  assert.equal(attributeChannel({ utmSource: "google" }), "Organic Search");
  assert.equal(attributeChannel({ utmSource: "chatgpt.com" }), "AI Assistant");
  assert.equal(attributeChannel({ utmSource: "linkedin.com" }), "Organic Social");
  assert.equal(attributeChannel({ referrer: "https://www.google.com/search?q=x" }), "Organic Search");
  assert.equal(attributeChannel({ referrer: "https://chatgpt.com/c/abc" }), "AI Assistant");
  assert.equal(attributeChannel({ referrer: "https://some-blog.example/post" }), "Referral");
});

test("no signal is unknown, never silently Direct", () => {
  assert.equal(attributeChannel({}), UNKNOWN);
  assert.equal(attributeChannel({ utmMedium: "", utmSource: "  ", referrer: null }), UNKNOWN);
  // 一个无法解析的 referrer 不能被当成 referral
  assert.equal(attributeChannel({ referrer: "not a url" }), UNKNOWN);
});

test("stage normalisation accepts English, Chinese and CRM wording", () => {
  assert.equal(normalizeStage("Quoted", false), "quoted");
  assert.equal(normalizeStage("报价", false), "quoted");
  assert.equal(normalizeStage("下单", false), "ordered");
  assert.equal(normalizeStage("返单", false), "ordered");
  assert.equal(normalizeStage("有效询盘", false), "qualified");
  assert.equal(normalizeStage("流失", false), "lost");
  assert.equal(normalizeStage("", false), "inquiry");
  assert.equal(normalizeStage("", true), "qualified");
  assert.equal(normalizeStage("something unmapped", false), "inquiry");
});

test("later stages imply qualified so the funnel never widens downward", () => {
  assert.equal(isQualified("inquiry", false), false);
  assert.equal(isQualified("inquiry", true), true);
  assert.equal(isQualified("qualified", false), true);
  assert.equal(isQualified("quoted", false), true);
  assert.equal(isQualified("ordered", false), true);
  // lost 不在主序里，不应被当作有效询盘
  assert.equal(isQualified("lost", false), false);
});
