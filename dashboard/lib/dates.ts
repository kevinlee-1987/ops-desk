/**
 * 按站点时区切统计窗口。
 *
 * 为什么需要：GA4 和 GSC 存进来的行本来就是按各自的「天」分好桶的，面板要做的
 * 只是挑出「最近 N 天」是哪几个日期字符串。用服务器时区算这个边界，在服务器和
 * 站点不同区时会整体错一天 —— 既漏掉一个真实的日子，又多算一个还没有数据的日子。
 *
 * 纯函数，无副作用，可被单元测试直接加载。
 */

/** 无效的 IANA 名字会让 Intl 抛错；配错时区不该让整个面板打不开。 */
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try { new Intl.DateTimeFormat("en-CA", { timeZone }); return true; } catch { return false; }
}

export function safeTimeZone(timeZone: string | null | undefined): string {
  return timeZone && isValidTimeZone(timeZone) ? timeZone : "UTC";
}

/** 该时区此刻的日历日期，YYYY-MM-DD。en-CA 的格式恰好就是这个。 */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: safeTimeZone(timeZone), year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** 日历日期加减天数。走 UTC 运算，避免夏令时把某一天算成 23 或 25 小时。 */
export function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return shifted.toISOString().slice(0, 10);
}

/** 最近 N 天窗口的起始日（含当天）。days=7 即今天与之前 6 天。 */
export function windowStart(days: number, timeZone: string, now: Date = new Date()): string {
  return shiftDate(todayIn(timeZone, now), -(days - 1));
}

/** 窗口边界打包：当期 [start, today]，上一等长周期 [previousStart, previousEnd]。 */
export function comparisonWindows(days: number, timeZone: string, now: Date = new Date()) {
  const end = todayIn(timeZone, now);
  const start = shiftDate(end, -(days - 1));
  const previousEnd = shiftDate(start, -1);
  const previousStart = shiftDate(previousEnd, -(days - 1));
  return { start, end, previousStart, previousEnd };
}

/**
 * 跨口径边界：把日历日期变成能和 ISO 时间戳列比较的字符串。
 *
 * 库里有**两种日期口径**：GA / GSC 的指标表存 `YYYY-MM-DD`（Google 就是按天给的），
 * 而 `leads.created_at` / `orders.ordered_at` 存完整 ISO 时间戳。上面那些窗口函数
 * 算出来的是前者，拿去比后者必须补上时间部分，否则字符串比较会把边界那天整天漏掉
 * （`"2026-08-30" < "2026-08-30T09:15:00.000Z"` 恒真）。
 *
 * 原来这个拼接散在 6 个文件、12 处，各写各的字面量。收敛到这里有两个理由：
 * 一是漏写一处就是静默少一天的数据，谁也看不出来；二是并入 Reacho 之后这两列会变成
 * `TIMESTAMPTZ`，届时改这两个函数即可，不用再去 12 个地方找。
 */
export function dayStart(date: string): string {
  return date + "T00:00:00.000Z";
}

/** 见 {@link dayStart}。用 .999Z 而不是下一天的 00:00 —— 查询里的比较是闭区间 `<=`。 */
export function dayEnd(date: string): string {
  return date + "T23:59:59.999Z";
}
