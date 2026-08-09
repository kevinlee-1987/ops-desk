/**
 * 把「某一天的流量是不是机器人刷的」变成一个可复核的判断。
 *
 * 起因是 2026-08-07 elandbag 一天冒出 143 个用户（前 28 天中位数 10），
 * 143 个会话里 133 个是 desktop + Linux，137 个挤在两小时内，全是新用户，
 * 几十个 /es/ 页面各命中恰好一次 —— 一次走住宅代理的整站抓取。
 *
 * 判据为什么是这两条的**合取**，而不是任何单独一条：
 *
 * - 只看参与率不行。engagementRate 在 8/7 和 8/8 两个站点上全是 0，
 *   而 8/8 是完全正常的一天（8 个用户）—— GA4 近几天的参与度指标本身就没算完。
 *   拿它当判据会把最近两天永远标成异常。
 * - 只看 Linux 占比不行。低量日噪声极大：elandmake 7/21 是 4 个会话里 4 个 Linux
 *   （100%），7/6 和 7/14 是 1 个会话里 1 个。真人开发者、爬虫、代理都可能是 Linux。
 * - 只看流量倍数不行。elandmake 7/23 从个位数涨到 31 个会话并且此后一直维持，
 *   那是真实增长，Linux 占比只有 10%。纯倍数规则会把它误报成机器人。
 *
 * 两条同时成立才报，于是上面三类误报全部落空：真实增长过不了自动化占比这关，
 * 低量 Linux 波动过不了绝对量和倍数这关。
 *
 * 这里刻意**不**做的事：不修改、不删除任何指标。判断只是给这一天贴个标签，
 * 让趋势图、告警和送给模型的 payload 知道它不能按人类流量读。原始数字保持
 * 与 GA4 一致 —— 一旦开始悄悄扣数，任何对不上账的时候都无从查起。
 */

/** 一天的流量质量判定。suspect 为真时，这一天的所有指标都不该按人类流量解读。 */
export type DayQuality = {
  date: string;
  sessions: number;
  /** 疑似自动化会话数。见 AUTOMATED_PROXY_NOTE —— 这是代理指标，不是精确计数。 */
  automatedSessions: number;
  /** automatedSessions / sessions，sessions 为 0 时是 0。 */
  automatedShare: number;
  /** 之前 28 天会话数的中位数。基线不足时为 null（此时永远不判 suspect）。 */
  baseline: number | null;
  suspect: boolean;
};

/**
 * 「自动化会话」在库里存的是 desktop + Linux 的会话数。
 *
 * 无头 Chrome 默认就报成 desktop/Linux，而这两个站的买家是美欧的宠物用品与箱包
 * 采购方 —— 正常日子里这个数是 0 到 2。它不是「机器人」的定义，只是一个在本业务
 * 上信噪比足够高的代理指标，所以判定里还要叠加流量倍数才敢下结论。
 *
 * 换了套 UA 的爬虫这里会漏。漏报是可以接受的（趋势图照常显示），
 * 误报不行（把真实增长标成机器人会让人错过真的机会）。
 */
export const AUTOMATED_PROXY_NOTE =
  "automatedSessions counts desktop sessions reporting Linux — a proxy for headless crawlers, not a precise bot count.";

/** 自动化会话占比达到这个比例才可能判定 —— 低于它说明当天主体仍是真人。 */
const SHARE_THRESHOLD = 0.5;
/** 会话数的绝对下限。低于它的日子样本太小，占比没有意义。 */
const MIN_SESSIONS = 20;
/** 相对基线的倍数下限。 */
const SPIKE_MULTIPLE = 3;
/** 算基线用的回看天数。 */
const BASELINE_DAYS = 28;
/** 基线至少要有这么多天的数据，否则不判定 —— 新站前两周本来就没有基线。 */
const MIN_BASELINE_DAYS = 7;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * 逐日判定。入参必须按日期升序，且是同一个站点的连续日报。
 *
 * 基线取的是「这一天**之前**」的 28 天，不含当天 —— 含当天的话，一次足够大的
 * 爆发会把自己的基线抬上去，越是极端的异常越判不出来。
 */
export function assessTrafficQuality(
  rows: Array<{ date: string; sessions: number; automatedSessions: number }>,
): DayQuality[] {
  return rows.map((row, index) => {
    const history = rows.slice(Math.max(0, index - BASELINE_DAYS), index);
    const baseline = history.length >= MIN_BASELINE_DAYS ? median(history.map((day) => day.sessions)) : null;
    const automatedShare = row.sessions > 0 ? row.automatedSessions / row.sessions : 0;
    const suspect =
      baseline !== null &&
      automatedShare >= SHARE_THRESHOLD &&
      row.sessions >= MIN_SESSIONS &&
      row.sessions >= baseline * SPIKE_MULTIPLE;
    return { date: row.date, sessions: row.sessions, automatedSessions: row.automatedSessions, automatedShare, baseline, suspect };
  });
}

/** 给告警和 AI notes 用的一句话说明。 */
export function describeSuspectDay(day: DayQuality, language: "zh" | "en"): string {
  const share = Math.round(day.automatedShare * 100);
  const baseline = day.baseline === null ? "—" : String(day.baseline);
  return language === "zh"
    ? day.date + " 有 " + day.sessions + " 个会话，其中 " + day.automatedSessions + " 个（" + share + "%）来自疑似自动化访问，"
      + "而之前 28 天的中位数是 " + baseline + " 个/天。这一天不要当成真实流量读。"
    : day.date + ": " + day.sessions + " sessions, " + day.automatedSessions + " (" + share + "%) look automated, "
      + "against a 28-day median of " + baseline + "/day. Do not read this day as real traffic.";
}
