/** 最小 CSV 解析：支持引号包裹、引号内换行、"" 转义和 CRLF。够用且没有依赖。 */
export function parseCsv(input: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input; // 去掉 Excel 导出的 BOM

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index += 1; }
        else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === delimiter) { row.push(field); field = ""; continue; }
    if (char === "\r") continue;
    if (char === "\n") { row.push(field); rows.push(row); row = []; field = ""; continue; }
    field += char;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((entry) => entry.some((cell) => cell.trim().length));
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/[\s_\-.]/g, "");

/**
 * 表头 → 字段名映射。中英文表头都认，因为销售台账多半是中文表格。
 * 认不出来的列不会被丢掉，会原样进 raw_json，方便事后追查。
 */
export function mapHeaders(headers: string[], aliases: Record<string, string[]>): Record<string, number> {
  const index: Record<string, number> = {};
  headers.forEach((header, position) => {
    const key = normalize(header);
    for (const [field, options] of Object.entries(aliases)) {
      if (index[field] !== undefined) continue;
      if (options.some((option) => normalize(option) === key)) index[field] = position;
    }
  });
  return index;
}

export const LEAD_ALIASES: Record<string, string[]> = {
  externalId: ["id", "外部id", "编号", "线索id", "lead id"],
  createdAt: ["created at", "date", "创建时间", "询盘时间", "日期", "提交时间"],
  name: ["name", "contact", "姓名", "联系人"],
  email: ["email", "邮箱", "e-mail", "邮件"],
  company: ["company", "公司", "客户", "公司名称", "客户名称"],
  phone: ["phone", "电话", "手机", "whatsapp", "联系电话"],
  country: ["country", "国家", "地区", "市场"],
  message: ["message", "内容", "需求", "留言", "备注", "询盘内容"],
  landingPage: ["landing page", "page", "落地页", "页面", "url"],
  referrer: ["referrer", "referer", "来源页"],
  utmSource: ["utm source", "utm_source"],
  utmMedium: ["utm medium", "utm_medium"],
  utmCampaign: ["utm campaign", "utm_campaign"],
  utmTerm: ["utm term", "utm_term"],
  utmContent: ["utm content", "utm_content"],
  keyword: ["keyword", "关键词", "搜索词"],
  productLine: ["product line", "product", "产品线", "产品", "品类"],
  owner: ["owner", "sales", "负责人", "业务员", "销售"],
  stage: ["stage", "status", "阶段", "状态"],
  qualified: ["qualified", "有效", "有效询盘", "mql"],
  estimatedAmount: ["amount", "estimated amount", "金额", "预计金额", "报价金额"],
  currency: ["currency", "币种", "货币"],
  firstResponseAt: ["first response at", "首次响应", "响应时间", "回复时间"],
};

/** Keyword Planner 导出的是制表符分隔，Trends 是逗号分隔。按首行出现次数判断。 */
export function detectDelimiter(input: string): string {
  const sample = input.split("\n").slice(0, 12).join("\n");
  return (sample.match(/\t/g) ?? []).length > (sample.match(/,/g) ?? []).length ? "\t" : ",";
}

/**
 * Google 的导出文件前面有几行说明（"Keyword Stats 2026-07-28 at ..."、
 * "Category: All categories" 等），真正的表头在后面。往下找第一行能命中任一
 * 关键列的，就当作表头。
 */
export function findHeaderRow(rows: string[][], probes: string[]): number {
  // 必须和 mapHeaders 用同一套归一化与精确匹配，否则会出现「找到了表头但一列都映射不上」：
  // 前言行 "Keyword Stats 2026-07-28 at 13:00" 用前缀匹配会被误判成表头。
  // 同时要求至少两列 —— 单列的行是说明文字，不是表头。
  const wanted = new Set(probes.map(normalize));
  for (let index = 0; index < Math.min(rows.length, 15); index += 1) {
    if (rows[index].length < 2) continue;
    if (rows[index].some((cell) => wanted.has(normalize(cell)))) return index;
  }
  return -1;
}

export const PLANNER_ALIASES: Record<string, string[]> = {
  keyword: ["keyword", "关键字", "关键词", "keyword (by relevance)", "search term"],
  monthlySearches: ["avg. monthly searches", "avg monthly searches", "月均搜索量", "平均每月搜索量", "searches"],
  competition: ["competition", "竞争程度", "竞争度"],
  cpcLow: ["top of page bid (low range)", "首页出价（低价范围）", "首页出价(低价范围)", "low top of page bid"],
  cpcHigh: ["top of page bid (high range)", "首页出价（高价范围）", "首页出价(高价范围)", "high top of page bid"],
};

export const ORDER_ALIASES: Record<string, string[]> = {
  externalId: ["id", "外部id", "编号"],
  orderNo: ["order no", "order number", "订单号", "订单编号", "po", "po number"],
  customerName: ["customer", "customer name", "客户", "客户名称", "公司"],
  customerEmail: ["email", "customer email", "邮箱", "客户邮箱"],
  amount: ["amount", "total", "total amount", "金额", "订单金额", "合计"],
  currency: ["currency", "币种", "货币"],
  status: ["status", "状态"],
  orderedAt: ["ordered at", "date", "order date", "下单时间", "日期", "订单日期"],
};
