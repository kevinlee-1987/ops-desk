"use client";
import { useEffect, useState } from "react";

export type SessionInfo = {
  mode: "single" | "reacho";
  session: { tenantName: string; tenantSlug: string; email: string; name: string | null; role: string } | null;
  googleServiceAccount: string | null;
  reacho: { authorized: boolean; everAuthorized: boolean } | null;
};

/**
 * 会话信息 —— 侧栏标题、账号卡、Google 引导三处都要用。
 *
 * 把 fetch 的 promise 缓存在模块级：三个组件各自 useEffect 的话就是三个请求，
 * 拿的还是同一份数据。这里只发一次，后到的直接搭上同一个 promise。
 *
 * 不做失效/重取：这份信息在一次会话里不会变（租户名、服务账号邮箱都是静态的），
 * 授权状态变了也要重新登录，那时整页都重载了。
 */
let pending: Promise<SessionInfo | null> | null = null;

function load(): Promise<SessionInfo | null> {
  if (pending === null) {
    pending = fetch("/api/auth/session")
      .then((response) => (response.ok ? (response.json() as Promise<SessionInfo>) : null))
      .catch(() => null);
  }
  return pending;
}

export function useSessionInfo(): SessionInfo | null {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  useEffect(() => {
    let cancelled = false;
    void load().then((value) => { if (!cancelled) setInfo(value); });
    return () => { cancelled = true; };
  }, []);
  return info;
}
