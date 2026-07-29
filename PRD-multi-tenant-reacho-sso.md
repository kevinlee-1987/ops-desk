# 多租户 + Reacho 账号打通

目标：让 Reacho-AI 的租户用自己的 Reacho 账号登录 ops-desk，看自己站点的数据。

日期：2026-07-29。三个前置决定（已定，改动它们会推翻下面大半方案）：

| 决定 | 选择 | 被否掉的选项与原因 |
|---|---|---|
| Google 数据 | 租户手动把我们的 service account 加成自己 GA4/GSC 属性的 reader | 每租户 Google OAuth 要过 sensitive scope 审核，几周起，且审核期只能挂 100 个测试用户 |
| 数据隔离 | 每租户一个 SQLite 文件 | 单库 + tenant_id 列在 SQLite 上没有 RLS 兜底，漏写一条 WHERE 就是跨租户泄漏；换 Postgres 要把 `node:sqlite` 的同步查询全部重写 |
| 身份来源 | Reacho 做授权服务器，ops-desk 做 OAuth 客户端 | 自建登录 = 重复造注册/改密/邮箱验证，且两套账号要对账 |

## 为什么不自建登录

Reacho 已经是完整的 OAuth 2.1 授权服务器（`E:\agent\Reacho-AI\backend\app\api\v1\oauth.py`）：
PKCE、动态注册、授权同意页、复用 session cookie 登录。ops-desk 一行登录代码都不用写。

关键性质：`/oauth/token` 签发的 `rcho_` token **天然绑死租户**。tenant_id 在授权码里就定了
（`oauth.py:305`），中间件从凭证本身取（`auth_tenant.py:128`，注释原文「租户来自凭证本身，
客户端无从覆盖」）。ops-desk 拿到 token 后无法冒充别家，这一层不需要我们自己保证。

## 阶段

### 0. Reacho 身份端点 —— 已完成

`GET /api/v1/me/identity`，返回 `tenant{id,name,slug,status}` + `user{id,email,name,role}` +
`scopes` + `via`。改动三处：`app/api/v1/me.py` 加端点、`app/mcp/rest_access.py` 进白名单、
`tests/test_agent_rest_access.py` 加断言。12 passed。

设计要点，改的时候别推翻：

- **scope 用 `agent:capabilities:read`**，因为它已在 `READONLY_SCOPES` 里，而 `/oauth/token`
  永远授予整个 `READONLY_SCOPES`。新造 scope 的话，每个新租户第一次调身份端点就 403。
- **role 返回真实角色**，不是 `rest_access.agent_actor` 那个恒为 viewer 的假 actor。
  那个 viewer 管的是「token 能看 Reacho 的哪些数据」，这里回答的是「这个人在 ops-desk 里
  该有多大权限」，两件事。
- **白名单必须精确匹配**。`/me/` 下面还有 inbox / conversations / schedule，前缀放行会把
  客户正文和联系方式整个送出去。测试里已经钉死这四条为 403。
- `tenants` / `app_users` 两张表不在 RLS 覆盖内（见 migration `6fd7483c8494` 的 TABLES），
  所以端点里按 id 精确取行，没有 RLS 兜底。
- 停用/注销租户在这一步 403。放过去就是一个 60 天不失效的本地会话。

### 1. ops-desk 做 OAuth 客户端 —— 已完成

`proxy.ts` 是全站唯一闸门。**Next 16 把 `middleware.ts` 改名成了 `proxy.ts`**（named export
也从 `middleware` 改成 `proxy`，运行时固定 nodejs 且不可配置）——照着旧版写会静默不生效。

新增：`lib/secrets.ts`（AES-256-GCM 密封）、`lib/session.ts`、`lib/cookies.ts`、`lib/auth.ts`、
`lib/reacho-oauth.ts`、`lib/control-db.ts`、`app/api/auth/{login,callback,logout}`、`app/login`。

几个别改坏的点：

- **matcher 必须包含 `/api`**。Next 文档的示例把 api 排除在外，照抄的话页面锁上了、
  16 个接口全裸奔，是最容易骗过自己的一种配法。
- **`sameSite` 不能收紧成 `strict`**。从 Reacho 授权页跳回回调是跨站顶层导航，strict 下
  存着 PKCE verifier 的 cookie 不会被带上，回调必然失败，且表现为「state 校验不通过」。
- **闸门在 proxy 里做真解密**，不是只看 cookie 在不在。后者要求 16 个路由各自再验一遍，
  漏一个就是洞。
- **`/api/webhooks/` 放行**：它是给外部表单服务调的，自带 `OPS_DESK_WEBHOOK_SECRET` 验签。
- 默认仍是 `single` 模式（无登录），见 `lib/auth.ts` 里为什么。切 `reacho` 是显式一步。
- **跳转一律用 `OPS_DESK_PUBLIC_URL` 拼，不要用 `new URL(path, request.url)`**。
  实测从 `127.0.0.1:32155` 进来时，Next 把 `request.url` 的 host 规范化成了 `localhost:32155`；
  跳到另一个 host 意味着刚 Set-Cookie 的会话不会被带过去，表现是登录成功后又弹回登录页、
  无限循环，而日志里一切正常。集中在 `lib/public-url.ts`。

已跑通的真链路（本地 Reacho + 演示租户 Demo Factory）：发起登录 → 授权页 → 同意 →
换 token → 读身份 → 建会话 → 带会话访问受保护接口 200。控制库落到了正确的 tenant_id，
token 密封存储（库文件里搜不到 `rcho_` 明文），有效期 60 天符合预期。
授权码重放被挡。`/me/` 下其余四个接口对 agent token 一律 403。

**token 60 天过期且没有 refresh**（`oauth.py:59` `_TOKEN_TTL_DAYS = 60`，`grant_types` 只有
`authorization_code`）。人重新点一次登录没问题，但**后台自动同步会在第 61 天静默死掉** ——
`control-db.ts` 的 `getReachoToken` / `hasEverAuthorized` 已经把「没授权」和「授权过期」
分开了，阶段 3 接同步时必须用上，别退化成一句「同步失败」。

### 2. 按租户分库 —— 已完成

`lib/db.ts` 的默认导出改成了 **Proxy**，在属性访问那一刻才解析当前租户的连接。
选它是因为业务侧有 **135 处 `db.prepare(...)`，散在 16 个文件**——改函数签名的方案里
漏改一处就是跨租户泄漏且不报错；Proxy 方案下那 135 行一个字没动。
租户从 `AsyncLocalStorage`（`lib/tenant-context.ts`）取，思路同 Reacho 的 contextvar。

- 23 张表**没加 tenant_id**，`sites.domain` 的 UNIQUE 自动变成每租户唯一（已实测两家可加同一域名）
- 库文件名由 tenant_id 直接推出，**不落库**——存一份映射就多一个可能与现实不符的真相来源，
  而对不上的后果是打开别人的库
- single 模式文件名仍是 `operations-desk.sqlite`，现有 VPS 部署零迁移
- **拿不到租户上下文时抛错，绝不回退默认库**。漏包 `withTenant` 的路由会 500 一声响，
  而不是静默读写公共库——这是分库方案唯一真正的失败模式

改造过程中暴露了三个只有多租户才看得见的既有 bug，都已修：

1. **`seedSite()` 把本机主人的 `elandbag.com` 种进每个新租户的空库**。单人版是「开箱即用」，
   多租户下就是让别人一登录就看到一个不属于他的站点。
2. **`addSite()` 没调 `initializeDatabase()`**。单人版永远有别的调用先建好表所以看不出来；
   新租户的库是全新的，第一次建站直接撞「表不存在」。已在 Proxy 取连接时统一保证建表，
   这类漏调不可能再发生。
3. **`POST /api/sites` 的裸 `catch` 把所有失败都报成「域名已存在」**——上面那个建表失败
   因此显示为「这个域名已经存在了」，排查时根本想不到该往建表方向看。现在只有真撞唯一约束才报 409。

`ensureAutoSync()` 在 reacho 模式下**明确关闭**：那个全局单例定时器的回调在请求之外跑，
没有租户上下文，一碰 `db` 就抛。按租户排期是阶段 3 的事，在那之前关掉，好过留一个
每 6 小时报一次错、看起来像「同步坏了」的循环。

询盘 webhook 在 reacho 模式下返回 **501**：请求来自外部表单服务，没有会话，而 `siteId`
只在某个租户的库里有意义。正确形态是回调地址带上租户（`/api/webhooks/leads/<租户>/<站点>`），
连同公网入口一起做。现状本就不依赖它（询盘走 Reacho CRM 拉取）。

### 3. 每租户凭证 —— 已完成

- **Reacho token**：不再读 env，改用该租户 OAuth 时拿到的、存在控制库里的 token
  （`lib/reacho.ts` 的 `credentials()`）。single 模式仍走 env，行为不变。
- **Google**：service account 仍是全局一份（这是当初的决定）。新增 `lib/google-access.ts`：
  从凭证 JSON 里读出 `client_email`，在「未配置属性」和「403 无权限」两处都附上
  「请把 <邮箱> 加成 GA4 / Search Console 的查看者」。原来那句「请配置本地 Google 凭证」
  对租户是纯噪音——他没有「本地」，也改不了服务端。
- **AI provider**：`ai_providers` 表在租户自己的库里，分库后天然隔离，租户填自己的 key。
- **WeCom**：reacho 模式下**直接关闭告警推送**。继续用那个全局群机器人，等于把每个租户的
  站点名、询盘数、告警内容推进运维方自己的微信群——这不是配置疏忽，是数据泄漏。
- **`ensureAutoSync()`** 改成按租户逐个进上下文同步（`listTenants()` → `runWithTenant`），
  串行而非并发：每个租户都要打 Google API，并发容易一起撞配额，而这是 6 小时一次的后台任务。
  单个租户失败不拖垮其余租户。

**「需要重新授权」必须与「同步失败」分开报**，这是本阶段花时间最多、也最容易被做错的一点。
触发它的有三条路径，全部已实测：

| 情况 | 返回 |
|---|---|
| 从未授权 | `needs_configuration` 「尚未授权访问 Reacho」 |
| token 过期（60 天） | `needs_configuration` 「授权已过期…请重新登录」 |
| **token 被撤销** | `needs_configuration` 「授权已失效…」 |

第三条是跑真链路时才发现的：**Reacho 签发新 token 会撤销同一客户端 + 同一用户的旧 token**。
也就是说同一个人换台设备重新授权一次，面板这边存的 token 就静默失效了——而他的登录会话
完全正常、界面一切照旧，只有后台同步在悄悄 401。原来这会报成 `failed: Reacho API returned 401`，
没有人能从这句话想到「去重新登录一下」。现在 401/403 一律归到重新授权。

### ⚠️ 一个无法在本项目内自证的依赖

**ops-desk 的 CRM 数据隔离完全押在 Reacho 打开了 RLS 上。** 本地实测：dev 环境
（`RLS_ENFORCE` 未设 → 默认 false，且以 superuser 连库）下，一个租户的 agent token
从 `/api/v1/prospects` 扫到了全库 1476 条里的 1475 条——跨了所有租户。

生产模板 `.env.prod.example` 强制 `RLS_ENFORCE=true` + `APP_DB_USER=oem_app`，
且 `main.py` 有启动断言（RLS 开着却以 superuser 连库就拒绝启动），所以正常部署没问题。

但 **ops-desk 这边没有任何办法自己验证这件事**：`/api/v1/prospects` 的返回里不含
`tenant_id`（已确认字段列表），拿不到可以断言的东西。所以这条只能当作运维前提写在这里：
**上线前必须确认 Reacho 生产的 `RLS_ENFORCE=true`**。否则本面板会忠实地把别家租户的
客资存进这家租户的库里，而且两边都不会报错。

### 4. 运行层（未做）

`node:sqlite` 的 `DatabaseSync` 是同步驱动，每个查询阻塞事件循环。单人自用无所谓，
多租户并发下要压测；扛不住再考虑 Postgres。

## 不做

- 不用 `tailscale funnel`。租户版走 nginx + Certbot 上公网，Tailscale 保留给我们自己的运维入口。
- 不做跨租户聚合看板。真要做，分库方案下需要遍历文件，届时再说。
