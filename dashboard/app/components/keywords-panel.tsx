"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeywordRow, KeywordSnapshot } from "@/lib/types";

type Language = "zh" | "en";
type Days = 7 | 28 | 90;
type Filter = "all" | "covered" | "weak" | "missing";

const t = (language: Language, zh: string, en: string) => language === "zh" ? zh : en;
const INTENTS = ["product", "oem", "solution", "brand"];
const intentLabel = (value: string | null, language: Language) => {
  const map: Record<string, [string, string]> = { product: ["产品采购", "Purchase"], oem: ["OEM/ODM", "OEM/ODM"], solution: ["方案问题", "Solution"], brand: ["品牌", "Brand"] };
  if (!value || !map[value]) return "—";
  return map[value][language === "zh" ? 0 : 1];
};
const statusStyle: Record<string, string> = { covered: "bg-[#dcefbf] text-[#31523d]", weak: "bg-[#f6e7c8] text-[#7c5615]", missing: "bg-[#f5d9cf] text-[#8a3b1c]" };
const statusLabel = (value: string, language: Language) => ({ covered: t(language, "已覆盖", "Covered"), weak: t(language, "薄弱", "Weak"), missing: t(language, "缺失", "Missing") }[value] ?? value);

export function KeywordsPanel({ siteId, days, language }: { siteId?: string; days: Days; language: Language }) {
  const [data, setData] = useState<KeywordSnapshot | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<KeywordRow | null>(null);
  const plannerFile = useRef<HTMLInputElement>(null);
  const trendsFile = useRef<HTMLInputElement>(null);

  const load = useCallback(async (id: string, range: Days) => {
    try {
      const response = await fetch("/api/sites/" + encodeURIComponent(id) + "/keywords?days=" + range);
      const result = await response.json() as { keywords?: KeywordSnapshot };
      if (result.keywords) setData(result.keywords);
    } catch {
      setNotice(t(language, "关键词数据加载失败。", "Could not load keyword data."));
    }
  }, [language]);

  useEffect(() => {
    if (!siteId) return;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void load(siteId, days); });
    return () => { cancelled = true; };
  }, [siteId, days, load]);

  const upload = async (file: File, kind: "planner" | "trends") => {
    if (!siteId) return;
    setBusy(true);
    setNotice(t(language, "正在导入 " + file.name + "...", "Importing " + file.name + "..."));
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("kind", kind);
      const response = await fetch("/api/sites/" + encodeURIComponent(siteId) + "/keywords/import", { method: "POST", body });
      const result = await response.json() as { error?: string; imported?: number; failed?: number; catalogAdded?: number };
      setNotice(result.error ?? t(language,
        "导入 " + result.imported + " 条，关键词库新增 " + result.catalogAdded + " 个词，失败 " + result.failed + " 条。数据来源标记为「手动导入」。",
        "Imported " + result.imported + " rows, " + result.catalogAdded + " new keywords, " + result.failed + " failed. Marked as manually imported."));
      await load(siteId, days);
    } catch {
      setNotice(t(language, "导入请求失败。", "Import request failed."));
    } finally { setBusy(false); }
  };

  const saveEdit = async (patch: Record<string, string | null>) => {
    if (!siteId || !editing) return;
    setBusy(true);
    try {
      await fetch("/api/sites/" + encodeURIComponent(siteId) + "/keywords", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keyword: editing.keyword, patch }) });
      setEditing(null);
      setNotice(t(language, "已保存。这一行以后不会被自动规则覆盖。", "Saved. This row is no longer overwritten by the automatic rules."));
      await load(siteId, days);
    } finally { setBusy(false); }
  };

  if (!data) return <p className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6 text-sm text-[#64716e]">{t(language, "正在加载关键词库...", "Loading keyword catalog...")}</p>;
  const rows = filter === "all" ? data.rows : data.rows.filter((row) => row.contentStatus === filter);

  return <section className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-bold text-[#0f4c45]">KEYWORD STRATEGY</p>
        <h3 className="mt-2 text-2xl font-black">{t(language, "关键词库与布局矩阵", "Keyword catalog and coverage matrix")}</h3>
        <p className="mt-2 text-sm text-[#64716e]">{t(language,
          "汇总 GSC 已有词、询盘里出现的需求词、Keyword Planner 建议词与手工维护词。",
          "Search Console terms, terms seen on real inquiries, Keyword Planner ideas and manual entries.")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <input ref={plannerFile} type="file" accept=".csv,.tsv,text/csv" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, "planner"); event.target.value = ""; }} />
        <input ref={trendsFile} type="file" accept=".csv,text/csv" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, "trends"); event.target.value = ""; }} />
        <button disabled={busy} onClick={() => plannerFile.current?.click()} className="rounded-xl border border-[#0f4c45] px-4 py-2 text-sm font-bold text-[#0f4c45] disabled:opacity-50">{t(language, "导入 Keyword Planner CSV", "Import Planner CSV")}</button>
        <button disabled={busy} onClick={() => trendsFile.current?.click()} className="rounded-xl border border-[#0f4c45] px-4 py-2 text-sm font-bold text-[#0f4c45] disabled:opacity-50">{t(language, "导入 Trends CSV", "Import Trends CSV")}</button>
      </div>
    </div>
    {notice && <div className="rounded-xl border border-[#c7ed7d] bg-[#f7ffe8] px-4 py-3 text-sm text-[#31523d]">{notice}</div>}

    <div className="grid gap-4 md:grid-cols-4">
      {([["总词数", "Keywords", data.counts.total, "bg-[#fffefa] border border-[#dfe3da]"], ["已覆盖", "Covered", data.counts.covered, "bg-[#dcefbf]"], ["薄弱", "Weak", data.counts.weak, "bg-[#faf3e7]"], ["缺失", "Missing", data.counts.missing, "bg-[#fbeae3]"]] as const).map(([zh, en, value, style]) =>
        <div key={en} className={"rounded-2xl p-5 " + style}><p className="text-sm text-[#64716e]">{t(language, zh, en)}</p><p className="mt-2 text-3xl font-black tabular-nums text-[#123f3a]">{value}</p></div>)}
    </div>

    {(!data.hasPlanner || !data.hasTrends) && <div className="rounded-2xl border border-[#e8d5a8] bg-[#fffdf7] p-5 text-sm leading-6 text-[#7c6a45]">
      <p className="font-bold">{t(language, "搜索量与趋势数据尚未接入", "Volume and trend data not connected")}</p>
      <p className="mt-2">{!data.hasPlanner && t(language,
        "月搜索量、竞争度与 CPC 来自 Google Keyword Planner。在 Planner 里点「下载关键字提示」导出 CSV，再用上方按钮导入即可 —— 不需要 Google Ads API 权限。",
        "Monthly volume, competition and CPC come from Keyword Planner. Export 'Download keyword ideas' as CSV and import it above; no Google Ads API access needed.")}</p>
      <p className="mt-2">{!data.hasTrends && t(language,
        "趋势热度来自 Google Trends。官方 API 目前是限量 Alpha，未获资格前只接受官方导出的 CSV —— 本面板不使用任何非官方抓取。",
        "Trend interest comes from Google Trends. Its official API is a limited alpha, so only official CSV exports are accepted; no unofficial scraping is used.")}</p>
    </div>}

    <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
      <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
        <h4 className="font-bold">{t(language, "机会清单", "Opportunities")}</h4>
        <p className="mt-1 text-sm text-[#64716e]">{t(language, "每条都注明命中哪条规则和支撑它的原始数字，不给黑盒结论。", "Every item names the rule it matched and the numbers behind it.")}</p>
      </div>
      {data.opportunities.length ? <div className="divide-y divide-[#e6e9e1]">{data.opportunities.map((item, position) => <div key={item.rule + item.keyword + position} className="px-4 py-4 md:px-6">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="rounded-full bg-[#0f4c45] px-2.5 py-0.5 text-[11px] font-bold text-white">{item.ruleLabel}</span>
          <span className="font-bold text-[#17211f]">{item.keyword}</span>
        </div>
        <p className="mt-2 text-sm text-[#41514d]">{item.action}</p>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">{item.evidence.map((entry) => <span key={entry.label} className="text-xs text-[#7a8582]">{entry.label}: <span className="font-black tabular-nums text-[#17211f]">{entry.value}</span></span>)}</div>
      </div>)}</div> : <p className="p-5 text-sm text-[#64716e]">{t(language, "暂无命中规则的机会。同步 GSC 或导入询盘后会自动出现。", "No opportunities matched yet.")}</p>}
    </article>

    {data.pageOpportunities.length > 0 && <article className="overflow-hidden rounded-2xl border border-[#e8d5a8] bg-[#fffdf7]">
      <div className="border-b border-[#efe2c4] px-3 py-5 md:px-6">
        <h4 className="font-bold">{t(language, "有流量但零询盘的页面", "Pages with traffic but no inquiries")}</h4>
        <p className="mt-1 text-sm text-[#7c6a45]">{t(language, "页面级规则：浏览量够，却一条询盘都没带来。", "Page-level rule: enough page views, zero inquiries.")}</p>
      </div>
      <div className="divide-y divide-[#efe2c4]">{data.pageOpportunities.map((item) => <div key={item.pageUrl} className="px-4 py-4 md:px-6">
        <p className="truncate font-mono text-xs font-semibold text-[#8a6d1f]" title={item.pageUrl}>{item.pageUrl}</p>
        <p className="mt-1 text-sm text-[#41514d]">{item.action}</p>
        <p className="mt-1 text-xs text-[#7a8582]">{t(language, "浏览量", "Page views")}: <span className="font-black tabular-nums text-[#17211f]">{item.pageViews}</span> · {t(language, "询盘", "Leads")}: <span className="font-black tabular-nums text-[#17211f]">{item.leads}</span></p>
      </div>)}</div>
    </article>}

    <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e6e9e1] px-3 py-5 md:px-6">
        <div>
          <h4 className="font-bold">{t(language, "布局矩阵", "Coverage matrix")}</h4>
          <p className="mt-1 text-sm text-[#64716e]">{t(language, "关键词 → 意图 → 目标国家 → 当前落地页 → 产品线 → 内容状态。点任意一行可编辑。", "Keyword to intent, country, current page, product line and content status. Click a row to edit.")}</p>
        </div>
        <div className="flex gap-1">{(["all", "covered", "weak", "missing"] as const).map((value) =>
          <button key={value} onClick={() => setFilter(value)} className={"rounded-lg px-3 py-1.5 text-xs font-bold " + (filter === value ? "bg-[#0f4c45] text-white" : "bg-[#f3f5ef] text-[#64716e]")}>{value === "all" ? t(language, "全部", "All") : statusLabel(value, language)}</button>)}
        </div>
      </div>
      {rows.length ? <div className="overflow-x-auto px-4 pb-4 pt-3 md:px-5 md:pb-5">
        <table className="w-full text-[13px] leading-6">
          <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]"><tr>
            <th className="px-2.5 py-4 text-left">{t(language, "关键词", "Keyword")}</th>
            <th className="w-24 px-2 py-4 text-left">{t(language, "意图", "Intent")}</th>
            <th className="px-2 py-4 text-left">{t(language, "当前落地页", "Current page")}</th>
            <th className="w-24 px-2 py-4 text-left">{t(language, "产品线", "Product line")}</th>
            <th style={{ textAlign: "right" }} className="w-20 px-2 py-4 text-right">{t(language, "展现", "Impr.")}</th>
            <th style={{ textAlign: "right" }} className="w-20 px-2 py-4 text-right">{t(language, "排名", "Pos.")}</th>
            <th style={{ textAlign: "right" }} className="w-24 px-2 py-4 text-right">{t(language, "月搜索量", "Volume")}</th>
            <th style={{ textAlign: "right" }} className="w-20 px-2 py-4 text-right">{t(language, "热度", "Interest")}</th>
            <th style={{ textAlign: "right" }} className="w-20 px-2 py-4 text-right">{t(language, "询盘", "Leads")}</th>
            <th className="w-24 px-2.5 py-4 text-left">{t(language, "状态", "Status")}</th>
          </tr></thead>
          <tbody className="divide-y divide-[#e6e9e1]">{rows.slice(0, 200).map((row) => <tr key={row.keyword} onClick={() => setEditing(row)} className="cursor-pointer hover:bg-[#f8faf5]">
            <td className="max-w-0 px-2.5 py-3"><span className="block truncate font-semibold text-[#17211f]" title={row.keyword}>{row.keyword}</span><span className="text-[10px] text-[#a9b2af]">{row.sources.join(" · ")}{row.manualStatus && t(language, " · 已人工确认", " · manual")}</span></td>
            <td className="px-2 py-3 text-[#41514d]">{intentLabel(row.intent, language)}</td>
            <td className="max-w-0 px-2 py-3">{row.targetPage ? <span className="block truncate font-mono text-[11px] text-[#0f4c45]" title={row.targetPage}>{row.targetPage.replace(/^https?:\/\/[^/]+/, "")}</span> : <span className="text-[#c3cac7]">—</span>}</td>
            <td className="px-2 py-3 text-[#41514d]">{row.productLine ?? "—"}</td>
            <td style={{ textAlign: "right" }} className="px-2 py-3 text-right tabular-nums text-[#41514d]">{row.impressions.toLocaleString()}</td>
            <td style={{ textAlign: "right" }} className="px-2 py-3 text-right tabular-nums text-[#17211f]">{row.position === null ? "—" : row.position.toFixed(1)}</td>
            <td style={{ textAlign: "right" }} className="px-2 py-3 text-right tabular-nums text-[#41514d]">{row.monthlySearches === null ? "—" : row.monthlySearches.toLocaleString()}</td>
            <td style={{ textAlign: "right" }} className="px-2 py-3 text-right tabular-nums text-[#41514d]">{row.interest === null ? "—" : row.interest}</td>
            <td style={{ textAlign: "right" }} className="px-2 py-3 text-right font-black tabular-nums text-[#0f4c45]">{row.leads || "—"}</td>
            <td className="px-2.5 py-3"><span className={"rounded-full px-2 py-0.5 text-[10px] font-bold " + statusStyle[row.contentStatus]}>{statusLabel(row.contentStatus, language)}</span></td>
          </tr>)}</tbody>
        </table>
        {rows.length > 200 && <p className="mt-3 text-xs text-[#a9b2af]">{t(language, "只显示前 200 行，共 " + rows.length + " 行。", "Showing the first 200 of " + rows.length + " rows.")}</p>}
      </div> : <p className="p-5 text-sm text-[#64716e]">{t(language, "关键词库为空。同步 Search Console 后会自动填充。", "Catalog is empty. Sync Search Console to fill it.")}</p>}
    </article>

    {editing && <div className="rounded-2xl border border-[#0f4c45] bg-[#fffefa] p-6">
      <div className="flex items-start justify-between">
        <div><p className="text-xs font-bold text-[#0f4c45]">{t(language, "编辑关键词布局", "Edit keyword")}</p><h4 className="mt-1 text-xl font-black">{editing.keyword}</h4></div>
        <button onClick={() => setEditing(null)} className="text-sm font-bold text-[#64716e] underline underline-offset-4">{t(language, "关闭", "Close")}</button>
      </div>
      <form className="mt-5 grid gap-4 md:grid-cols-2" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void saveEdit({
          intent: String(form.get("intent") ?? "") || null,
          targetCountry: String(form.get("targetCountry") ?? "") || null,
          targetPage: String(form.get("targetPage") ?? "") || null,
          productLine: String(form.get("productLine") ?? "") || null,
          contentStatus: String(form.get("contentStatus") ?? "") || null,
          notes: String(form.get("notes") ?? "") || null,
        });
      }}>
        <label className="block"><span className="mb-1 block text-xs font-bold">{t(language, "B2B 意图", "Intent")}</span>
          <select name="intent" defaultValue={editing.intent ?? ""} className="w-full rounded-lg border border-[#d4dcd2] bg-white px-3 py-2 outline-none focus:border-[#0f4c45]">
            <option value="">—</option>{INTENTS.map((value) => <option key={value} value={value}>{intentLabel(value, language)}</option>)}
          </select></label>
        <label className="block"><span className="mb-1 block text-xs font-bold">{t(language, "目标国家", "Target country")}</span>
          <input name="targetCountry" defaultValue={editing.targetCountry ?? ""} className="w-full rounded-lg border border-[#d4dcd2] bg-white px-3 py-2 outline-none focus:border-[#0f4c45]" /></label>
        <label className="block md:col-span-2"><span className="mb-1 block text-xs font-bold">{t(language, "目标落地页", "Target page")}</span>
          <input name="targetPage" defaultValue={editing.targetPage ?? ""} placeholder="https://..." className="w-full rounded-lg border border-[#d4dcd2] bg-white px-3 py-2 font-mono text-xs outline-none focus:border-[#0f4c45]" /></label>
        <label className="block"><span className="mb-1 block text-xs font-bold">{t(language, "产品线", "Product line")}</span>
          <input name="productLine" defaultValue={editing.productLine ?? ""} className="w-full rounded-lg border border-[#d4dcd2] bg-white px-3 py-2 outline-none focus:border-[#0f4c45]" /></label>
        <label className="block"><span className="mb-1 block text-xs font-bold">{t(language, "内容状态", "Content status")}</span>
          <select name="contentStatus" defaultValue={editing.contentStatus} className="w-full rounded-lg border border-[#d4dcd2] bg-white px-3 py-2 outline-none focus:border-[#0f4c45]">
            {(["covered", "weak", "missing"] as const).map((value) => <option key={value} value={value}>{statusLabel(value, language)}</option>)}
          </select></label>
        <label className="block md:col-span-2"><span className="mb-1 block text-xs font-bold">{t(language, "备注 / 推荐动作", "Notes")}</span>
          <textarea name="notes" defaultValue={editing.notes ?? ""} rows={2} className="w-full rounded-lg border border-[#d4dcd2] bg-white px-3 py-2 outline-none focus:border-[#0f4c45]" /></label>
        <div className="md:col-span-2"><button disabled={busy} type="submit" className="rounded-xl bg-[#0f4c45] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{t(language, "保存", "Save")}</button>
          <span className="ml-3 text-xs text-[#7a8582]">{t(language, "保存后这一行不再被自动规则覆盖。", "Saved rows are no longer overwritten by the automatic rules.")}</span></div>
      </form>
    </div>}
  </section>;
}
