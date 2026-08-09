"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ReferenceDot, Tooltip, XAxis, YAxis } from "recharts";
import type { DailyTrend, SeoBreakdown, TrafficBreakdown } from "@/lib/types";
import { getChannelLabel } from "@/lib/channel-label";

const colors = ["#0f4c45", "#78a868", "#c7ed7d", "#d8c59a", "#6d8795", "#d6815a"];
const shortDate = (date: string) => date.slice(5).replace("-", "/");

function MeasuredChart({ height, language, children }: { height: number; language: "zh" | "en"; children: (width: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.max(0, Math.floor(element.getBoundingClientRect().width)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <div ref={ref} style={{ height, minWidth: 0, width: "100%" }}>{width > 0 ? children(width) : <div className="flex h-full items-center justify-center text-sm text-[#71807b]">{language === "zh" ? "正在加载图表…" : "Loading chart…"}</div>}</div>;
}

export function TrafficCharts({ trend, sources, language, days }: { trend: DailyTrend[]; sources: TrafficBreakdown[]; language: "zh" | "en"; days: 7 | 28 | 90 }) {
  const chart = trend.map((row) => ({ ...row, date: shortDate(row.date) }));
  const source = sources.map((row, index) => ({ name: getChannelLabel(row.label, language), value: row.sessions, color: colors[index % colors.length] }));
  // 疑似机器人日在线上打一个空心红点。数据本身照常画 —— 标注它，而不是替读者把它抹掉。
  const suspect = chart.filter((row) => row.suspect);

  return <div className="grid gap-5 xl:grid-cols-[1.65fr_1fr]">
    <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-5">
      <div className="mb-4"><h4 className="font-bold">{language === "zh" ? "28 天流量趋势" : days + "-day traffic trend"}</h4><p className="mt-1 text-sm text-[#64716e]">{language === "zh" ? "用户与自然搜索点击按日变化" : "Daily users and organic clicks"}</p>
        {suspect.length > 0 && <p className="mt-1 text-sm font-semibold text-[#c0442e]">{language === "zh"
          ? "红圈标出的 " + suspect.length + " 天是疑似机器人流量（" + suspect.map((row) => row.date).join("、") + "），不要按真实流量读。"
          : suspect.length + " circled day(s) look like bot traffic (" + suspect.map((row) => row.date).join(", ") + ") — not real visitors."}</p>}
      </div>
      <MeasuredChart height={288} language={language}>{(width) => <AreaChart width={width} height={288} data={chart} margin={{ top: 12, right: 8, left: -18, bottom: 0 }}>
        <defs><linearGradient id="users-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#0f4c45" stopOpacity={0.35}/><stop offset="100%" stopColor="#0f4c45" stopOpacity={0}/></linearGradient></defs>
        <CartesianGrid vertical={false} stroke="#e7e9e2"/><XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={30} tick={{ fontSize: 11, fill: "#71807b" }}/><YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#71807b" }}/><Tooltip contentStyle={{ border: "1px solid #dfe3da", borderRadius: 12, boxShadow: "0 12px 30px rgba(15,76,69,.10)" }}/><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }}/><Area type="monotone" dataKey="users" name={language === "zh" ? "用户" : "Users"} stroke="#0f4c45" strokeWidth={2.5} fill="url(#users-fill)"/><Area type="monotone" dataKey="clicks" name={language === "zh" ? "自然点击" : "Organic clicks"} stroke="#bd7d2f" strokeWidth={2} fill="transparent"/>
        {suspect.map((row) => <ReferenceDot key={row.date} x={row.date} y={row.users} r={6} fill="none" stroke="#c0442e" strokeWidth={2} ifOverflow="extendDomain"/>)}
      </AreaChart>}</MeasuredChart>
    </article>
    <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-5">
      <div className="mb-2"><h4 className="font-bold">{language === "zh" ? "渠道会话占比" : "Channel share"}</h4><p className="mt-1 text-sm text-[#64716e]">{language === "zh" ? "按近 28 天会话" : "Sessions in the last " + days + " days"}</p></div>
      <MeasuredChart height={208} language={language}>{(width) => <PieChart width={width} height={208}><Pie data={source} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={52} outerRadius={77} paddingAngle={3}>{source.map((row) => <Cell key={row.name} fill={row.color}/>)}</Pie><Tooltip formatter={(value) => [Number(value).toLocaleString(), language === "zh" ? "会话" : "sessions"]}/></PieChart>}</MeasuredChart>
      <div className="space-y-2">{source.slice(0, 5).map((row) => <div key={row.name} className="flex items-center justify-between text-sm"><span className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color }}/><span className="truncate">{row.name}</span></span><b>{row.value.toLocaleString()}</b></div>)}</div>
    </article>
  </div>;
}

export function SeoChart({ keywords, language, days }: { keywords: SeoBreakdown[]; language: "zh" | "en"; days: 7 | 28 | 90 }) {
  const data = keywords.slice(0, 8).map((row) => ({ name: row.label.length > 18 ? `${row.label.slice(0, 18)}...` : row.label, clicks: row.clicks, impressions: row.impressions }));
  return <article className="rounded-2xl border border-[#dfe3da] bg-[#fffefa] p-5"><div className="mb-4"><h4 className="font-bold">{language === "zh" ? "关键词曝光与点击" : "Keyword visibility and clicks"}</h4><p className="mt-1 text-sm text-[#64716e]">{language === "zh" ? "前 8 个关键词的 Search Console 统计" : "Top eight keywords in the selected " + days + "-day window"}</p></div><MeasuredChart height={288} language={language}>{(width) => <BarChart width={width} height={288} data={data} layout="vertical" margin={{ top: 0, right: 10, left: 28, bottom: 0 }}><CartesianGrid horizontal={false} stroke="#e7e9e2"/><XAxis type="number" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#71807b" }}/><YAxis dataKey="name" type="category" width={118} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#41514d" }}/><Tooltip contentStyle={{ border: "1px solid #dfe3da", borderRadius: 12, boxShadow: "0 12px 30px rgba(15,76,69,.10)" }}/><Legend iconType="circle" wrapperStyle={{ fontSize: 12 }}/><Bar dataKey="impressions" name={language === "zh" ? "展示" : "Impressions"} fill="#0f4c45" radius={[0, 6, 6, 0]}/><Bar dataKey="clicks" name={language === "zh" ? "点击" : "Clicks"} fill="#c7ed7d" radius={[0, 6, 6, 0]}/></BarChart>}</MeasuredChart></article>;
}
