import type { NextConfig } from "next";

/**
 * 刻意不配 `output: "standalone"`。
 *
 * 初始提交里带着它，但部署侧从来没用过 —— systemd 跑的是 `next start`
 * （见 deploy/ops-desk.service），而 Next 对这个组合每次启动都警告一句
 * 「"next start" does not work with "output: standalone"」。两者是矛盾的：
 * standalone 的正确用法是 `node .next/standalone/server.js`。
 *
 * 去掉 standalone 而不是改 ExecStart：服务器上本来就有完整的 node_modules
 * （部署流程里有 npm ci），standalone 那份自带依赖的拷贝纯属多一份体积，
 * 而且它要另外手动拷 public/ 和 .next/static/，多一个会忘的步骤。
 */
const nextConfig: NextConfig = {};

export default nextConfig;
