"use client";
import { useEffect, useState } from "react";

type Language = "zh" | "en";
const t = (language: Language, zh: string, en: string) => (language === "zh" ? zh : en);

export type SessionInfo = {
  mode: "single" | "reacho";
  session: { tenantName: string; tenantSlug: string; email: string; name: string | null; role: string } | null;
  googleServiceAccount: string | null;
  reacho: { authorized: boolean; everAuthorized: boolean } | null;
};

/** 侧栏底部这块卡片。single 模式沿用原来的「仅限本机」说明，多租户则换成账号信息。 */
export function AccountBar({ language, localLabel, localNote }: {
  language: Language; localLabel: string; localNote: string;
}) {
  const [info, setInfo] = useState<SessionInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/auth/session")
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => { if (!cancelled) setInfo(value as SessionInfo | null); })
      .catch(() => { /* 侧栏信息拿不到不该影响面板本身 */ });
    return () => { cancelled = true; };
  }, []);

  const card = "mt-12 rounded-2xl border border-white/15 p-4 text-xs leading-5 text-[#d8e2d7]";

  // 还没拿到结果、或单人模式：维持原样，不要闪一下再换。
  if (info === null || info.mode !== "reacho" || info.session === null) {
    return <div className={card}>
      <span className="mb-2 inline-block rounded-full bg-[#c7ed7d] px-2 py-0.5 font-bold text-[#123f3a]">{localLabel}</span>
      <br />{localNote}
    </div>;
  }

  const { session, reacho } = info;
  return <div className={card}>
    <span className="mb-2 inline-block rounded-full bg-[#c7ed7d] px-2 py-0.5 font-bold text-[#123f3a]">
      {t(language, "已登录", "SIGNED IN")}
    </span>
    <p className="mt-1 font-bold text-white">{session.tenantName}</p>
    <p className="mt-0.5 break-all">{session.email}</p>

    {/* 授权失效时界面必须自己说出来。它只影响后台同步 —— 登录会话照常有效，
        不提示的话使用者会一直以为数据是新的。 */}
    {reacho !== null && !reacho.authorized && <p className="mt-3 rounded-lg bg-[#f7d9c9] px-2.5 py-2 text-[#8a3b1c]">
      {reacho.everAuthorized
        ? t(language, "Reacho 授权已失效，询盘已停止同步。请重新登录一次。", "Reacho authorization has lapsed; lead sync has stopped. Please sign in again.")
        : t(language, "尚未授权访问 Reacho，询盘不会同步。", "Reacho access not yet granted; leads will not sync.")}
    </p>}

    <form action="/api/auth/logout" method="post" className="mt-3">
      <button type="submit" className="w-full rounded-lg border border-white/25 px-3 py-2 font-bold text-white hover:bg-white/10">
        {t(language, "退出登录", "Sign out")}
      </button>
    </form>
  </div>;
}
