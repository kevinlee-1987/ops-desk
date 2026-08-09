import assert from "node:assert/strict";
import test from "node:test";
import { assessTrafficQuality } from "../lib/traffic-quality.ts";
import { normalizePagePath } from "../lib/page-path.ts";

/** 造一段基线平稳的日子，方便在后面接上要测的那一天。 */
const baseline = (days, sessions = 10) =>
  Array.from({ length: days }, (_, index) => ({ date: "2026-06-" + String(index + 1).padStart(2, "0"), sessions, automatedSessions: 0 }));

const assess = (rows) => assessTrafficQuality(rows).at(-1);

test("真实事件：2026-08-07 elandbag 被整站抓取", () => {
  // 143 个会话里 133 个 desktop+Linux，之前 28 天中位数 10。
  const day = assess([...baseline(28), { date: "2026-08-07", sessions: 143, automatedSessions: 133 }]);
  assert.equal(day.suspect, true);
  assert.equal(day.baseline, 10);
  assert.ok(day.automatedShare > 0.9);
});

test("真实增长不会被误判成机器人", () => {
  // elandmake 7/23：会话从个位数跳到 31 并持续，但自动化占比只有 10%。
  const day = assess([...baseline(28, 4), { date: "2026-07-23", sessions: 31, automatedSessions: 3 }]);
  assert.equal(day.suspect, false);
});

test("低量日的高 Linux 占比不触发判定", () => {
  // elandmake 7/21：4 个会话全是 Linux。占比 100%，但样本太小，说明不了任何事。
  const day = assess([...baseline(28, 3), { date: "2026-07-21", sessions: 4, automatedSessions: 4 }]);
  assert.equal(day.suspect, false);
  // 1 个会话 1 个 Linux 的日子同理。
  assert.equal(assess([...baseline(28, 3), { date: "2026-07-14", sessions: 1, automatedSessions: 1 }]).suspect, false);
});

test("量涨但不是自动化的日子照常算真实流量", () => {
  // 一次真的爆发：会话 10 倍于基线，自动化占比却很低。
  const day = assess([...baseline(28), { date: "2026-08-07", sessions: 100, automatedSessions: 4 }]);
  assert.equal(day.suspect, false);
});

test("基线不足时永远不判定 —— 新站前两周没有可比的历史", () => {
  const day = assess([...baseline(5), { date: "2026-06-06", sessions: 143, automatedSessions: 133 }]);
  assert.equal(day.suspect, false);
  assert.equal(day.baseline, null);
});

test("基线不含当天，否则大爆发会把自己的基线抬上去", () => {
  const rows = [...baseline(28), { date: "2026-08-07", sessions: 143, automatedSessions: 133 }];
  assert.equal(assess(rows).baseline, 10);
});

test("连续多天被抓取时每一天都要报，而不是只报第一天", () => {
  const rows = [...baseline(28),
    { date: "2026-08-07", sessions: 143, automatedSessions: 133 },
    { date: "2026-08-08", sessions: 150, automatedSessions: 140 }];
  const result = assessTrafficQuality(rows);
  assert.equal(result.at(-2).suspect, true);
  // 第二天的基线是中位数，被一天异常拉不动 —— 10 和 143 混在一起中位数仍是 10。
  assert.equal(result.at(-1).suspect, true);
});

test("零会话的日子不会除以零", () => {
  const day = assess([...baseline(28), { date: "2026-08-07", sessions: 0, automatedSessions: 0 }]);
  assert.equal(day.automatedShare, 0);
  assert.equal(day.suspect, false);
});

test("测试参数被清掉，页面合并回同一行", () => {
  assert.equal(normalizePagePath("/products/pet-carrier-manufacturer.html?batch3-local=5"), "/products/pet-carrier-manufacturer.html");
  assert.equal(normalizePagePath("/?batch2-baseline=20260729"), "/");
  assert.equal(normalizePagePath("/products.html?batch2-final-product=1"), "/products.html");
  assert.equal(normalizePagePath("/contact.html?verify=5bca72b8"), "/contact.html");
  assert.equal(normalizePagePath("/blog.html?qa=3"), "/blog.html");
  assert.equal(normalizePagePath("/index.html?topbar=3"), "/index.html");
  assert.equal(normalizePagePath("/blog.html?preview=remove-featured"), "/blog.html");
  // 约定前缀，以后加新参数不用改代码
  assert.equal(normalizePagePath("/x.html?_qa-whatever=1"), "/x.html");
});

test("广告点击 ID 被清掉", () => {
  assert.equal(normalizePagePath("/?fbclid=IwcGRvZgRleHRuA2FlbQIxMQ"), "/");
  assert.equal(normalizePagePath("/?gclid=abc&msclkid=def"), "/");
});

test("询盘归因用的参数必须留下 —— 删掉它们等于打断归因链", () => {
  assert.equal(normalizePagePath("/contact.html?product_name=OEM+Pet+Carrier"), "/contact.html?product_name=OEM+Pet+Carrier");
  assert.equal(normalizePagePath("/contact.html?product_slug=pet-carrier-manufacturer&source_url=x"), "/contact.html?product_slug=pet-carrier-manufacturer&source_url=x");
  assert.equal(normalizePagePath("/x.html?utm_source=chatgpt&utm_medium=ai"), "/x.html?utm_source=chatgpt&utm_medium=ai");
});

test("噪音与业务参数混在一起时，只删噪音", () => {
  assert.equal(normalizePagePath("/contact.html?fbclid=abc&product_name=Bag&qa=1"), "/contact.html?product_name=Bag");
});

test("没有查询串的路径原样返回", () => {
  assert.equal(normalizePagePath("/products/pet-car-seats.html"), "/products/pet-car-seats.html");
  assert.equal(normalizePagePath("/"), "/");
});
