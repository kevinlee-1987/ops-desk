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
    if (!specifier.startsWith("@/")) return nextResolve(specifier, context);
    const target = resolveExtension(path.join(root, specifier.slice(2)));
    return { url: pathToFileURL(target).href, shortCircuit: true };
  },
});
