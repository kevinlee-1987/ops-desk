import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "B2B \\u8fd0\\u8425\\u51b3\\u7b56\\u53f0",
  description: "\\u672c\\u5730\\u591a\\u7ad9\\u70b9\\u6d41\\u91cf\\u3001SEO \\u4e0e B2B \\u6f0f\\u6597\\u51b3\\u7b56\\u9762\\u677f\\u3002",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
