import "server-only";
import { readFileSync } from "node:fs";

/**
 * 服务账号邮箱 —— 要告诉租户「把这个地址加成你 GA4 属性和 Search Console 属性的 reader」。
 *
 * 多租户下 Google 凭证仍然是全局一份(我们自己的服务账号),不是每租户一套:
 * GA4 与 Search Console 都是 sensitive scope,做每租户 OAuth 要过 Google 应用审核,
 * 通常几周。让租户反过来授权我们的服务账号，今天就能用，代价是每个站点要人工授权一次。
 *
 * 所以这个邮箱是租户唯一需要知道的东西，必须能在界面上原样复制 —— 让他去猜、
 * 或者让他看到一句「请配置本地 Google 凭证」，是这条路线上最容易卡住人的地方。
 */
let cached: string | null | undefined;

export function serviceAccountEmail(): string | null {
  if (cached !== undefined) return cached;
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!file) {
    cached = null;
    return cached;
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { client_email?: string };
    cached = parsed.client_email ?? null;
  } catch {
    // 读不到/不是 JSON 不该让同步整个崩掉 —— 同步自己会因为凭证无效而失败并报出来。
    cached = null;
  }
  return cached;
}

/** 「请把 xxx 加成 reader」这句话，配好了才说得出口，没配就退回泛泛的提示。 */
export function grantAccessHint(): string {
  const email = serviceAccountEmail();
  return email
    ? `请在 Google Analytics（媒体资源 → 属性访问管理）和 Search Console（设置 → 用户和权限）中，把 ${email} 添加为「查看者/受限」权限，然后重新同步。`
    : "服务端尚未配置 Google 服务账号凭证，请联系管理员。";
}

/**
 * Google 返回的错误是不是「没权限看这个属性」。
 *
 * 这一类要跟真正的故障分开:它不是 bug、重试也没用，唯一的解法是租户去授权。
 * 混在一起报「同步失败」的话，对方只会反复点重试。
 */
export function isPermissionError(error: unknown): boolean {
  const status = (error as { code?: number; status?: number } | null)?.code ?? (error as { status?: number } | null)?.status;
  if (status === 403 || status === 401) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /permission|forbidden|does not have sufficient|not have access/i.test(message);
}
