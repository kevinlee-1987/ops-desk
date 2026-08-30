/**
 * 面板共用的三个格式化函数(2026-08-30 从 dashboard.tsx 抽出)。
 *
 * 拆分之前它们是 dashboard.tsx 顶部的模块级常量,拆出去的 section 各自要用,
 * 复制三份迟早对不上口径(尤其 percent 的涨跌配色和「环比」措辞)。
 */

import type { Language } from "@/lib/i18n";

/** 同步来源的显示名。ga4 / gsc 是固定英文品牌名,只有索引检查要翻译。 */
export function sourceLabel(source: string, language: Language): string {
  if (source === "ga4") return "GA4";
  if (source === "gsc") return "Search Console";
  return language === "zh" ? "索引检查" : "Index check";
}

/**
 * 相对时间。
 *
 * **只在站点管理页用**,而管理页不是首屏默认标签,所以 Date.now() 不会造成
 * hydration 不一致。挪到别处之前先想清楚这一条。
 */
export function timeAgo(iso: string | null, language: Language): string {
  if (!iso) return language === "zh" ? "进行中" : "running";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return language === "zh" ? minutes + " 分钟前" : minutes + "m ago";
  const hours = Math.round(minutes / 60);
  if (hours < 48) return language === "zh" ? hours + " 小时前" : hours + "h ago";
  return language === "zh" ? Math.round(hours / 24) + " 天前" : Math.round(hours / 24) + "d ago";
}

/** 环比涨跌。null 表示没有可比的上一周期 —— 返回 null 让调用方自己决定留白还是写「—」。 */
export function percent(change: number | null | undefined, language: Language) {
  if (change === null || change === undefined) return null;
  const up = change >= 0;
  return (
    <span className={"font-bold " + (up ? "text-[#31523d]" : "text-[#b4522b]")}>
      {(up ? "▲ +" : "▼ ") + Math.round(change * 1000) / 10 + "%"}
      <span className="ml-1 font-normal text-[#a9b2af]">{language === "zh" ? "环比" : "vs prior"}</span>
    </span>
  );
}
