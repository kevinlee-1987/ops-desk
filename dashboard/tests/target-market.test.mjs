import assert from "node:assert/strict";
import test from "node:test";
import { matchesTarget, parseTargets } from "../lib/target-market.ts";

// GA4 只提供 continent（Americas / Europe / Asia ...），没有次大洲维度。
const us = { country: "United States", continent: "Americas" };
const canada = { country: "Canada", continent: "Americas" };
const brazil = { country: "Brazil", continent: "Americas" };
const germany = { country: "Germany", continent: "Europe" };
const china = { country: "China", continent: "Asia" };
const vietnam = { country: "Vietnam", continent: "Asia" };

test("splits on Chinese and English separators", () => {
  assert.deepEqual(parseTargets("北美,欧洲"), ["北美", "欧洲"]);
  assert.deepEqual(parseTargets("北美、欧洲"), ["北美", "欧洲"]);
  assert.deepEqual(parseTargets("United States, Germany"), ["United States", "Germany"]);
  assert.deepEqual(parseTargets("北美,,欧洲, "), ["北美", "欧洲"]);
  assert.deepEqual(parseTargets(""), []);
  assert.deepEqual(parseTargets(null), []);
});

test("continent regions match on the GA4 continent field", () => {
  assert.equal(matchesTarget(germany, parseTargets("欧洲")), true);
  assert.equal(matchesTarget(germany, parseTargets("Europe")), true);
  assert.equal(matchesTarget(us, parseTargets("欧洲")), false);
  // 美洲是大洲级，巴西也算
  assert.equal(matchesTarget(brazil, parseTargets("美洲")), true);
});

test("北美 expands to a country list, not the whole Americas", () => {
  const targets = parseTargets("北美");
  assert.equal(matchesTarget(us, targets), true);
  assert.equal(matchesTarget(canada, targets), true);
  // 巴西同属 Americas，但不是北美
  assert.equal(matchesTarget(brazil, targets), false);
});

test("北美 + 欧洲 covers exactly what it should", () => {
  const targets = parseTargets("北美,欧洲");
  assert.equal(matchesTarget(us, targets), true);
  assert.equal(matchesTarget(canada, targets), true);
  assert.equal(matchesTarget(germany, targets), true);
  assert.equal(matchesTarget(brazil, targets), false);
  assert.equal(matchesTarget(china, targets), false);
});

test("country and region targets can be mixed", () => {
  const targets = parseTargets("北美, Germany");
  assert.equal(matchesTarget(us, targets), true);
  assert.equal(matchesTarget(germany, targets), true);
  assert.equal(matchesTarget({ country: "France", continent: "Europe" }, targets), false);
});

test("东南亚 matches by country even though GA4 has no such continent", () => {
  assert.equal(matchesTarget(vietnam, parseTargets("东南亚")), true);
  assert.equal(matchesTarget(china, parseTargets("东南亚")), false);
  assert.equal(matchesTarget(vietnam, parseTargets("亚洲")), true);
});

test("Chinese country names resolve to GA4 country names", () => {
  assert.equal(matchesTarget(us, parseTargets("美国")), true);
  assert.equal(matchesTarget(germany, parseTargets("德国")), true);
  assert.equal(matchesTarget(canada, parseTargets("美国")), false);
  // 美国 + 欧洲：点名一个国家，加一个大洲
  const targets = parseTargets("美国,欧洲");
  assert.equal(matchesTarget(us, targets), true);
  assert.equal(matchesTarget(germany, targets), true);
  assert.equal(matchesTarget(canada, targets), false, "加拿大属于北美但没被点名");
  assert.equal(matchesTarget(china, targets), false);
});

test("no target matches nothing; rows without continent still match countries", () => {
  assert.equal(matchesTarget(us, []), false);
  // 上一次同步还没有 continent 字段的历史行：国家名照样能比，区域比不了
  assert.equal(matchesTarget({ country: "United States" }, parseTargets("United States")), true);
  assert.equal(matchesTarget({ country: "United States" }, parseTargets("北美")), true);
  assert.equal(matchesTarget({ country: "Germany" }, parseTargets("欧洲")), false);
});
