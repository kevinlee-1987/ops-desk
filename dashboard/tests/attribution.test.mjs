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

test("paid social is never filed as paid search", () => {
  // 领英 / Facebook 加热帖子。判成「付费搜索」的话，这笔钱会记到搜索广告账上。
  assert.equal(attributeChannel({ utmMedium: "paid_social", utmSource: "linkedin" }), "Paid Social");
  assert.equal(attributeChannel({ utmMedium: "paidsocial", utmSource: "facebook" }), "Paid Social");
  // 平台自己的投放参数常写成 cpc，靠来源才能分辨是搜索还是社交
  assert.equal(attributeChannel({ utmMedium: "cpc", utmSource: "facebook.com" }), "Paid Social");
  assert.equal(attributeChannel({ utmMedium: "cpc", utmSource: "google" }), "Paid Search");
  // 自然发帖仍是自然社交
  assert.equal(attributeChannel({ utmMedium: "social", utmSource: "linkedin" }), "Organic Social");
  assert.equal(attributeChannel({ utmMedium: "organic_social", utmSource: "facebook" }), "Organic Social");
});

test("medium matches whole words, not substrings", () => {
  // 「leadgen」里含 ad，不能因此算成广告
  assert.equal(attributeChannel({ utmMedium: "leadgen" }), "Referral");
  assert.equal(attributeChannel({ utmMedium: "ad" }), "Paid Search");
  assert.equal(attributeChannel({ utmMedium: "banner" }), "Paid Search");
});

test("falls back to utm_source, then referrer", () => {
  assert.equal(attributeChannel({ utmSource: "google" }), "Organic Search");
  assert.equal(attributeChannel({ utmSource: "chatgpt.com" }), "AI Assistant");
  assert.equal(attributeChannel({ utmSource: "linkedin.com" }), "Organic Social");
  assert.equal(attributeChannel({ referrer: "https://www.google.com/search?q=x" }), "Organic Search");
  assert.equal(attributeChannel({ referrer: "https://chatgpt.com/c/abc" }), "AI Assistant");
  assert.equal(attributeChannel({ referrer: "https://some-blog.example/post" }), "Referral");
});

test("landing page query string carries attribution when referrer is stripped", () => {
  // 线上真实数据（elandmake D1 id=6）：ChatGPT 剥掉了 referrer，投递方只能报
  // source_host=(direct)，但落地页 URL 上带着 utm_source —— 必须归到 AI 助手。
  assert.equal(attributeChannel({
    utmSource: "(direct)",
    referrer: null,
    landingPage: "https://elandmake.com/custom-crossbody-bag-supplier-wholesale/?utm_source=chatgpt.com",
  }), "AI Assistant");

  assert.equal(attributeChannel({ landingPage: "/products/pet-backpack?utm_source=google&utm_medium=cpc" }), "Paid Search");
  assert.equal(attributeChannel({ landingPage: "https://elandbag.com/?utm_source=linkedin.com" }), "Organic Social");
  // 投递方明确声明的 utm_source 仍然压过落地页
  assert.equal(attributeChannel({ utmSource: "bing", landingPage: "https://x.com/?utm_source=chatgpt.com" }), "Organic Search");
  // 没有 UTM 时，广告点击 ID 也算数，且排在「直接流量」之前
  assert.equal(attributeChannel({ utmSource: "(direct)", landingPage: "https://elandbag.com/?gclid=EAIaIQ" }), "Paid Search");
  assert.equal(attributeChannel({ utmSource: "(direct)", landingPage: "https://elandbag.com/" }), "Direct");
  // fbclid 自然帖和广告都会带，不能据此报付费
  assert.equal(attributeChannel({ landingPage: "https://elandbag.com/?fbclid=abc" }), "Organic Social");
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

test("closed-won 不能因为带着「关闭」就被判成流失", () => {
  // 「关闭」是中性词：CRM 里既有「关闭赢单」也有「关闭输单」。原来 lost 的正则排在
  // 最前面且是子串匹配，这类已成交的单子会被判成 lost —— 漏斗末端凭空少一笔，
  // 而且不会报错，只会让「订单」那一层变小。
  assert.equal(normalizeStage("关闭赢单", false), "ordered");
  assert.equal(normalizeStage("已关闭-成交", false), "ordered");
  assert.equal(normalizeStage("Closed Won", false), "ordered");
  // 真的输了仍然是 lost
  assert.equal(normalizeStage("Closed Lost", false), "lost");
  assert.equal(normalizeStage("关闭", false), "lost");
  assert.equal(normalizeStage("丢单", false), "lost");
  // won 要求整词：wonder 里的 won 不算
  assert.equal(normalizeStage("wonderful lead", false), "inquiry");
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
