"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FunnelBreakdown, FunnelSnapshot } from "@/lib/types";

type Language = "zh" | "en";
type Days = 7 | 28 | 90;

const label = (language: Language, zh: string, en: string) => language === "zh" ? zh : en;
const pct = (value: number) => Math.round(value * 1000) / 10 + "%";

function BreakdownTable({ title, note, rows, language }: { title: string; note: string; rows: FunnelBreakdown[]; language: Language }) {
  return <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
    <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
      <h4 className="font-bold">{title}</h4>
      <p className="mt-1 text-sm text-[#64716e]">{note}</p>
    </div>
    {rows.length ? <div className="overflow-x-auto px-4 pb-4 pt-3 md:px-5 md:pb-5">
      <table className="w-full table-fixed text-[13px] leading-6 md:text-[15px]">
        <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]"><tr>
          <th className="px-2.5 py-4 md:px-4 text-left">{label(language, "维度", "Dimension")}</th>
          <th style={{ textAlign: "right" }} className="w-20 px-2 py-4 text-right">{label(language, "询盘", "Leads")}</th>
          <th style={{ textAlign: "right" }} className="w-20 px-2 py-4 text-right">{label(language, "有效", "MQL")}</th>
          <th style={{ textAlign: "right" }} className="w-20 px-2 py-4 text-right">{label(language, "报价", "Quoted")}</th>
          <th style={{ textAlign: "right" }} className="w-20 px-2 py-4 text-right">{label(language, "订单", "Orders")}</th>
          <th style={{ textAlign: "right" }} className="w-24 px-3 py-4 md:px-6 text-right">{label(language, "赢单率", "Win rate")}</th>
        </tr></thead>
        <tbody className="divide-y divide-[#e6e9e1]">{rows.map((row) => <tr key={row.label} className={row.isUnknown ? "bg-[#faf3e7]" : "hover:bg-[#f8faf5]"}>
          <td className="max-w-0 px-2.5 py-4 md:px-4"><span className="block truncate font-semibold text-[#17211f]" title={row.label}>{row.label}{row.isUnknown && <span className="ml-2 rounded-full bg-[#f6e7c8] px-2 py-0.5 text-[10px] font-bold text-[#7c5615]">{label(language, "未归因", "UNATTRIBUTED")}</span>}</span></td>
          <td style={{ textAlign: "right" }} className="px-2 py-4 text-right font-black tabular-nums text-[#0f4c45]">{row.leads}</td>
          <td style={{ textAlign: "right" }} className="px-2 py-4 text-right tabular-nums text-[#41514d]">{row.qualified}</td>
          <td style={{ textAlign: "right" }} className="px-2 py-4 text-right tabular-nums text-[#41514d]">{row.quoted}</td>
          <td style={{ textAlign: "right" }} className="px-2 py-4 text-right font-black tabular-nums text-[#17211f]">{row.ordered}</td>
          <td style={{ textAlign: "right" }} className="px-3 py-4 md:px-6 text-right font-black tabular-nums text-[#17211f]">{row.leads ? pct(row.ordered / row.leads) : "—"}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="p-5 text-sm text-[#64716e]">{label(language, "该维度暂无数据。", "No data for this dimension yet.")}</p>}
  </article>;
}

export function FunnelPanel({ siteId, days, language }: { siteId?: string; days: Days; language: Language }) {
  const [funnel, setFunnel] = useState<FunnelSnapshot | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const leadFile = useRef<HTMLInputElement>(null);
  const orderFile = useRef<HTMLInputElement>(null);

  const load = useCallback(async (id: string, range: Days) => {
    try {
      const response = await fetch("/api/sites/" + encodeURIComponent(id) + "/funnel?days=" + range);
      const result = await response.json() as { funnel?: FunnelSnapshot };
      if (result.funnel) setFunnel(result.funnel);
    } catch {
      setNotice(label(language, "漏斗数据加载失败。", "Could not load funnel data."));
    }
  }, [language]);

  useEffect(() => {
    if (!siteId) return;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void load(siteId, days); });
    return () => { cancelled = true; };
  }, [siteId, days, load]);

  const upload = async (file: File, kind: "leads" | "orders") => {
    if (!siteId) return;
    setBusy(true);
    setNotice(label(language, "正在导入 " + file.name + "...", "Importing " + file.name + "..."));
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("kind", kind);
      const response = await fetch("/api/sites/" + encodeURIComponent(siteId) + "/import", { method: "POST", body });
      const result = await response.json() as { error?: string; total?: number; created?: number; updated?: number; failed?: number };
      setNotice(result.error ?? label(language,
        "导入完成：共 " + result.total + " 行，新增 " + result.created + "，更新 " + result.updated + "，失败 " + result.failed + "。",
        "Imported " + result.total + " rows: " + result.created + " new, " + result.updated + " updated, " + result.failed + " failed."));
      await load(siteId, days);
    } catch {
      setNotice(label(language, "导入请求失败。", "Import request failed."));
    } finally { setBusy(false); }
  };

  const pullReacho = async () => {
    if (!siteId) return;
    setBusy(true);
    setNotice(label(language, "正在从 ReachoAI 拉取报价与订单...", "Pulling quotes and orders from ReachoAI..."));
    try {
      const response = await fetch("/api/sites/" + encodeURIComponent(siteId) + "/reacho", { method: "POST" });
      const result = await response.json() as { message?: string };
      setNotice(result.message ?? "");
      await load(siteId, days);
    } catch {
      setNotice(label(language, "ReachoAI 拉取失败。", "ReachoAI pull failed."));
    } finally { setBusy(false); }
  };

  if (!funnel) return <p className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6 text-sm text-[#64716e]">{label(language, "正在加载漏斗数据...", "Loading funnel data...")}</p>;

  const widest = Math.max(...funnel.stages.map((stage) => stage.count), 1);
  return <section className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-bold text-[#0f4c45]">B2B FUNNEL</p>
        <h3 className="mt-2 text-2xl font-black">{label(language, "询盘、报价与订单漏斗", "Inquiry, quote and order funnel")}</h3>
        <p className="mt-2 text-sm text-[#64716e]">{label(language,
          "按询盘创建时间归入窗口 —— 每一层看的都是同一批询盘的推进结果，转化率才可比。",
          "Cohorted by lead creation date, so every stage follows the same set of leads.")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <input ref={leadFile} type="file" accept=".csv,text/csv" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, "leads"); event.target.value = ""; }} />
        <input ref={orderFile} type="file" accept=".csv,text/csv" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, "orders"); event.target.value = ""; }} />
        <button disabled={busy} onClick={() => leadFile.current?.click()} className="rounded-xl border border-[#0f4c45] px-4 py-2 text-sm font-bold text-[#0f4c45] disabled:opacity-50">{label(language, "导入询盘 CSV", "Import leads CSV")}</button>
        <button disabled={busy} onClick={() => orderFile.current?.click()} className="rounded-xl border border-[#0f4c45] px-4 py-2 text-sm font-bold text-[#0f4c45] disabled:opacity-50">{label(language, "导入订单 CSV", "Import orders CSV")}</button>
        <button disabled={busy} onClick={() => void pullReacho()} className="rounded-xl bg-[#0f4c45] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{label(language, "从 ReachoAI 拉取", "Pull from ReachoAI")}</button>
      </div>
    </div>
    {notice && <div className="rounded-xl border border-[#c7ed7d] bg-[#f7ffe8] px-4 py-3 text-sm text-[#31523d]">{notice}</div>}

    <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
      <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6">
        <h4 className="font-bold">{label(language, "漏斗", "Funnel")}</h4>
        <div className="mt-5 space-y-3">{funnel.stages.map((stage, index) => <div key={stage.key}>
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-bold text-[#17211f]">{language === "zh" ? stage.label : ["Leads", "Qualified", "Quoted", "Ordered"][index]}</span>
            <span className="tabular-nums text-[#64716e]"><span className="text-lg font-black text-[#123f3a]">{stage.count}</span>{index > 0 && <span className="ml-2">{label(language, "转化 ", "conv. ")}{pct(stage.rate)}</span>}</span>
          </div>
          <div className="mt-1 h-3 overflow-hidden rounded-full bg-[#eef0ea]"><div className="h-full rounded-full bg-[#0f4c45]" style={{ width: Math.max(2, (stage.count / widest) * 100) + "%" }} /></div>
        </div>)}</div>
        {funnel.previousInquiries > 0 && <p className="mt-5 text-sm text-[#64716e]">{label(language, "上一等长周期询盘：", "Prior period leads: ")}<span className="font-black text-[#17211f]">{funnel.previousInquiries}</span></p>}
      </article>

      <div className="space-y-5">
        <article className="rounded-2xl bg-[#dcefbf] p-6">
          <p className="text-sm font-bold text-[#31523d]">{label(language, "订单金额", "Order value")}</p>
          {funnel.amountByCurrency.length ? <div className="mt-3 space-y-2">{funnel.amountByCurrency.map((row) => <p key={row.currency} className="text-2xl font-black tabular-nums text-[#123f3a]">{row.amount.toLocaleString()} <span className="text-sm font-bold">{row.currency}</span><span className="ml-2 text-xs font-normal text-[#31523d]">{row.orders} {label(language, "笔", "orders")}</span></p>)}</div>
            : <p className="mt-3 text-sm text-[#31523d]">{label(language, "窗口内暂无订单。", "No orders in this window.")}</p>}
          <p className="mt-3 text-xs leading-5 text-[#31523d]">{label(language, "按币种分列，不做汇率换算 —— 面板不替业务凭空定汇率。", "Listed per currency; no FX conversion is invented here.")}</p>
        </article>

        <article className="rounded-2xl border border-[#e8d5a8] bg-[#fffdf7] p-6">
          <h4 className="font-bold">{label(language, "归因质量", "Attribution quality")}</h4>
          <div className="mt-4 space-y-2 text-sm text-[#7c6a45]">
            <p>{label(language, "未知来源询盘：", "Leads with unknown source: ")}<span className="font-black text-[#17211f]">{funnel.unknownChannelLeads}</span></p>
            <p>{label(language, "未连上询盘的订单：", "Orders not linked to a lead: ")}<span className="font-black text-[#17211f]">{funnel.unlinkedOrders}</span></p>
            <p>{label(language, "尚未首次响应：", "Awaiting first response: ")}<span className="font-black text-[#17211f]">{funnel.awaitingResponse}</span></p>
            <p>{label(language, "首次响应中位时长：", "Median first response: ")}<span className="font-black text-[#17211f]">{funnel.medianResponseHours === null ? "—" : Math.round(funnel.medianResponseHours * 10) / 10 + label(language, " 小时", "h")}</span></p>
          </div>
          <p className="mt-3 text-xs leading-5 text-[#7c6a45]">{label(language, "未知归因单独计数，不摊进任何已归因维度。", "Unknown attribution is counted separately and never spread across attributed rows.")}</p>
        </article>
      </div>
    </div>

    <div className="grid gap-5 xl:grid-cols-2">
      <BreakdownTable title={label(language, "按渠道", "By channel")} note={label(language, "归因优先级：UTM → 引荐来源 → 未知", "UTM, then referrer, then unknown")} rows={funnel.channels} language={language} />
      <BreakdownTable title={label(language, "按关键词", "By keyword")} note={label(language, "询盘自带的搜索词（表单/CSV 提供时）", "Search term carried on the lead, when supplied")} rows={funnel.keywords} language={language} />
      <BreakdownTable title={label(language, "按落地页", "By landing page")} note={label(language, "询盘提交时所在的页面", "The page the form was submitted from")} rows={funnel.landingPages} language={language} />
      <BreakdownTable title={label(language, "按国家", "By country")} note={label(language, "判断询盘是否来自目标市场", "Whether inquiries come from the target market")} rows={funnel.countries} language={language} />
      <BreakdownTable title={label(language, "按产品线", "By product line")} note={label(language, "哪条产品线在真正带来订单", "Which product line actually converts")} rows={funnel.productLines} language={language} />
      <BreakdownTable title={label(language, "按销售负责人", "By owner")} note={label(language, "各负责人的推进结果", "Progress by sales owner")} rows={funnel.owners} language={language} />
    </div>

    <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
      <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
        <h4 className="font-bold">{label(language, "导入记录", "Import history")}</h4>
        <p className="mt-1 text-sm text-[#64716e]">{label(language, "CSV、Webhook 与 ReachoAI 拉取都会留痕；失败行保留行号和原因。", "Every CSV, webhook and ReachoAI pull is recorded, with failed rows and reasons kept.")}</p>
      </div>
      {funnel.imports.length ? <div className="divide-y divide-[#e6e9e1]">{funnel.imports.map((run) => <div key={run.id} className="px-4 py-4 md:px-6">
        <p className="text-sm">
          <span className="font-bold text-[#41514d]">{run.kind}</span>
          {run.label && <span className="ml-2 font-mono text-xs text-[#89938f]">{run.label}</span>}
          <span className={"ml-2 font-bold " + (run.status === "failed" ? "text-[#b4522b]" : run.status === "partial" ? "text-[#7c5615]" : "text-[#31523d]")}>{run.status}</span>
          <span className="ml-2 tabular-nums text-[#64716e]">{run.totalRows} {label(language, "行 · 新增 ", "rows · ")}{run.createdRows}{label(language, " · 更新 ", " new · ")}{run.updatedRows}{run.failedRows > 0 && <span className="text-[#b4522b]">{label(language, " · 失败 ", " · failed ")}{run.failedRows}</span>}</span>
          <span className="ml-2 text-xs text-[#a9b2af]">{new Date(run.startedAt).toLocaleString()}</span>
        </p>
        {run.errors.length > 0 && <ul className="mt-2 space-y-1">{run.errors.map((error) => <li key={error.row} className="font-mono text-xs text-[#b4522b]">{label(language, "第 ", "row ")}{error.row}{label(language, " 行：", ": ")}{error.message}</li>)}</ul>}
      </div>)}</div> : <p className="p-5 text-sm text-[#64716e]">{label(language, "还没有任何导入记录。", "No imports yet.")}</p>}
    </article>
  </section>;
}
