"use client";
/**
 * 面板外壳:侧边导航 + 顶栏 + 通知条。内容由路由决定,这里只提供壳和共享状态。
 *
 * 2026-08-30 由 dashboard.tsx 改造而来。原来八个标签靠一个 `active` 字符串
 * useState 切换,而且拿**翻译后的中文标签**做相等比较(`active === zh.overview`)——
 * 所以切一次语言必须把 active 重置回总览,否则比较全部落空、内容区一片空白。
 * 改成真实路由之后:
 *   - 每个标签有自己的 URL,可收藏、可后退、可直接分享给同事;
 *   - 语言不再影响「你在哪一页」,切语言留在原地(这是修掉上面那个耦合的直接结果);
 *   - 「站点配置」不再是一个假标签,它是 /manage 下的一个子视图。
 *
 * 共享状态(snapshot / 语言 / 时间窗 / 当前站点)放在这里而不是各页面各存一份:
 * 它们跨标签必须一致,而且 snapshot 是一次 34KB 聚合查询的结果,不能每切一个标签
 * 重拉一遍。壳在路由切换时不重挂载,所以这些状态天然活着。
 */
import { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { DashboardSnapshot, Site } from "@/lib/types";
import { dict, type Dict, type Language } from "@/lib/i18n";
import { AccountBar } from "@/app/components/account-bar";
import { WorkspaceHeader } from "@/app/components/workspace-header";

/** 导航项。href 是稳定的英文路径,label 才跟着语言走 —— URL 不该随语言变。 */
export const DESK_NAV = [
  { href: "/", key: "overview" },
  { href: "/detail", key: "detail" },
  { href: "/seo", key: "seo" },
  { href: "/keywords", key: "keywords" },
  { href: "/funnel", key: "funnel" },
  { href: "/report", key: "report" },
  { href: "/ai", key: "ai" },
  { href: "/manage", key: "manage" },
] as const satisfies ReadonlyArray<{ href: string; key: keyof Dict }>;

/** 带时间范围选择器的页面。总览和站点管理没有时间窗概念,显示了反而误导。 */
const RANGE_PATHS = new Set(["/detail", "/seo", "/keywords", "/funnel", "/ai"]);

type DeskValue = {
  snapshot: DashboardSnapshot;
  language: Language;
  t: Dict;
  rangeDays: 7 | 28 | 90;
  selectedSite: Site | undefined;
  syncing: boolean;
  /** 选站:换 id 之外还要立刻拉这个站的数据,两件事必须一起做。 */
  selectSite: (siteId: string) => void;
  sync: (site: Site) => void;
  configure: (site: Site) => void;
  addSite: (fields: {
    name: string;
    domain: string;
    ga4PropertyId: string;
    gscSiteUrl: string;
  }) => Promise<boolean>;
  editingSite: Site | null;
  closeEditor: () => void;
  onSiteSaved: (next: Site) => void;
  onSiteDeleted: (siteId: string) => void;
  go: (key: "overview" | "detail" | "seo" | "manage") => void;
};

const DeskContext = createContext<DeskValue | null>(null);

/** 页面组件用它取共享状态。壳之外调用会直接抛 —— 静默返回 undefined 更难查。 */
export function useDesk(): DeskValue {
  const value = useContext(DeskContext);
  if (value === null) throw new Error("useDesk 必须在 DeskShell 内部使用");
  return value;
}

export function DeskShell({
  initialSnapshot,
  children,
}: {
  initialSnapshot: DashboardSnapshot;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [language, setLanguage] = useState<Language>("zh");
  const [notice, setNotice] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [rangeDays, setRangeDays] = useState<7 | 28 | 90>(28);
  const [selectedSiteId, setSelectedSiteId] = useState(initialSnapshot.sites[0]?.id ?? "");
  const [editingSite, setEditingSite] = useState<Site | null>(null);
  const t = dict(language);
  const onOverview = pathname === "/";
  /** 顶栏大标题:总览用那句 slogan,其余页面用导航项自己的名字。 */
  const pageTitle = t[DESK_NAV.find((item) => item.href === pathname)?.key ?? "overview"];
  const selectedSite = snapshot.sites.find((site) => site.id === selectedSiteId) ?? snapshot.sites[0];
  const rangeLabel = (days: 7 | 28 | 90) =>
    language === "zh" ? "过去 " + days + " 天" : "Last " + days + " days";

  const loadSite = async (siteId: string, days: 7 | 28 | 90 = rangeDays) => {
    try {
      const response = await fetch("/api/sites?siteId=" + encodeURIComponent(siteId) + "&days=" + days);
      const result = (await response.json()) as { snapshot?: DashboardSnapshot; error?: string };
      if (!response.ok || !result.snapshot) {
        setNotice(result.error ?? t.error);
        return;
      }
      setSnapshot(result.snapshot);
    } catch {
      setNotice(language === "zh" ? "站点数据加载失败。" : "Could not load site data.");
    }
  };

  useEffect(() => {
    if (!selectedSiteId) return;
    const timer = window.setInterval(
      () => {
        void loadSite(selectedSiteId);
      },
      5 * 60 * 1000,
    );
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSiteId, rangeDays]);

  const selectSite = (siteId: string) => {
    setSelectedSiteId(siteId);
    void loadSite(siteId);
  };

  const go = (key: "overview" | "detail" | "seo" | "manage") => {
    const item = DESK_NAV.find((entry) => entry.key === key);
    if (item) router.push(item.href);
  };

  const configure = (site: Site) => {
    setEditingSite(site);
    router.push("/manage");
  };

  const addSite = async (fields: {
    name: string;
    domain: string;
    ga4PropertyId: string;
    gscSiteUrl: string;
  }): Promise<boolean> => {
    const response = await fetch("/api/sites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields),
    });
    const result = (await response.json()) as { site?: Site; error?: string };
    if (!response.ok || !result.site) {
      setNotice(result.error ?? t.error);
      return false;
    }
    const created = result.site;
    setSnapshot((current) => ({ ...current, sites: [...current.sites, created] }));
    setNotice(t.saved);
    return true;
  };

  const sync = async (site: Site) => {
    if (syncing) return;
    setSyncing(true);
    setNotice(language === "zh" ? "正在同步 GA4 与 Search Console..." : "Syncing GA4 and Search Console...");
    try {
      const response = await fetch("/api/sites/" + site.id + "/sync", { method: "POST" });
      const result = (await response.json()) as { message?: string; snapshot?: DashboardSnapshot };
      if (result.snapshot && site.id === selectedSite?.id) setSnapshot(result.snapshot);
      setNotice(result.message ?? t.error);
    } catch {
      setNotice(language === "zh" ? "同步请求失败，请重试。" : "Sync request failed. Please retry.");
    } finally {
      setSyncing(false);
    }
  };

  const syncAll = async () => {
    if (syncing || !snapshot.sites.length) return;
    setSyncing(true);
    const results: string[] = [];
    try {
      for (const site of snapshot.sites) {
        setNotice(
          (language === "zh" ? "正在同步 " : "Syncing ") +
            site.name +
            "（" +
            (results.length + 1) +
            "/" +
            snapshot.sites.length +
            "）...",
        );
        try {
          const response = await fetch("/api/sites/" + site.id + "/sync", { method: "POST" });
          const result = (await response.json()) as { message?: string; snapshot?: DashboardSnapshot };
          if (result.snapshot && site.id === selectedSite?.id) setSnapshot(result.snapshot);
          results.push(site.name + "：" + (result.message ?? t.error));
        } catch {
          results.push(site.name + "：" + (language === "zh" ? "同步请求失败" : "sync request failed"));
        }
      }
      setNotice(results.join(" ‖ "));
    } finally {
      setSyncing(false);
    }
  };

  const value: DeskValue = {
    snapshot,
    language,
    t,
    rangeDays,
    selectedSite,
    syncing,
    selectSite,
    sync,
    configure,
    addSite,
    editingSite,
    closeEditor: () => setEditingSite(null),
    onSiteSaved: (next) => {
      setSnapshot((current) => ({
        ...current,
        sites: current.sites.map((item) => (item.id === next.id ? next : item)),
      }));
      setEditingSite(next);
    },
    onSiteDeleted: (siteId) => {
      setSnapshot((current) => ({
        ...current,
        sites: current.sites.filter((item) => item.id !== siteId),
      }));
      setEditingSite(null);
      setNotice(language === "zh" ? "站点及其全部数据已删除。" : "The site and all of its data were deleted.");
      if (selectedSiteId === siteId) {
        const remaining = snapshot.sites.find((item) => item.id !== siteId);
        if (remaining) selectSite(remaining.id);
      }
    },
    go,
  };

  return (
    <main className="min-h-screen p-4 md:p-7">
      <section className="mx-auto grid max-w-[1440px] gap-5 lg:grid-cols-[230px_1fr]">
        <aside className="rounded-[28px] bg-[#123f3a] p-5 text-[#f5f8ef] lg:min-h-[calc(100vh-56px)]">
          <WorkspaceHeader language={language} />
          <nav className="space-y-2">
            {DESK_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={
                  "block w-full rounded-xl px-4 py-3 text-left text-sm transition " +
                  (pathname === item.href
                    ? "bg-white font-bold text-[#123f3a]"
                    : "text-[#d8e2d7] hover:bg-white/10")
                }
              >
                {t[item.key]}
              </Link>
            ))}
          </nav>
          <AccountBar language={language} localLabel={t.local} localNote={t.localNote} />
        </aside>
        <div className="min-w-0">
          <header className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="mb-1 text-sm font-semibold text-[#0f4c45]">
                {onOverview ? (selectedSite?.name ?? "PORTFOLIO OVERVIEW") : "WORKSPACE"}
              </p>
              <h2 className="text-3xl font-black tracking-tight">{onOverview ? t.title : pageTitle}</h2>
              <p className="mt-2 text-sm text-[#64716e]">{t.window} / Asia-Shanghai</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label={language === "zh" ? "选择站点" : "Select site"}
                value={selectedSite?.id ?? ""}
                onChange={(event) => selectSite(event.target.value)}
                className="min-w-40 rounded-xl border border-[#cfd8cc] bg-white px-3 py-2 text-sm font-bold text-[#0f4c45] outline-none focus:border-[#0f4c45]"
              >
                {snapshot.sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name} - {site.domain}
                  </option>
                ))}
              </select>
              {RANGE_PATHS.has(pathname) && (
                <select
                  aria-label={language === "zh" ? "时间范围" : "Date range"}
                  value={rangeDays}
                  onChange={(event) => {
                    const days = Number(event.target.value) as 7 | 28 | 90;
                    setRangeDays(days);
                    if (selectedSiteId) void loadSite(selectedSiteId, days);
                  }}
                  className="rounded-xl border border-[#cfd8cc] bg-white px-3 py-2 text-sm font-bold text-[#0f4c45] outline-none focus:border-[#0f4c45]"
                >
                  {([7, 28, 90] as const).map((days) => (
                    <option key={days} value={days}>
                      {rangeLabel(days)}
                    </option>
                  ))}
                </select>
              )}
              <button
                onClick={() => setLanguage("zh")}
                className={
                  "rounded-xl px-3 py-2 text-sm font-bold " +
                  (language === "zh" ? "bg-[#dcefbf] text-[#31523d]" : "bg-white text-[#64716e]")
                }
              >
                中文
              </button>
              <button
                onClick={() => setLanguage("en")}
                className={
                  "rounded-xl px-3 py-2 text-sm font-bold " +
                  (language === "en" ? "bg-[#dcefbf] text-[#31523d]" : "bg-white text-[#64716e]")
                }
              >
                EN
              </button>
              {snapshot.sites.length > 1 && (
                <button
                  disabled={syncing}
                  onClick={syncAll}
                  className="rounded-xl border border-[#0f4c45] bg-white px-4 py-3 text-sm font-bold text-[#0f4c45] disabled:cursor-wait disabled:opacity-60"
                >
                  {t.syncAll}
                </button>
              )}
              <button
                disabled={syncing || !selectedSite}
                onClick={() => selectedSite && sync(selectedSite)}
                className="rounded-xl bg-[#0f4c45] px-4 py-3 text-sm font-bold text-white disabled:cursor-wait disabled:opacity-60"
              >
                {syncing ? (language === "zh" ? "同步中..." : "Syncing...") : t.sync}
              </button>
            </div>
          </header>
          {notice && (
            <div className="mb-5 rounded-xl border border-[#c7ed7d] bg-[#f7ffe8] px-4 py-3 text-sm text-[#31523d]">
              {notice}
            </div>
          )}
          <DeskContext.Provider value={value}>{children}</DeskContext.Provider>
        </div>
      </section>
    </main>
  );
}
