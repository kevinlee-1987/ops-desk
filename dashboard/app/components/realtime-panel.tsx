"use client";
import { useCallback, useEffect, useState } from "react";
import type { RealtimeSnapshot } from "@/lib/types";

type Language = "zh" | "en";
type State = { realtime: RealtimeSnapshot | null; message: string; loading: boolean };

/** GA4 实时报表覆盖最近 30 分钟，30 秒轮询一次即可，不落库。 */
export function RealtimePanel({ siteId, language }: { siteId?: string; language: Language }) {
  const [state, setState] = useState<State>({ realtime: null, message: "", loading: true });

  const load = useCallback(async (id: string) => {
    try {
      const response = await fetch("/api/sites/" + encodeURIComponent(id) + "/realtime");
      const result = await response.json() as { realtime?: RealtimeSnapshot; message?: string };
      if (!response.ok || !result.realtime) {
        setState({ realtime: null, message: result.message ?? (language === "zh" ? "实时数据请求失败。" : "Realtime request failed."), loading: false });
        return;
      }
      setState({ realtime: result.realtime, message: "", loading: false });
    } catch {
      setState({ realtime: null, message: language === "zh" ? "实时数据请求失败。" : "Realtime request failed.", loading: false });
    }
  }, [language]);

  // 调用方用 key={siteId} 让本组件在切换站点时重新挂载，所以这里不需要在
  // effect 里重置 loading —— 也就不会触发级联渲染。
  useEffect(() => {
    if (!siteId) return;
    let cancelled = false;
    const tick = () => { if (!cancelled) void load(siteId); };
    const timer = window.setInterval(tick, 30 * 1000);
    queueMicrotask(tick);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [siteId, load]);

  const time = state.realtime ? new Date(state.realtime.fetchedAt).toLocaleTimeString() : "";
  return <article className="overflow-hidden rounded-2xl border border-[#dfe3da] bg-[#fffefa]">
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e6e9e1] px-3 py-5 md:px-6">
      <div>
        <h4 className="font-bold">{language === "zh" ? "实时用户" : "Realtime users"}</h4>
        <p className="mt-1 text-sm text-[#64716e]">{language === "zh" ? "GA4 最近 30 分钟，每 30 秒刷新一次，不写入本地数据库。" : "GA4 last 30 minutes, refreshed every 30 seconds and never stored locally."}</p>
      </div>
      {state.realtime && <span className="rounded-full bg-[#eef0ea] px-3 py-1 text-xs text-[#64716e]">{(language === "zh" ? "更新于 " : "Updated ") + time}</span>}
    </div>
    {state.realtime ? <div className="grid gap-5 p-4 md:p-6 xl:grid-cols-[200px_1fr_1fr]">
      <div className="rounded-xl bg-[#dcefbf] p-5">
        <p className="text-xs font-bold text-[#31523d]">{language === "zh" ? "当前在线" : "Active now"}</p>
        <p className="mt-2 text-4xl font-black tabular-nums text-[#123f3a]">{state.realtime.activeUsers.toLocaleString()}</p>
      </div>
      {([[language === "zh" ? "实时热门页面" : "Top pages", state.realtime.pages.map((row) => ({ label: row.path, value: row.activeUsers }))],
         [language === "zh" ? "实时国家" : "Top countries", state.realtime.countries.map((row) => ({ label: row.label, value: row.activeUsers }))]] as const).map(([title, rows]) =>
        <div key={String(title)}>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.11em] text-[#66736e]">{title}</p>
          {rows.length ? <table className="w-full table-fixed text-[13px] leading-6">
            <tbody className="divide-y divide-[#e6e9e1]">{rows.map((row) => <tr key={row.label}>
              <td className="max-w-0 py-2 pr-3"><span className="block truncate text-[#17211f]" title={row.label}>{row.label}</span></td>
              <td style={{ textAlign: "right" }} className="w-16 py-2 text-right font-black tabular-nums text-[#0f4c45]">{row.value.toLocaleString()}</td>
            </tr>)}</tbody>
          </table> : <p className="text-sm text-[#64716e]">{language === "zh" ? "当前没有在线用户。" : "Nobody online right now."}</p>}
        </div>)}
    </div> : <p className="p-5 text-sm text-[#64716e]">{state.loading ? (language === "zh" ? "正在读取实时数据..." : "Loading realtime data...") : state.message}</p>}
  </article>;
}
