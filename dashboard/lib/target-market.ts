/**
 * 目标市场匹配。
 *
 * 站点的目标市场可以写国家、也可以写区域，多个用逗号分隔，中英文都认：
 *   "United States"              精确到国家
 *   "北美,欧洲"                   两个区域
 *   "Northern America, Germany"  区域 + 国家混写
 *
 * 大洲级区域（欧洲/亚洲/非洲/大洋洲/美洲）直接用 GA4 的 continent 维度判断。
 * 次区域（北美/东南亚/中东）GA4 Data API 没有对应维度 —— 它只有 continent，
 * subContinent 是旧版 Universal Analytics 的东西 —— 所以这几个用明确的国家清单展开。
 * 清单只覆盖有实际采购量的国家；要更精确就直接把国家列出来。
 *
 * 纯函数，无副作用，可被单元测试直接加载。
 */

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

/** 中文/英文写法 → GA4 continent 取值。 */
const CONTINENTS: Record<string, string> = {
  "欧洲": "europe", "europe": "europe",
  "亚洲": "asia", "asia": "asia",
  "非洲": "africa", "africa": "africa",
  "大洋洲": "oceania", "澳洲": "oceania", "oceania": "oceania",
  "美洲": "americas", "americas": "americas",
};

/** GA4 没有次大洲维度的区域，用国家清单展开。 */
const COUNTRY_GROUPS: Record<string, string[]> = {
  "北美": ["united states", "canada", "mexico"],
  "北美洲": ["united states", "canada", "mexico"],
  "north america": ["united states", "canada", "mexico"],
  "northern america": ["united states", "canada", "mexico"],
  "东南亚": ["indonesia", "thailand", "vietnam", "philippines", "malaysia", "singapore", "myanmar (burma)", "cambodia", "laos", "brunei", "timor-leste"],
  "southeast asia": ["indonesia", "thailand", "vietnam", "philippines", "malaysia", "singapore", "myanmar (burma)", "cambodia", "laos", "brunei", "timor-leste"],
  "中东": ["united arab emirates", "saudi arabia", "israel", "turkey", "türkiye", "qatar", "kuwait", "oman", "bahrain", "jordan", "lebanon", "iraq", "iran"],
  "middle east": ["united arab emirates", "saudi arabia", "israel", "turkey", "türkiye", "qatar", "kuwait", "oman", "bahrain", "jordan", "lebanon", "iraq", "iran"],
  "南美": ["brazil", "argentina", "chile", "colombia", "peru", "uruguay", "paraguay", "bolivia", "ecuador", "venezuela"],
  "south america": ["brazil", "argentina", "chile", "colombia", "peru", "uruguay", "paraguay", "bolivia", "ecuador", "venezuela"],
};

/**
 * 常用国家的中文名 → GA4 country 取值。只收目标市场里真会写到的那些；
 * 没收录的直接填 GA4 的英文名即可（匹配逻辑本来就按国家名比）。
 */
const COUNTRY_ALIASES: Record<string, string> = {
  "美国": "united states", "加拿大": "canada", "墨西哥": "mexico", "巴西": "brazil",
  "德国": "germany", "法国": "france", "英国": "united kingdom", "意大利": "italy",
  "西班牙": "spain", "荷兰": "netherlands", "波兰": "poland", "瑞典": "sweden",
  "瑞士": "switzerland", "比利时": "belgium", "爱尔兰": "ireland", "葡萄牙": "portugal",
  "丹麦": "denmark", "挪威": "norway", "芬兰": "finland", "奥地利": "austria",
  "日本": "japan", "韩国": "south korea", "印度": "india", "澳大利亚": "australia",
  "新西兰": "new zealand", "新加坡": "singapore", "越南": "vietnam", "泰国": "thailand",
  "马来西亚": "malaysia", "印尼": "indonesia", "菲律宾": "philippines",
  "阿联酋": "united arab emirates", "沙特": "saudi arabia", "土耳其": "turkey",
  "俄罗斯": "russia", "南非": "south africa", "中国": "china",
};

/** 逗号（中英文）、顿号或分号分隔，空项丢弃。 */
export function parseTargets(value: string | null | undefined): string[] {
  if (!value) return [];
  return value.split(/[,，、;；]/).map((part) => part.trim()).filter(Boolean);
}

export type GeoRow = { country: string; continent?: string | null };

/** 单个目标项解析成「要比的大洲」和「要比的国家集合」。 */
function resolve(target: string) {
  const key = normalize(target);
  const group = COUNTRY_GROUPS[key];
  if (group) return { continent: null, countries: new Set(group) };
  const continent = CONTINENTS[key];
  if (continent) return { continent, countries: null as Set<string> | null };
  // 既不是区域也不是分组，就当国家名比；中文名先翻成 GA4 的英文名
  return { continent: null, countries: new Set([COUNTRY_ALIASES[key] ?? key]) };
}

/** 命中任一目标项即为目标市场。 */
export function matchesTarget(row: GeoRow, targets: string[]): boolean {
  if (!targets.length) return false;
  const country = normalize(String(row.country ?? ""));
  const continent = row.continent ? normalize(String(row.continent)) : null;
  return targets.some((target) => {
    const { continent: wantedContinent, countries } = resolve(target);
    if (wantedContinent) return continent === wantedContinent;
    return countries !== null && countries.has(country);
  });
}

