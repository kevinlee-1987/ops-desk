export type ChannelLanguage = "zh" | "en";

const chineseLabels: Record<string, string> = {
  "Direct": "\u76f4\u63a5\u6d41\u91cf",
  "AI Assistant": "AI \u52a9\u624b",
  "Organic Search": "\u81ea\u7136\u641c\u7d22",
  "Unassigned": "\u672a\u5206\u914d",
  "Referral": "\u5f15\u8350\u6d41\u91cf",
  "Organic Social": "\u81ea\u7136\u793e\u4ea4",
  "Organic Video": "\u81ea\u7136\u89c6\u9891",
  "Email": "\u90ae\u4ef6",
  "Paid Search": "\u4ed8\u8d39\u641c\u7d22",
  "Paid Social": "\u4ed8\u8d39\u793e\u4ea4",
  "Display": "\u5c55\u793a\u5e7f\u544a",
  "Cross-network": "\u8de8\u7f51\u7edc",
  "Paid Video": "\u4ed8\u8d39\u89c6\u9891",
  "Paid Shopping": "\u4ed8\u8d39\u8d2d\u7269",
  "Organic Shopping": "\u81ea\u7136\u8d2d\u7269",
  "Affiliates": "\u8054\u76df",
  "Audio": "\u97f3\u9891",
  "SMS": "\u77ed\u4fe1",
  "Mobile Push Notifications": "\u79fb\u52a8\u63a8\u9001",
};

export function getChannelLabel(channel: string, language: ChannelLanguage) {
  return language === "zh" ? chineseLabels[channel] ?? channel : channel;
}

/** 出站链接域名 → 人能看懂的联系方式名。认不出的原样返回域名。 */
const CONTACT_DOMAINS: Record<string, string> = {
  "wa.me": "WhatsApp", "api.whatsapp.com": "WhatsApp", "web.whatsapp.com": "WhatsApp",
  "m.me": "Messenger", "messenger.com": "Messenger",
  "linkedin.com": "LinkedIn", "www.linkedin.com": "LinkedIn",
  "facebook.com": "Facebook", "www.facebook.com": "Facebook",
  "t.me": "Telegram", "telegram.me": "Telegram",
  "work.weixin.qq.com": "企业微信客服",
  "instagram.com": "Instagram", "www.instagram.com": "Instagram",
  "twitter.com": "X", "x.com": "X",
  "youtube.com": "YouTube", "www.youtube.com": "YouTube",
};

/** 是否属于「客户主动联系」的渠道 —— 这类点击才是询盘的上游信号。 */
const CONTACT_CHANNELS = new Set(["WhatsApp", "Messenger", "Telegram", "企业微信客服"]);

export function getContactLabel(domain: string): string {
  return CONTACT_DOMAINS[domain.toLowerCase()] ?? domain;
}

export function isContactChannel(domain: string): boolean {
  return CONTACT_CHANNELS.has(getContactLabel(domain));
}
