/**
 * Tailwind 3 配置(2026-08-30 从 v4 降级)。
 *
 * v4 不需要这个文件(它扫源码靠 @source / 自动探测),v3 必须显式声明 content ——
 * 漏了哪个目录,那里的类名会被当成没用到直接摇掉,页面样式静默丢失。
 *
 * 颜色仍然写在 globals.css 的 :root 里、组件里用 text-[#0f4c45] 这种 arbitrary
 * value —— **这次不做设计 token 化**。并入 Reacho 时要整套换成它的语义色阶
 * (brand / surface / ink / hairline),现在先搞一套中间态,到时候要改两遍。
 */
/** @type {import('tailwindcss').Config} */
const config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {},
  },
  plugins: [],
};

export default config;
