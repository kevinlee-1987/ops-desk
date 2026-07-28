import assert from "node:assert/strict";
import test from "node:test";
import { LEAD_ALIASES, PLANNER_ALIASES, detectDelimiter, findHeaderRow, mapHeaders, parseCsv } from "../lib/csv.ts";

test("parses quotes, embedded separators, newlines and CRLF", () => {
  const rows = parseCsv('a,b\r\n"x,1","line1\nline2"\r\n');
  assert.deepEqual(rows, [["a", "b"], ["x,1", "line1\nline2"]]);
});

test("handles doubled quotes and a leading BOM from Excel", () => {
  assert.deepEqual(parseCsv('﻿name\n"He said ""hi"""'), [["name"], ['He said "hi"']]);
});

test("drops fully blank rows but keeps rows with any content", () => {
  assert.deepEqual(parseCsv("a,b\n\n,\nx,y\n"), [["a", "b"], ["x", "y"]]);
});

test("detects tab-separated Keyword Planner exports", () => {
  assert.equal(detectDelimiter("a\tb\tc\n1\t2\t3"), "\t");
  assert.equal(detectDelimiter("a,b,c\n1,2,3"), ",");
});

test("finds the real header row past Google's preamble lines", () => {
  const rows = parseCsv("Keyword Stats 2026-07-28 at 13:00:00\nKeyword\tAvg. monthly searches\tCompetition\noem bag\t1K - 10K\tMedium", "\t");
  const index = findHeaderRow(rows, PLANNER_ALIASES.keyword);
  // 前言行以 "Keyword" 开头，不能被误判成表头 —— 它只有一列，也无法精确匹配
  assert.equal(index, 1);
  const mapped = mapHeaders(rows[index], PLANNER_ALIASES);
  assert.equal(mapped.keyword, 0);
  assert.equal(mapped.monthlySearches, 1);
  assert.equal(mapped.competition, 2);
});

test("returns -1 when no header matches instead of guessing", () => {
  assert.equal(findHeaderRow(parseCsv("hello,world\n1,2"), PLANNER_ALIASES.keyword), -1);
});

test("maps Chinese and English lead headers to the same fields", () => {
  const chinese = mapHeaders(["询盘时间", "联系人", "邮箱", "公司", "负责人", "订单金额"], LEAD_ALIASES);
  assert.equal(chinese.createdAt, 0);
  assert.equal(chinese.name, 1);
  assert.equal(chinese.email, 2);
  assert.equal(chinese.company, 3);
  assert.equal(chinese.owner, 4);
  const english = mapHeaders(["Created at", "Name", "E-Mail", "Company"], LEAD_ALIASES);
  assert.equal(english.createdAt, 0);
  assert.equal(english.name, 1);
  assert.equal(english.email, 2);
  assert.equal(english.company, 3);
});

test("unrecognised columns are simply left unmapped", () => {
  const mapped = mapHeaders(["mystery", "邮箱"], LEAD_ALIASES);
  assert.equal(mapped.email, 1);
  assert.equal(mapped.mystery, undefined);
});
