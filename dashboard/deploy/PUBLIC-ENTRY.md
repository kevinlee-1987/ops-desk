# 公网入口（多租户，nginx + Certbot）

给 Reacho 租户用的入口。**与 `DEPLOY.md` 的 Tailscale 方案互斥**：那套是单人自用、
面板无鉴权、靠网络层挡人；这套是面板自己鉴权、对公网开放。

对外域名：`desk.reachoai.com`。
目标机：**43.161.199.93**（也就是 kevinai-studio.com 那台，Ubuntu 24.04，user `ubuntu`）。
面板仍绑 `127.0.0.1:32100`，nginx 反代。

> 域名属于 reachoai，机器却是另一台 —— 这是刻意的。Reacho 生产机
> （124.156.196.210）上是所有租户的 CRM 数据和 Postgres，不往上面再加一个面向公网
> 的应用；而 43.161.199.93 反而更空（用了 1.0Gi / 7.5Gi，对面 3.1Gi）。
> 合并也省不下机器：kevinai-studio.com 与 video-worker 仍在这台上。

> ⚠️ **切换前必须先把 `OPS_DESK_AUTH_MODE=reacho` 配好并验证登录可用。**
> 单人模式下 16 个 API 全部无鉴权，先开公网再配鉴权 = 中间这段时间是裸奔。
> 顺序不能反。

---

## 0. 前置：确认 Reacho 生产开了 RLS

**这一步不能跳。** 面板的租户隔离在 CRM 数据这一侧完全依赖 Reacho 的行级隔离。
关着的话，A 租户会拉到 B 租户的客资，两边都不报错。

```bash
# 在 Reacho 生产机上
grep -E '^(RLS_ENFORCE|APP_DB_USER)=' /path/to/reacho/.env
# 必须是：
#   RLS_ENFORCE=true
#   APP_DB_USER=oem_app     ← 非 superuser，否则 RLS 被绕过
```

`RLS_ENFORCE=true` 但连的是 superuser 时，Reacho 自己会拒绝启动（它有启动断言）。
真正危险的是 `RLS_ENFORCE` 压根没设——那不会有任何报错。

## 1. 子域解析

在 reachoai.com 的 DNS 加一条 A 记录：

```
desk.reachoai.com   A   43.161.199.93
```

**注意这个 IP 与 `reachoai.com` 本体（124.156.196.210）不是同一台机器**，这是有意的：
面板留在闲的那台，不与 Reacho 的生产 CRM 和 Postgres 共处一机。租户看到的是
reachoai 的子域，但两边的故障互不波及。

等解析生效（`dig +short desk.reachoai.com` 返回 43.161.199.93）再往下走，
否则 Certbot 签发会失败。

### ⚠️ HSTS：先出证书，再用浏览器测

Reacho 的 Caddy 给 `reachoai.com` 发了 `Strict-Transport-Security` **带
`includeSubDomains`**。也就是说，**任何访问过 reachoai.com 的浏览器都会拒绝用明文
HTTP 连 desk.reachoai.com**。

这本身是好事（不存在明文窗口），但会造成一个很误导的现象：证书还没签好时，
你用 `http://desk.reachoai.com` 测试会直接连不上，看起来像 nginx 配错了 ——
其实是浏览器在拦。

- 用 `curl -I http://...` 验证 nginx（curl 不受 HSTS 约束），别用浏览器
- Certbot 的 HTTP-01 验证不受影响：Let's Encrypt 的验证端不认 HSTS
- 拿到证书之前不要把链接发给任何人

## 2. 生成密钥并写配置

```bash
# 会话与 token 的加密密钥
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

追加到 `/etc/ops-desk/env`（root:opsdesk 640）——**是追加，不要覆盖**，
里面已经有 Google 凭证路径、数据目录、webhook 密钥等：

```ini
OPS_DESK_AUTH_MODE=reacho
OPS_DESK_SESSION_SECRET=<上面生成的值>
OPS_DESK_PUBLIC_URL=https://desk.reachoai.com
REACHO_OAUTH_BASE=https://reachoai.com
REACHO_OAUTH_CLIENT_ID=<第 3 步拿到>
```

> 换掉 `OPS_DESK_SESSION_SECRET` 会让所有人退出登录，且**已存的 Reacho token 全部
> 解不开**（需要每个租户重新授权一次）。它不是可以随手轮换的东西。

## 3. 注册 OAuth 客户端（一次性）

```bash
curl -sX POST https://reachoai.com/oauth/register \
  -H 'content-type: application/json' \
  -d '{"client_name":"ops-desk","redirect_uris":["https://desk.reachoai.com/api/auth/callback"]}'
```

把返回的 `client_id`（`cli_...` 开头）填进上面的 `REACHO_OAUTH_CLIENT_ID`。

`redirect_uri` 必须与 `OPS_DESK_PUBLIC_URL + /api/auth/callback` **完全一致**。
以后改域名要重新注册一次——不一致时 Reacho 在授权页之前就报
「client_id / redirect_uri 无效或未注册」，看不到有用信息。

## 4. nginx 站点配置

`/etc/nginx/sites-available/ops-desk`：

```nginx
server {
    listen 80;
    server_name desk.reachoai.com;
    # Certbot 会在这里插入 301 到 https

    location / {
        proxy_pass http://127.0.0.1:32100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;   # 同步接口会跑几十秒
        client_max_body_size 8m;   # CSV 导入
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/ops-desk /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

`proxy_read_timeout` 给足：一次全量同步要打 GA4 + Search Console + URL 检查，
默认 60 秒会在页面上表现为「同步失败」，而后台其实还在跑。

## 5. 证书

```bash
sudo certbot --nginx -d desk.reachoai.com
```

Certbot 会自动改上面的 server 块加 443 和 301 跳转。这台机已经在用 Certbot
（`kevinai-studio.com` / `gen.kevinai-studio.com`），续期定时器是现成的，不用另配。

这里是**单独签一张新证书**，不是扩展现有那张：`desk.reachoai.com` 与
`kevinai-studio.com` 是两个不同的顶级域，不能合进同一张证书的 SAN 列表
（`certbot --expand` 只适用于同一张证书加同域下的名字）。

## 6. 关掉 Tailscale 的 serve

公网入口验证通过后收掉。**撤销时必须带上当初建立时的同一组参数**，否则报
`failed to remove web serve: handler does not exist`：

```bash
sudo tailscale serve --bg --http=80 off   # 建立时用了 --http=80，撤销也要带
sudo tailscale serve status               # 应显示 No serve config
```

`tailscaled` 本身不要停——SSH 兜底还靠它。

收掉后从 tailnet IP 访问 80 端口会得到 **404**（落到 nginx 默认站点），
不是「连接被拒绝」。这是正常的：面板只认 `desk.reachoai.com` 这个 Host。

> **绝不要用 `tailscale funnel`。** 它和 nginx 会变成两个公网入口，
> 而且 funnel 那条路绕过了 nginx 的所有配置。

## 6.5 把已有数据迁给你自己的租户 ⚠️

**这一步最容易漏，漏了的后果是登录后看到一个空面板。**

single 模式读的是 `operations-desk.sqlite`；切到 reacho 之后读的是
`tenant-<租户ID>.sqlite`。原来那个库不会自动变成任何人的——数据没丢，但够不着了。

先查自己在 Reacho 生产的 tenant_id：

```bash
ssh ubuntu@124.156.196.210 "sudo docker exec oem-sales-agent-prod-postgres-1 \
  psql -U postgres -d oem_sales_agent -c \
  \"SELECT u.email, u.tenant_id, t.name FROM app_users u
    LEFT JOIN tenants t ON t.id=u.tenant_id WHERE u.email='你的邮箱';\""
```

然后复制（**不要 mv**，原文件留着当回滚点）：

```bash
sudo systemctl stop ops-desk
# 先 checkpoint，否则 WAL 里的新数据不在主文件里
sudo -u opsdesk /opt/node-24/bin/node -e '
const {DatabaseSync}=require("node:sqlite");
const db=new DatabaseSync("/var/lib/ops-desk/operations-desk.sqlite");
db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close();'

sudo cp -p /var/lib/ops-desk/operations-desk.sqlite /var/lib/ops-desk/tenant-<租户ID>.sqlite
sudo chown opsdesk:opsdesk /var/lib/ops-desk/tenant-<租户ID>.sqlite
sudo chmod 600 /var/lib/ops-desk/tenant-<租户ID>.sqlite
sudo md5sum /var/lib/ops-desk/operations-desk.sqlite /var/lib/ops-desk/tenant-<租户ID>.sqlite  # 两行应一致
sudo systemctl start ops-desk
```

同租户的其他成员会看到同一份数据——这是对的，租户是数据域的边界，不是人。

## 7. 重启并验证

```bash
sudo systemctl restart ops-desk
sudo ss -tlnp | grep 32100      # 必须仍是 127.0.0.1:32100，不能是 0.0.0.0
```

逐条确认（在你自己的机器上跑）：

```bash
D=https://desk.reachoai.com

# 未登录访问接口 → 401（不是 200，也不是 302 到 HTML）
curl -s -o /dev/null -w '%{http_code}\n' $D/api/sites

# 未登录访问页面 → 307 到 /login
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' $D/

# 登录跳转指向 reachoai.com，且 redirect_uri 是 https 的正式域名
curl -s -o /dev/null -w '%{redirect_url}\n' $D/api/auth/login
```

然后用浏览器完整走一遍：打开 `$D` → 跳登录页 → 点「用 Reacho 账号登录」→
在 Reacho 授权 → 回到面板并看到侧栏显示你的租户名。

## 8. 上线后第一件事

用**另一个租户的账号**登录一次，确认它看到的是空的站点列表，而不是你的站点。
这是整套隔离唯一真正有说服力的检查，值得专门找个账号做一次。

---

## 已知的限制（不是 bug）

切到 `reacho` 模式后，这几项是**有意关闭**的：

| 功能 | 状态 | 原因 |
|---|---|---|
| 询盘 webhook | 501 | 回调地址没带租户标识，无从判断该写哪个库。询盘走 Reacho 拉取。 |
| 企业微信告警推送 | 关闭 | 那是服务端全局的一个群机器人，继续用等于把每个租户的数据推进运维方的群。 |
| 站点自动预置 | 关闭 | 单人版会预置 `elandbag.com`，多租户下等于给每个租户塞一个不属于他的站点。 |

## 常见故障

**登录后又被弹回登录页，无限循环。**
`OPS_DESK_PUBLIC_URL` 与实际访问的域名不一致（比如配了 http 却用 https 访问）。
cookie 的 `secure` 属性跟着这个变量走，不匹配时浏览器会静默丢弃会话。

**授权回调报「state 校验不通过」。**
多半是 cookie 没被带回来。检查有没有中间层剥掉 Cookie 头，或浏览器是否拦了第三方 cookie。

**某个租户的同步一直说「授权已失效」。**
Reacho 的 token 60 天到期且不能自动续期；此外**同一账号在别处重新授权也会撤销这里的
token**。解法都是让他重新登录一次面板。

**同步报权限错误。**
租户还没在 Google 后台把服务账号加成查看者。面板里「站点配置」页有引导和可复制的邮箱，
让他照着做——GA4 和 Search Console 两处都要加。
