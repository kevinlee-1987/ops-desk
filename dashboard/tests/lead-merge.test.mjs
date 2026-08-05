import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// db.ts 在模块加载时就读 OPS_DESK_DATA_DIR，所以必须先设好再动态 import。
process.env.OPS_DESK_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "ops-desk-test-"));

const { default: db, initializeDatabase } = await import("../lib/db.ts");
const { upsertLead } = await import("../lib/leads.ts");

const SITE = "test-site";
const now = new Date().toISOString();

initializeDatabase();
db.prepare("INSERT INTO sites (id,name,domain,currency,timezone,target_country,language,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
  .run(SITE, "Test", "test.example", "USD", "UTC", "", "en", 1, now, now);

const leadRow = (id) => db.prepare("SELECT * FROM leads WHERE id=?").get(id);
const countLeads = () => db.prepare("SELECT COUNT(*) n FROM leads WHERE site_id=?").get(SITE).n;

test("a CRM lead and a website lead with the same email stay one inquiry", () => {
  // 网站表单先落库（带归因），销售随后把同一个人录进 CRM（不带归因）。
  const web = upsertLead(SITE, "d1", {
    externalId: "d1:db:1",
    email: "Buyer@Example.com",
    landingPage: "https://test.example/bags/?utm_source=chatgpt.com",
    stage: "inquiry",
  });
  assert.equal(web.status, "created");
  assert.equal(leadRow(web.leadId).channel, "AI Assistant");

  const crm = upsertLead(SITE, "reacho", {
    externalId: "reacho:prospect:99",
    email: "buyer@example.com",
    company: "Buyer Co",
    stage: "quoted",
  });

  // 同一条询盘，不是两条 —— 否则转化率的分母凭空翻倍。
  assert.equal(crm.status, "updated");
  assert.equal(crm.leadId, web.leadId);
  assert.equal(countLeads(), 1);

  const merged = leadRow(web.leadId);
  // CRM 那次同步一个归因字段都没带，不能把网站采到的渠道冲成「未知」。
  assert.equal(merged.channel, "AI Assistant");
  assert.equal(merged.landing_page, "https://test.example/bags/?utm_source=chatgpt.com");
  // CRM 独有的信息照常写入。
  assert.equal(merged.company, "Buyer Co");
  assert.equal(merged.stage, "quoted");
});

test("the alias is recorded so the next sync hits directly", () => {
  const alias = db.prepare("SELECT * FROM lead_aliases WHERE site_id=? AND external_id=?").get(SITE, "reacho:prospect:99");
  assert.ok(alias, "按邮箱认领之后应当留下别名");

  // 客户后来在 CRM 里换了邮箱：邮箱这条线断了，但别名还在，仍然认得出是同一条。
  const again = upsertLead(SITE, "reacho", {
    externalId: "reacho:prospect:99",
    email: "newaddress@example.com",
    stage: "ordered",
  });
  assert.equal(again.status, "updated");
  assert.equal(countLeads(), 1);
  assert.equal(leadRow(again.leadId).stage, "ordered");
});

test("different people at the same company remain separate inquiries", () => {
  const other = upsertLead(SITE, "d1", { externalId: "d1:db:2", email: "someone-else@example.com", stage: "inquiry" });
  assert.equal(other.status, "created");
  assert.equal(countLeads(), 2);
});

test("a lead with no email is never merged into someone else", () => {
  const first = upsertLead(SITE, "webhook", { externalId: "hook:1", name: "Anonymous", message: "hi" });
  const second = upsertLead(SITE, "webhook", { externalId: "hook:2", name: "Anonymous Two", message: "hello" });
  assert.notEqual(first.leadId, second.leadId);
  assert.equal(countLeads(), 4);
});

test("a source that does not track stages never knocks a lead backwards", () => {
  // 生产上真发生过：D1 每条都写死 stage='inquiry'，把 CRM 里已经推进到
  // qualified 的线索打回了第一层，漏斗第二层因此少一条。
  const crm = upsertLead(SITE, "reacho", {
    externalId: "reacho:prospect:500",
    email: "advanced@example.com",
    stage: "quoted",
  });
  assert.equal(leadRow(crm.leadId).stage, "quoted");
  assert.equal(leadRow(crm.leadId).qualified, 1);

  // 网站表单随后同步同一个人，且不声明阶段
  const web = upsertLead(SITE, "d1", {
    externalId: "d1:db:500",
    email: "advanced@example.com",
    landingPage: "https://test.example/?utm_source=chatgpt.com",
  });
  assert.equal(web.leadId, crm.leadId);

  const after = leadRow(crm.leadId);
  assert.equal(after.stage, "quoted", "阶段不能被不知情的来源覆盖");
  assert.equal(after.qualified, 1);
  assert.equal(after.channel, "AI Assistant", "但归因该被补上");

  // 也不该留下一条没真发生过的阶段变更记录
  const bogus = db.prepare("SELECT COUNT(*) n FROM lead_stage_events WHERE lead_id=? AND to_stage='inquiry'").get(crm.leadId).n;
  assert.equal(bogus, 0);
});

test("an explicit stage from an authoritative source still applies", () => {
  const lead = upsertLead(SITE, "reacho", { externalId: "reacho:prospect:501", email: "moving@example.com", stage: "quoted" });
  upsertLead(SITE, "reacho", { externalId: "reacho:prospect:501", email: "moving@example.com", stage: "ordered" });
  assert.equal(leadRow(lead.leadId).stage, "ordered");
});
