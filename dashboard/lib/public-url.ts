/**
 * 面板对外地址 —— 所有站内跳转和 OAuth 回调地址的唯一来源。
 *
 * 不要用 `new URL(path, request.url)` 拼跳转:Next 会把 request.url 的 host 规范化成
 * 它自己监听的那个(实测从 127.0.0.1:32155 进来,request.url 是 localhost:32155)。
 * 跳到另一个 host 意味着**刚 Set-Cookie 的会话不会被带过去** —— 表现是登录成功后又被
 * 弹回登录页,无限循环,而且日志里一切正常。
 */
export function publicBaseUrl(): string {
  return (process.env.OPS_DESK_PUBLIC_URL || "").replace(/\/$/, "");
}

/**
 * 站内路径 → 绝对地址。
 *
 * 没配 OPS_DESK_PUBLIC_URL 时退回 fallback(请求自身的 URL)—— single 模式下这条路
 * 走不到,而 reacho 模式在发起登录时就已经因为缺这个变量报错了,不会静默用错的 host。
 */
export function absoluteUrl(path: string, fallback: string): URL {
  const base = publicBaseUrl();
  return base ? new URL(path, base) : new URL(path, fallback);
}
