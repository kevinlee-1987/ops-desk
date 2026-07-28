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
