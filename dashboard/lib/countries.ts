/**
 * ISO 3166-1 alpha-2 → GA4 使用的英文国家名。
 *
 * 外部系统（Reacho CRM）存的是两位国家码，GA4 的 country 维度是英文全名。
 * 不转换的话，这些线索的国家维度会全部落进「未知」，目标市场匹配也会失效。
 *
 * 覆盖 B2B 网站流量里实际会出现的国家；查不到的原样返回，这样它至少不会
 * 冒充成别的国家 —— 在 UI 上看到一个两位码，就知道该往这里补一条。
 *
 * 纯函数，无副作用，可被单元测试直接加载。
 */

const ISO2: Record<string, string> = {
  // 美洲
  US: "United States", CA: "Canada", MX: "Mexico", BR: "Brazil", AR: "Argentina",
  CL: "Chile", CO: "Colombia", PE: "Peru", UY: "Uruguay", VE: "Venezuela",
  EC: "Ecuador", BO: "Bolivia", PY: "Paraguay", CR: "Costa Rica", PA: "Panama",
  GT: "Guatemala", DO: "Dominican Republic", PR: "Puerto Rico",
  // 欧洲
  GB: "United Kingdom", DE: "Germany", FR: "France", IT: "Italy", ES: "Spain",
  NL: "Netherlands", BE: "Belgium", CH: "Switzerland", AT: "Austria", SE: "Sweden",
  NO: "Norway", DK: "Denmark", FI: "Finland", IE: "Ireland", PT: "Portugal",
  PL: "Poland", CZ: "Czechia", SK: "Slovakia", HU: "Hungary", RO: "Romania",
  BG: "Bulgaria", GR: "Greece", HR: "Croatia", SI: "Slovenia", RS: "Serbia",
  UA: "Ukraine", LT: "Lithuania", LV: "Latvia", EE: "Estonia", IS: "Iceland",
  LU: "Luxembourg", MT: "Malta", CY: "Cyprus", RU: "Russia", BY: "Belarus",
  // 亚洲
  CN: "China", HK: "Hong Kong", TW: "Taiwan", MO: "Macao", JP: "Japan",
  KR: "South Korea", IN: "India", SG: "Singapore", MY: "Malaysia", TH: "Thailand",
  VN: "Vietnam", ID: "Indonesia", PH: "Philippines", KH: "Cambodia", LA: "Laos",
  MM: "Myanmar (Burma)", BD: "Bangladesh", PK: "Pakistan", LK: "Sri Lanka", NP: "Nepal",
  KZ: "Kazakhstan", UZ: "Uzbekistan", MN: "Mongolia",
  // 中东
  AE: "United Arab Emirates", SA: "Saudi Arabia", IL: "Israel", TR: "Türkiye",
  QA: "Qatar", KW: "Kuwait", OM: "Oman", BH: "Bahrain", JO: "Jordan",
  LB: "Lebanon", IQ: "Iraq", IR: "Iran",
  // 大洋洲
  AU: "Australia", NZ: "New Zealand", FJ: "Fiji", PG: "Papua New Guinea",
  // 非洲
  ZA: "South Africa", EG: "Egypt", NG: "Nigeria", KE: "Kenya", MA: "Morocco",
  TN: "Tunisia", DZ: "Algeria", GH: "Ghana", ET: "Ethiopia", TZ: "Tanzania",
};

/** 两位码转 GA4 国家名；已经是全名或查不到的原样返回。 */
export function toGa4Country(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  // 只有恰好两位字母的才当国家码，避免把 "US Virgin Islands" 这种全名误判
  if (raw.length !== 2) return raw;
  return ISO2[raw.toUpperCase()] ?? raw.toUpperCase();
}
