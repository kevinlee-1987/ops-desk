/**
 * 让 `node --test` 认识 tsconfig 里的 `@/*` 别名。
 *
 * 代码库里 lib 之间一律用 `@/lib/xxx` 引用,而 Node 的 TS 类型剥离只认相对路径 ——
 * 所以在这之前,只有「不 import 任何其他模块」的叶子文件能写测试(csv、attribution)。
 * 凡是跨模块的逻辑都测不了,这个限制比它看起来严重。
 *
 * 另外类型剥离要求 import 带显式扩展名,而源码里是不带的,所以这里补 .ts / .tsx。
 *
 * 用法见 package.json 的 test 脚本:node --import ./tests/alias-hook.mjs --test ...
 */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");

/** 依次试 .ts / .tsx / index.ts —— 覆盖源码里所有不带扩展名的写法。 */
function resolveExtension(target) {
  if (path.extname(target)) return target;
  for (const candidate of [`${target}.ts`, `${target}.tsx`, path.join(target, "index.ts")]) {
    if (existsSync(candidate)) return candidate;
  }
  return `${target}.ts`;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    // `server-only` 的作用是在客户端组件里 import 它时报错，靠的是 package exports
    // 的 react-server 条件。裸 Node 下走的是那条「报错」分支，于是**所有**碰到数据库
    // 的模块都测不了 —— 而恰恰是那些模块（询盘合并、归因回填）出错代价最大。
    // 换成空模块：它在生产构建里的约束由 Next 保证，与这里无关。
    if (specifier === "server-only") {
      return { url: "data:text/javascript,export{}", shortCircuit: true };
    }
    if (!specifier.startsWith("@/")) return nextResolve(specifier, context);
    const target = resolveExtension(path.join(root, specifier.slice(2)));
    return { url: pathToFileURL(target).href, shortCircuit: true };
  },
});
