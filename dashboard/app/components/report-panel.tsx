"use client";
import { useCallback, useEffect, useState } from "react";
import type { WeeklyReport } from "@/lib/types";

type Language = "zh" | "en";
const t = (language: Language, zh: string, en: string) => language === "zh" ? zh : en;
const pct = (value: number | null) => value === null ? "—" : (value >= 0 ? "+" : "") + Math.round(value * 1000) / 10 + "%";
const priorityStyle: Record<string, string> = { high: "bg-[#f5d9cf] text-[#8a3b1c]", medium: "bg-[#f6e7c8] text-[#7c5615]", low: "bg-[#eef0ea] text-[#64716e]" };

export function ReportPanel({ siteId, language }: { siteId?: string; language: Language }) {
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [weeks, setWeeks] = useState<1 | 2 | 4>(1);
  const [notice, setNotice] = useState("");
  const [showRaw, setShowRaw] = useState(false);

  const load = useCallback(async (id: string, range: 1 | 2 | 4) => {
    try {
      const response = await fetch("/api/sites/" + encodeURIComponent(id) + "/report?weeks=" + range);
      const result = await response.json() as { report?: WeeklyReport };
      if (result.report) setReport(result.report);
    } catch {
      setNotice(t(language, "周报生成失败。", "Could not generate the report."));
    }
  }, [language]);

  useEffect(() => {
    if (!siteId) return;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void load(siteId, weeks); });
    return () => { cancelled = true; };
  }, [siteId, weeks, load]);

  const copy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.markdown);
      setNotice(t(language, "完整周报已复制为 Markdown。", "Full report copied as Markdown."));
    } catch {
      setShowRaw(true);
      setNotice(t(language, "浏览器拒绝了剪贴板访问，已在下方展开全文供手动复制。", "Clipboard was blocked; the full text is shown below instead."));
    }
  };

  if (!report) return <p className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6 text-sm text-[#64716e]">{t(language, "正在生成周报...", "Generating report...")}</p>;

  return <section className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-bold text-[#0f4c45]">RULE-BASED REPORT</p>
        <h3 className="mt-2 text-2xl font-black">{report.siteName} {t(language, "运营周报", "operations report")}</h3>
        <p className="mt-2 text-sm text-[#64716e]">{report.periodStart} ~ {report.periodEnd}{t(language, "（对比 ", " (vs ")}{report.previousStart} ~ {report.previousEnd}{t(language, "）", ")")}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <select aria-label={t(language, "周期", "Period")} value={weeks} onChange={(event) => setWeeks(Number(event.target.value) as 1 | 2 | 4)} className="rounded-xl border border-[#cfd8cc] bg-white px-3 py-2 text-sm font-bold text-[#0f4c45] outline-none focus:border-[#0f4c45]">
          <option value={1}>{t(language, "近 1 周", "Last week")}</option>
          <option value={2}>{t(language, "近 2 周", "Last 2 weeks")}</option>
          <option value={4}>{t(language, "近 4 周", "Last 4 weeks")}</option>
        </select>
        <button onClick={() => void copy()} className="rounded-xl bg-[#0f4c45] px-4 py-2 text-sm font-bold text-white">{t(language, "复制为 Markdown", "Copy as Markdown")}</button>
      </div>
    </div>
    {notice && <div className="rounded-xl border border-[#c7ed7d] bg-[#f7ffe8] px-4 py-3 text-sm text-[#31523d]">{notice}</div>}

    <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
      <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6"><h4 className="font-bold">{t(language, "核心指标", "Key metrics")}</h4></div>
      <div className="overflow-x-auto px-4 pb-4 pt-3 md:px-5 md:pb-5">
        <table className="w-full text-[13px] leading-6 md:text-[15px]">
          <thead className="border-b border-[#d8ddd4] bg-[#f3f5ef] text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]"><tr>
            <th className="px-2.5 py-4 md:px-4 text-left">{t(language, "指标", "Metric")}</th>
            <th style={{ textAlign: "right" }} className="px-2.5 py-4 md:px-4 text-right">{t(language, "本期", "Current")}</th>
            <th style={{ textAlign: "right" }} className="px-2.5 py-4 md:px-4 text-right">{t(language, "上期", "Prior")}</th>
            <th style={{ textAlign: "right" }} className="px-3 py-4 md:px-6 text-right">{t(language, "变化", "Change")}</th>
          </tr></thead>
          <tbody className="divide-y divide-[#e6e9e1]">
            {report.metrics.map((row) => <tr key={row.label} className="hover:bg-[#f8faf5]">
              <td className="px-2.5 py-3 md:px-4 font-semibold text-[#17211f]">{row.label}</td>
              <td style={{ textAlign: "right" }} className="px-2.5 py-3 md:px-4 text-right font-black tabular-nums text-[#0f4c45]">{row.current.toLocaleString()}{row.unit ? " " + row.unit : ""}</td>
              <td style={{ textAlign: "right" }} className="px-2.5 py-3 md:px-4 text-right tabular-nums text-[#64716e]">{row.previous.toLocaleString()}{row.unit ? " " + row.unit : ""}</td>
              <td style={{ textAlign: "right" }} className={"px-3 py-3 md:px-6 text-right font-black tabular-nums " + (row.delta === null ? "text-[#a9b2af]" : row.delta >= 0 ? "text-[#31523d]" : "text-[#b4522b]")}>{pct(row.delta)}</td>
            </tr>)}
            <tr className="hover:bg-[#f8faf5]">
              <td className="px-2.5 py-3 md:px-4 font-semibold text-[#17211f]">{t(language, "平均排名", "Avg. position")}</td>
              <td style={{ textAlign: "right" }} className="px-2.5 py-3 md:px-4 text-right font-black tabular-nums text-[#0f4c45]">{report.position ? report.position.toFixed(1) : "—"}</td>
              <td style={{ textAlign: "right" }} className="px-2.5 py-3 md:px-4 text-right tabular-nums text-[#64716e]">{report.previousPosition ? report.previousPosition.toFixed(1) : "—"}</td>
              <td style={{ textAlign: "right" }} className={"px-3 py-3 md:px-6 text-right font-black tabular-nums " + (report.position && report.previousPosition ? (report.position < report.previousPosition ? "text-[#31523d]" : "text-[#b4522b]") : "text-[#a9b2af]")}>
                {report.position && report.previousPosition ? (report.position < report.previousPosition ? t(language, "上升 ", "up ") + (report.previousPosition - report.position).toFixed(1) : t(language, "下降 ", "down ") + (report.position - report.previousPosition).toFixed(1)) : "—"}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>

    {report.whatHappened.map((section) => <article key={section.title} className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6">
      <h4 className="font-bold">{section.title}</h4>
      <ul className="mt-3 space-y-2">{section.items.map((item, index) => <li key={index} className="flex gap-2 text-sm text-[#41514d]"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0f4c45]" />{item}</li>)}</ul>
    </article>)}

    <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
      <div className="border-b border-[#e6e9e1] px-3 py-5 md:px-6">
        <h4 className="font-bold">{t(language, "待办", "To do")}</h4>
        <p className="mt-1 text-sm text-[#64716e]">{t(language, "首次响应目标 " + report.slaHours + " 小时，可在站点管理里调整。", "First-response target is " + report.slaHours + "h, adjustable in site management.")}</p>
      </div>
      {report.todos.length ? <div className="divide-y divide-[#e6e9e1]">{report.todos.map((todo, index) => <div key={index} className="flex flex-wrap items-baseline gap-2 px-4 py-3 md:px-6">
        <span className={"rounded-full px-2 py-0.5 text-[10px] font-bold " + (priorityStyle[todo.priority] ?? priorityStyle.low)}>{todo.priority === "high" ? t(language, "高", "High") : todo.priority === "medium" ? t(language, "中", "Med") : t(language, "低", "Low")}</span>
        <span className="font-semibold text-[#17211f]">{todo.text}</span>
        <span className="text-xs text-[#7a8582]">{todo.evidence}</span>
      </div>)}</div> : <p className="p-5 text-sm text-[#64716e]">{t(language, "本周期没有触发任何规则的待办。", "No rule-triggered items this period.")}</p>}
    </article>

    <article className="rounded-2xl border border-[#e8d5a8] bg-[#fffdf7] p-6">
      <h4 className="font-bold">{t(language, "数据完整性", "Data completeness")}</h4>
      <ul className="mt-3 space-y-1.5">{report.dataQuality.map((item, index) => <li key={index} className="text-sm text-[#7c6a45]">· {item}</li>)}</ul>
      <p className="mt-4 text-xs leading-5 text-[#7c6a45]">{t(language,
        "本周报由固定规则生成，未使用任何模型推断。每条结论后的括号即为它使用的原始数字。",
        "Generated from fixed rules with no model inference. The figures in brackets are the raw numbers behind each statement.")}</p>
    </article>

    {showRaw && <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-6">
      <h4 className="mb-3 font-bold">Markdown</h4>
      <textarea readOnly value={report.markdown} rows={20} className="w-full rounded-xl border border-[#d4dcd2] bg-[#fafbf8] p-4 font-mono text-xs leading-5" />
    </article>}
  </section>;
}
