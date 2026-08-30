// Tailwind 3 用 tailwindcss + autoprefixer 两个 PostCSS 插件;
// v4 的单插件 @tailwindcss/postcss 已移除 —— 降版本是为了跟 Reacho 前端一致
// (那边是 tailwindcss ^3.4.17),并入后两套配置不能打架。
const config = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};

export default config;
