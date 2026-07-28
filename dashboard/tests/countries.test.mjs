import assert from "node:assert/strict";
import test from "node:test";
import { toGa4Country } from "../lib/countries.ts";
import { matchesTarget, parseTargets } from "../lib/target-market.ts";

test("two-letter codes become GA4 country names", () => {
  assert.equal(toGa4Country("US"), "United States");
  assert.equal(toGa4Country("GB"), "United Kingdom");
  assert.equal(toGa4Country("IS"), "Iceland");
  assert.equal(toGa4Country("DE"), "Germany");
  assert.equal(toGa4Country("jp"), "Japan");
  assert.equal(toGa4Country(" nl "), "Netherlands");
});

test("names already in GA4 form pass through untouched", () => {
  assert.equal(toGa4Country("United States"), "United States");
  assert.equal(toGa4Country("Hong Kong"), "Hong Kong");
});

test("empty input stays empty, unknown codes stay visible", () => {
  assert.equal(toGa4Country(null), null);
  assert.equal(toGa4Country(""), null);
  assert.equal(toGa4Country("   "), null);
  // 查不到的原样返回而不是猜一个，UI 上看到两位码就知道该补映射
  assert.equal(toGa4Country("ZZ"), "ZZ");
});

test("converted countries match the target market rules", () => {
  // Reacho 给 GB/US/IS，站点目标市场写的是「美国,欧洲」——不转换的话全都匹配不上
  const targets = parseTargets("美国,欧洲");
  const asRow = (code) => ({ country: toGa4Country(code), continent: null });
  assert.equal(matchesTarget({ country: toGa4Country("US"), continent: "Americas" }, targets), true);
  assert.equal(matchesTarget({ country: toGa4Country("GB"), continent: "Europe" }, targets), true);
  assert.equal(matchesTarget({ country: toGa4Country("IS"), continent: "Europe" }, targets), true);
  assert.equal(matchesTarget({ country: toGa4Country("JP"), continent: "Asia" }, targets), false);
  // 未转换的两位码匹配不上，正是这个映射存在的理由
  assert.equal(matchesTarget({ country: "US", continent: null }, targets), false);
  assert.equal(asRow("US").country, "United States");
});
