#!/usr/bin/env bash
#
# 在服务器上就地部署。跑法（先把包 scp 到 /tmp/ops-desk-src.tgz 并解到 /tmp/ops-desk-src）：
#
#   ssh kevinai-studio.com 'bash /tmp/ops-desk-src/deploy/remote-deploy.sh'
#
# 为什么要有这个脚本:原来的部署是一条几百字符的 ssh 单行命令,在终端里会被自动换行
# 截断 —— 实测断在 `sudo` 后面时,sudo 空跑、rsync 以普通用户身份执行,满屏
# Permission denied。命令放进文件里就不存在这个问题,顺带也能加上下面的前置检查。
set -euo pipefail

SRC=/tmp/ops-desk-src
DEST=/opt/ops-desk
NODE_BIN=/opt/node-24/bin

echo "=== 前置检查 ==="
[ -d "$SRC" ] || { echo "!!! $SRC 不存在，先解包"; exit 1; }
[ -f "$SRC/package.json" ] || { echo "!!! $SRC 里没有 package.json，包不完整"; exit 1; }
# 包里绝不该有凭证或数据库 —— 有就说明打包时漏了 --exclude，停下。
for bad in .env credentials data; do
  [ -e "$SRC/$bad" ] && { echo "!!! 包内含 $bad，中止"; exit 1; }
done
echo "包完整，无凭证"
echo "部署前代码: $(stat -c %y "$DEST/lib/ai-analysis.ts" | cut -d. -f1)"

echo "=== 同步文件 ==="
# 那两个 --exclude 不能省：打包时已排除，--delete 会把服务器上这两个目录整个清掉，
# 等于每次都强制全量 npm ci，且旧构建在新构建完成前就没了。
sudo rsync -a --delete --exclude=node_modules --exclude=.next "$SRC/" "$DEST/"
sudo chown -R opsdesk:opsdesk "$DEST"
echo "部署后代码: $(stat -c %y "$DEST/lib/ai-analysis.ts" | cut -d. -f1)"
echo "thinking 出现次数: $(grep -c 'thinking' "$DEST/lib/ai-analysis.ts")  (应 > 0)"

echo "=== 安装依赖 ==="
cd "$DEST"
sudo -u opsdesk env PATH="$NODE_BIN:$PATH" nice -n 19 npm ci

echo "=== 构建 ==="
sudo -u opsdesk env PATH="$NODE_BIN:$PATH" nice -n 19 npm run build

echo "=== 重启 ==="
sudo systemctl restart ops-desk
sleep 3
systemctl is-active ops-desk
echo "构建时间: $(stat -c %y "$DEST/.next/BUILD_ID" | cut -d. -f1)"
echo "=== 完成 ==="
