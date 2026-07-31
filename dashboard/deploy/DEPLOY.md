# VPS 部署（Tailscale 私有访问）

> **⚠️ 此方案已于 2026-07-29 被取代。** 面板现在通过 `https://desk.reachoai.com`
> 对公网提供服务，用 ReachoAI 账号登录，部署步骤见 **`PUBLIC-ENTRY.md`**。
> 生产上的 `tailscale serve` 已关闭（`No serve config`），tailnet 不再有通往面板的路径。
>
> 本文保留有两个用途：一是单人无鉴权模式（`OPS_DESK_AUTH_MODE` 未设）的部署仍按这里做，
> 二是第 1–5 节的 Node 版本、用户/目录权限、构建与 systemd 配置对两种方案都适用。
> **只有第 6 节的 Tailscale 暴露不再使用。**

单人自用。面板绑 `127.0.0.1`，通过 `tailscale serve` 只在你自己的 tailnet 内可达，**不暴露公网**。

目标机：`kevinai-studio.com`（43.161.199.93，Ubuntu 24.04，user `ubuntu`）。

## 0. 这台机上已有什么 —— 别碰

- PM2 管着 `web`（Next.js 14.2.35，`/home/ubuntu/kevinai-studio`）和 `video-worker`，占 **3000** 端口
- nginx 反代 `kevinai-studio.com` + `gen.kevinai-studio.com` → `127.0.0.1:3000`，Certbot 证书
- 系统 Node 是 **20.20.2**，来自 NodeSource `node_20.x` 仓库

**本次部署不动 nginx、不动 PM2、不动 `/usr/bin/node`。** 用 32100 端口 + 独立 systemd 服务。

## 1. 装 Node 24（独立一份，不碰系统 Node）

绝对不要跑 `setup_24.x | bash` —— 那会替换 NodeSource 仓库并把 `/usr/bin/node` 升到 24，
kevinai-studio 和 video-worker 下次重启就跑在没测过的 Node 上。

```bash
curl -fsSL https://nodejs.org/dist/v24.14.1/node-v24.14.1-linux-x64.tar.xz \
  | sudo tar -xJ -C /opt
sudo mv /opt/node-v24.14.1-linux-x64 /opt/node-24

/opt/node-24/bin/node --version    # v24.14.1  ← 面板用这个
node --version                     # v20.20.2  ← 原有项目继续用这个
```

## 2. Tailscale + 用户目录

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up

sudo useradd --system --home /opt/ops-desk --shell /usr/sbin/nologin opsdesk
sudo mkdir -p /opt/ops-desk /var/lib/ops-desk /etc/ops-desk
sudo chown opsdesk:opsdesk /opt/ops-desk /var/lib/ops-desk

# /etc/ops-desk 必须是 root:opsdesk 750 —— 只 chmod 750 而留 root:root 的话，
# opsdesk 没有目录的 execute 权限，读里面的凭证会 EACCES（lstat permission denied），
# 表现为同步报 "The file ... does not exist, or it is not a file"。
sudo chown root:opsdesk /etc/ops-desk
sudo chmod 750 /etc/ops-desk
```

## 3. 传代码

不要传 `node_modules` / `.next` / `data` / `credentials` / `.env`。

**Windows（Git Bash）没有 `rsync`**，所以本地打包、远端解包，再由远端的 rsync 落地
（`--delete` 语义不变，仍会清掉服务器上已删除的文件）：

```bash
# 在 E:\website\ops-desk 下执行
tar -czf - \
  --exclude=node_modules --exclude=.next --exclude=data \
  --exclude=credentials --exclude=.env --exclude='*.log' \
  --exclude=.dashboard-port --exclude=tsconfig.tsbuildinfo \
  -C dashboard . > /tmp/src.tgz
scp -q /tmp/src.tgz kevinai-studio.com:/tmp/ops-desk-src.tgz

ssh kevinai-studio.com '
rm -rf /tmp/ops-desk-src && mkdir -p /tmp/ops-desk-src
tar -xzf /tmp/ops-desk-src.tgz -C /tmp/ops-desk-src
# 保险：确认打包时没把凭证带上
ls -a /tmp/ops-desk-src | grep -qE "^\.env$|^credentials$|^data$" && echo "!!! 含敏感文件，中止" && exit 1
sudo rsync -a --delete --exclude=node_modules --exclude=.next /tmp/ops-desk-src/ /opt/ops-desk/
sudo chown -R opsdesk:opsdesk /opt/ops-desk'
```

**那两个 `--exclude` 不能省。** 打包时已经排除了 `node_modules` 和 `.next`，所以
`--delete` 会把服务器上这两个目录整个清掉 —— 等于每次部署都强制全量 `npm ci`
（这台机只有 2 核），而且旧构建在新构建完成之前就没了，中间那几分钟服务是坏的。
排除掉之后，`npm ci` 走增量、旧构建撑到新构建覆盖它为止。

Linux/macOS 上可以直接一步 rsync：

```bash
rsync -av --delete \
  --exclude node_modules --exclude .next --exclude data \
  --exclude credentials --exclude '.env' --exclude '*.log' \
  ./dashboard/ ubuntu@kevinai-studio.com:/tmp/ops-desk-src/
ssh kevinai-studio.com 'sudo rsync -a --delete /tmp/ops-desk-src/ /opt/ops-desk/ && sudo chown -R opsdesk:opsdesk /opt/ops-desk'
```

## 3. 凭证与配置

```bash
# 从 Windows 传服务账号 JSON（传完建议在 GCP 轮换一次这把私钥）
scp dashboard/credentials/google-service-account.json kevinai-studio.com:/tmp/
sudo mv /tmp/google-service-account.json /etc/ops-desk/

sudo chown opsdesk:opsdesk /etc/ops-desk/google-service-account.json
sudo chmod 600 /etc/ops-desk/google-service-account.json
```

`/etc/ops-desk/env`：

```
GOOGLE_APPLICATION_CREDENTIALS=/etc/ops-desk/google-service-account.json
OPS_DESK_DATA_DIR=/var/lib/ops-desk

# 可选。企微群机器人 webhook，配了才会推告警。
# 这条正是把它放 VPS 上的理由：systemd 服务常驻，你本机关机时告警照样发；
# 只在 Windows 上跑的话，面板不开就没人推。
WECOM_WEBHOOK_URL=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...

# 可选。询盘 webhook 的共享密钥，不配则该端点一律拒绝。
OPS_DESK_WEBHOOK_SECRET=...
```

```bash
sudo chmod 600 /etc/ops-desk/env
```

**两边都配 `WECOM_WEBHOOK_URL` 会推两次**——冷却记录存在各自的 SQLite 里，互相不知道对方推过。
要么只在 VPS 上配（推荐），要么本机那份注释掉。

## 4. 迁移现有数据

**先停掉 Windows 上的面板**，否则 WAL 里的数据会丢。三个文件一起拷：

```bash
scp dashboard/data/operations-desk.sqlite* kevinai-studio.com:/tmp/
sudo mv /tmp/operations-desk.sqlite* /var/lib/ops-desk/
sudo chown opsdesk:opsdesk /var/lib/ops-desk/*
```

## 5. 构建并启动

这台机只有 2 核，且 kevinai-studio 正在对外服务 —— 构建时用 `nice` 压一下，
别让 build 把 CPU 吃满影响生产站。

```bash
cd /opt/ops-desk
sudo -u opsdesk env PATH=/opt/node-24/bin:$PATH nice -n 19 npm ci
sudo -u opsdesk env PATH=/opt/node-24/bin:$PATH nice -n 19 npm run build

sudo cp deploy/ops-desk.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ops-desk
sudo systemctl status ops-desk
```

**确认只监听回环 —— 这步别跳：**

```bash
sudo ss -tlnp | grep 32100     # 必须是 127.0.0.1:32100
```

如果显示 `0.0.0.0:32100`，说明 `-H 127.0.0.1` 没生效，立刻 `systemctl stop ops-desk`。
`next start` 只从环境变量读 PORT，不读 hostname，所以 `-H` 必须是命令行参数。

## 6. 通过 Tailscale 暴露

```bash
sudo tailscale up --hostname=ops-desk      # 需要浏览器授权一次
sudo tailscale serve --bg --http=80 32100
sudo tailscale serve status
```

访问地址：**http://ops-desk.taild5d316.ts.net/**（任何装了 Tailscale 的设备）。

必须用域名，不能用 Tailscale IP —— `serve` 按 Host 头匹配，直接打 `http://100.100.98.78/` 会 404。

### 为什么用 `--http=80` 而不是 HTTPS

本账户未开启 TLS 证书功能，`tailscale cert` 报
`your Tailscale account does not support getting TLS certs`。
不加 `--http=80` 的话 `tailscale serve` 会卡在交互式的「是否启用 HTTPS」提问上。

http 在这里不等于明文：tailnet 内流量由 WireGuard 全程加密，只有最后
`serve → 127.0.0.1:32100` 这一跳是本机 http。

想换成 HTTPS：后台 **DNS → HTTPS Certificates → Enable**，然后

```bash
sudo tailscale serve --bg off
sudo tailscale serve --bg 32100
```

> ⚠️ 只能用 `serve`，**绝不能用 `funnel`**。funnel 会把服务放到公网 ——
> 这个面板的 7 个 API 全部无鉴权，一放就是裸奔。

## 6.5 询盘 webhook 的公网入口（当前未启用）

> **现在不需要这一节。** 询盘改为从 Reacho-AI CRM 拉取，网站表单不再直连面板，
> 这条公网入口已经撤掉 —— 不用的写入口没必要开着。下面的内容保留，是为了将来
> 真要接托管表单服务时不用重新摸索一遍。

面板整体不对公网开放，但 Formspree 这类托管表单服务在公网上，够不到 tailnet。
需要时可以单独放出 `/api/webhooks/` 这一条路径，配置见 `deploy/nginx-webhook.conf`。

对外地址：

```
https://kevinai-studio.com/ops-desk-hook/leads/<站点域名或站点 id>
```

请求头带 `x-ops-desk-secret: <OPS_DESK_WEBHOOK_SECRET>`（或用 `?secret=` 查询参数）。
密钥在 `/etc/ops-desk/env` 里。

改完 nginx 必须先 `sudo nginx -t` 再 `sudo systemctl reload nginx`，reload 后立刻
确认主站没被带坏：

```bash
curl -sI https://kevinai-studio.com | head -1        # 200
curl -sI https://gen.kevinai-studio.com | head -1    # 200
```

验证这条入口本身：

```bash
# 无密钥 -> 401
curl -s -X POST https://kevinai-studio.com/ops-desk-hook/leads/elandbag.com \
  -H 'content-type: application/json' -d '{"email":"x@y.com"}'

# GET -> 403（只允许 POST）
curl -s -o /dev/null -w '%{http_code}\n' https://kevinai-studio.com/ops-desk-hook/leads/elandbag.com

# 面板其他接口不应该能从公网打到（这里的响应来自主站应用，不是面板）
curl -s -o /dev/null -w '%{http_code}\n' https://kevinai-studio.com/api/sites
```

测试投递会真的写进数据库，记得事后删掉那条线索。

## 7. 验证

```bash
curl -sI http://127.0.0.1:32100                       # VPS 本机：200
curl -sI --max-time 5 http://43.161.199.93:32100      # 外部：必须连不上

# 配了 WECOM_WEBHOOK_URL 的话，发一条验证（force=1 绕过 24h 冷却）
curl -s -X POST 'http://127.0.0.1:32100/api/notify?force=1'
# {"status":"sent",...}          成功，去企微群看消息
# {"status":"needs_configuration"} env 里没配或 systemd 没重启
# {"status":"nothing_to_send"}   配置没问题，只是当前没有 warning/error 级告警

# 确认没影响原有项目
pm2 list                                              # web / video-worker 仍 online
curl -sI https://kevinai-studio.com                   # 200
curl -sI https://gen.kevinai-studio.com               # 200
node --version                                        # 仍是 v20.20.2
```

---

## 后续更新

```bash
rsync ...（同第 3 步）
cd /opt/ops-desk
sudo -u opsdesk env PATH=/opt/node-24/bin:$PATH nice -n 19 npm ci
sudo -u opsdesk env PATH=/opt/node-24/bin:$PATH nice -n 19 npm run build
sudo systemctl restart ops-desk
```

数据库在 `/var/lib/ops-desk`，不受重新部署影响。

## 备份

**这台机器上没有装 `sqlite3` 命令**，别照搬 `.backup` 的写法。

数据库开着 WAL，所以 `operations-desk.sqlite` 之外还有 `-wal`（可能有几 MB 未合并的
数据）和 `-shm`。**只拷主库文件会丢掉 WAL 里的部分 —— 恢复时看起来正常，其实少了最近
一段数据。** 停服务后三个文件一起拷：

```bash
sudo systemctl stop ops-desk

D=/var/lib/ops-desk
S=backup-$(date +%F)
for f in operations-desk.sqlite operations-desk.sqlite-shm operations-desk.sqlite-wal; do
  [ -f $D/$f ] && sudo cp -a $D/$f $D/$S.${f#operations-desk.}
done
sudo ls -la $D

sudo systemctl start ops-desk
```

恢复时同样三个文件一起放回去，缺一个就等于回到上一次 checkpoint。

（注意备份文件里 `ai_providers.api_key` 是明文，别往公开的地方传。）
