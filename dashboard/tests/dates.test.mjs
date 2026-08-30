import assert from "node:assert/strict";
import test from "node:test";
import { comparisonWindows, dayEnd, dayStart, isValidTimeZone, safeTimeZone, shiftDate, todayIn, windowStart } from "../lib/dates.ts";

// 2026-07-28 04:00 UTC：在上海已经是 28 号中午，在洛杉矶还是 27 号晚上。
// 这正是「服务器时区当边界」会整体错一天的场景。
const acrossMidnight = new Date("2026-07-28T04:00:00Z");

test("today depends on the site timezone, not the server", () => {
  assert.equal(todayIn("Asia/Shanghai", acrossMidnight), "2026-07-28");
  assert.equal(todayIn("America/Los_Angeles", acrossMidnight), "2026-07-27");
  assert.equal(todayIn("UTC", acrossMidnight), "2026-07-28");
});

test("a 7-day window shifts with the timezone", () => {
  assert.equal(windowStart(7, "Asia/Shanghai", acrossMidnight), "2026-07-22");
  assert.equal(windowStart(7, "America/Los_Angeles", acrossMidnight), "2026-07-21");
});

test("date arithmetic crosses month and year boundaries", () => {
  assert.equal(shiftDate("2026-03-01", -1), "2026-02-28");
  assert.equal(shiftDate("2026-01-01", -1), "2025-12-31");
  assert.equal(shiftDate("2026-12-31", 1), "2027-01-01");
});

test("DST does not shorten or lengthen a day", () => {
  // 美国 2026-03-08 进入夏令时；按 UTC 做日历运算不受影响
  assert.equal(shiftDate("2026-03-08", -1), "2026-03-07");
  assert.equal(shiftDate("2026-03-07", 1), "2026-03-08");
  assert.equal(shiftDate("2026-11-01", -1), "2026-10-31");
});

test("comparison windows are adjacent and equal length", () => {
  const w = comparisonWindows(7, "UTC", acrossMidnight);
  assert.deepEqual(w, { start: "2026-07-22", end: "2026-07-28", previousStart: "2026-07-15", previousEnd: "2026-07-21" });
  // 上期结束的次日必须正好是当期开始，中间不能有缝也不能重叠
  assert.equal(shiftDate(w.previousEnd, 1), w.start);
});

test("an invalid timezone falls back instead of throwing", () => {
  assert.equal(isValidTimeZone("Asia/Shanghai"), true);
  assert.equal(isValidTimeZone("Not/AZone"), false);
  assert.equal(isValidTimeZone(""), false);
  assert.equal(safeTimeZone("Not/AZone"), "UTC");
  assert.equal(safeTimeZone(null), "UTC");
  assert.equal(safeTimeZone("America/Los_Angeles"), "America/Los_Angeles");
  assert.doesNotThrow(() => todayIn("Not/AZone", acrossMidnight));
});

test("day boundaries make a date comparable with ISO timestamp columns", () => {
  // 库里有两种日期口径：GA / GSC 存 YYYY-MM-DD，leads / orders 存完整 ISO 时间戳。
  // 拿前者直接比后者，字符串比较会把边界那天整天漏掉。
  assert.equal(dayStart("2026-08-30"), "2026-08-30T00:00:00.000Z");
  assert.equal(dayEnd("2026-08-30"), "2026-08-30T23:59:59.999Z");

  // 这两条是这两个函数存在的全部理由：当天最早和最晚的一条记录都必须落在闭区间内。
  const firstMoment = "2026-08-30T00:00:00.000Z";
  const lastMoment = "2026-08-30T23:59:59.998Z";
  assert.ok(firstMoment >= dayStart("2026-08-30"));
  assert.ok(lastMoment <= dayEnd("2026-08-30"));

  // 裸日期当下界会漏掉当天 —— 这就是不收敛时每个调用点各写各的所埋的坑。
  assert.ok(!("2026-08-30T09:15:00.000Z" <= "2026-08-30"));

  // 相邻两天的区间不重叠：前一天的上界严格小于后一天的下界。
  assert.ok(dayEnd("2026-08-30") < dayStart("2026-08-31"));
});
