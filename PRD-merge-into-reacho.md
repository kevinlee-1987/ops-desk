# ops-desk 全量并入 Reacho-AI —— 方案（待评审，未动代码）

日期：2026-08-30 ｜ 状态：**P0–P5 全部完成，2026-09-02 已切换，旧机已清空**
（切换记录见文末 §9；`leads` 退役的最后一步仍未做，见 P5）
前置文档：`PRD-multi-tenant-reacho-sso.md`（当初为什么分开）、`dashboard/deploy/PUBLIC-ENTRY.md`

## 决策记录（2026-08-30，Kevin）

| 问题 | 决定 | 影响 |
|---|---|---|
| 合并深度 | **全量并入**，面向全部 Reacho 租户，账号体系跟随，UI 统一 | 走 P0–P5 全程 |
| §5 Q1 复杂聚合查询 | **重写成 FastAPI**（不让 Next 直连 Postgres） | 见下方「为什么不选直连」 |
| §5 Q2 开放范围 | **先受控开放**（白名单 / 付费套餐），不一次对全部租户开 | §3.4 的处置 (a) |
| §5 Q3 AI key | **平台统一 key + 扣积分** | `ai-analysis.ts` 自己实现的四协议 HTTP 客户端整块删掉，改用 `core/llm.chat()` |

**为什么不选「Next 直连 Postgres」**：不是代码风格统一，是爆炸半径。Reacho 的前端容器
现在一个数据库凭证都没有——被攻破只拿到一个 API 客户端；给它加 pg pool 之后就直接拿到
一个数据库连接池，而且 Reacho 在 `main.py` 里那条「防止以 superuser 连库」的启动断言
**管不到 Node 那个池子**，RLS 的执行纪律会变成两种语言各写一遍。这个代价是永久的，
而重写的代价是一次性的。

**成本修正**：早先估的「直连能省 60%」是基于错误的心智模型。实测 `dashboard-data.ts`
是 403 行、42 个 `db.prepare`，**SQL 基本都是简单单表查询**，文件大只是因为行写得极长；
真正的复杂度在 TypeScript 业务逻辑里。而那些业务规则集中在 6 个纯函数模块
（attribution / traffic-quality / target-market / dates / countries / csv，合计 646 行，
不碰数据库不碰 IO），由 8 个**表驱动的输入→期望向量**测试守着，可机械转成 pytest
parametrize——重写后有真正独立的对数基准。修正后：重写比直连多约 30–40% 工作量，不是 2.5 倍。

**重写的执行顺序**（P2 内部）：① 先移植 646 行纯逻辑 + 先把 8 个测试文件的向量转成
pytest，红→绿，不碰数据库、不碰 Reacho 现有代码；② 再做数据访问层（~150 个 `db.prepare`
转 SQLAlchemy `text()`，12 个方言点逐条核对）；③ 最后装配快照；④ 影子期 JSON diff 为空才放行。

---

## 0. 一句话

把 ops-desk 从「另一台机器上的独立 Next 应用，靠 OAuth 认 Reacho 的账号」
变成「Reacho 自己的一个二级工作台 `/site`，共用同一套登录、同一个 Postgres、同一次部署」。

技术上不难的是搬页面，难的是**换隔离模型**：ops-desk 现在靠「一租户一个 SQLite 文件」做物理隔离，
28 张业务表**一列 `tenant_id` 都没有**；Reacho 靠共享 Postgres + RLS。这条切换是一次性的，
而且**失败时不报错，只串数据**。整个方案的重心都在把这一步做成可验证、可回滚。

---

## 1. 目标形态

| 维度 | 现在 | 并入后 |
|---|---|---|
| 入口 | `desk.reachoai.com`（独立域名、独立机器） | `reachoai.com/site`，Reacho 侧边栏「情报」组下一项 |
| 二级导航 | `dashboard.tsx` 里 8 个 `useState` 切的 tab | 路由式 tab 条（照抄 `CustomersTabs.tsx` 的既有模式）：`/site/overview`、`/site/traffic`、`/site/seo`、`/site/keywords`、`/site/funnel`、`/site/report`、`/site/ai`、`/site/settings` |
| 账号 | Reacho OAuth 客户端，`rcho_` token 存控制库 | 直接用 Reacho 登录态，OAuth 客户端 + 控制库 + 会话密封**整套删除** |
| 数据 | `/var/lib/ops-desk/tenant-<id>.sqlite`，一租户一文件 | Reacho 的 Postgres，28 张表加 `tenant_id` + RLS policy |
| 后端 | 20 个 Next route handler | FastAPI `/api/v1/site/*`（详见 §5 第 1 问） |
| 长任务 | HTTP 请求里同步跑 110s | Celery 任务 + `sync_runs` 状态轮询 |
| 部署 | 独立机器 systemd + nginx + certbot | 跟着 Reacho 的 Docker Compose + Caddy 一起发 |
| 面向谁 | Kevin 一人（+ 一个 tenant-2488） | 全部 Reacho 租户 |

**URL 用 `/site` 不用 `/analytics`**：Reacho 的 `/analytics` 已经被占，而且语义完全不同——
它是「人和单」的 CRM 报表（漏斗/管道/报价/人效，数据源是 Postgres 里的 prospect 和 trade_order），
ops-desk 是「站点和流量」。两个都叫 analytics 会长期被问。

---

## 2. 工作量盘点（8 个 agent 逐文件读出来的，不是估的）

| 面 | 条目 | 机械搬运 | 需重写 | 高危 |
|---|---|---|---|---|
| ops-desk 路由 | 20 | 10 | 7 | 3 |
| ops-desk lib | 34 | 28 | 5 | 1 |
| ops-desk 表 | 28 张 | 15 | 12 | 3 |
| ops-desk 页面 | 16 | 13 | 3 | 0 |
| 部署与环境 | 37 | 17 | 11 | 9 |

「机械」指有确定对应物、可批量做；「需重写」指语义不对等要人判断；「高危」指做错了不报错。

---

## 3. 六个真障碍（不是困难清单，是会卡住的）

### 3.1 【critical】隔离模型切换不可分批，失败时静默串数据

28 张表建立在「这个 SQLite 文件里只有我的数据」这个前提上，`db.prepare` 有 **135 处、散在 16 个文件**，
隔离由 `lib/tenant-context.ts` 的 AsyncLocalStorage + 文件名决定，是物理的。
换成共享 Postgres 后，每一条 SQL 的正确性都改押在 RLS 上；RLS 漏配（忘了 ENABLE、忘了 policy、
以 superuser 连库）**不会报错，只会串数据**。

`sites.domain` 现在是**全局 UNIQUE**（`lib/db.ts:64`）——搬上去后第二个想接同一个域名的租户会直接撞唯一约束。

现有 10 个测试**没有一条是隔离用例**。

**处置（推荐 a）**：
- (a) 28 张表全部加 `tenant_id`，照抄 `alembic/versions/ke4tickets0001` 的 `_rls()` 四步；
  所有 UNIQUE 改成 `(tenant_id, ...)` 前缀；应用必须以 `oem_app` 连接（不能 superuser），每事务 `SET LOCAL`；
  `db.ts:31-38`「拿不到租户上下文就抛错、绝不回退默认库」这条**必须在 Python 侧写等价断言**。
- (b) 一租户一个 Postgres schema——隔离更硬，但 Alembic 要支持多 schema，且和 Reacho 其余表无法 JOIN。不推荐。

**发布闸**：一条用 `oem_app` 连接的跨租户 pytest 用例 + 用 tenant-2488 账号登录确认看不到 tenant-1 的站点。

### 3.2 【critical】「站点」在 Reacho 里不存在，现在靠一个自由文本字段对齐

ops-desk 的 `sites` 是一等公民（23 张表带 `site_id`），Reacho 完全没有站点概念。
现在两边靠 `prospect.source` 恰好存了域名字符串来配对（`lib/reacho.ts:123` 做 `trim().toLowerCase()` 精确比较），
而 Reacho 侧 `source` 只是 `String(64)`，**没有任何约束和归一化**——大小写不同、多个空格、值改了，
询盘就从站点漏斗里静默消失。这已经是记在 memory 里的坑。

更实的问题：Reacho 已经在收网站询盘（`api/v1/inquiry_webhook.py`，按 `email_senders.webhook_token` 认租户、
`sender.domain` 认站点），但 `prospects` 表**没有任何 utm / landing_page / referrer / channel 列**。
也就是说 Reacho 现在收下的询盘，归因信息是丢掉的——ops-desk 的 `leads` 能补上这些，正是它的价值。

**处置（推荐 a）**：新建 `sites` 表（`tenant_id` + `UNIQUE(tenant_id, domain)`），
`email_senders` 与 `prospects` 都加 `site_id`；`prospects` 补 8 列（utm 五 + landing_page + referrer + channel）；
`inquiry_webhook` 顺手收下这些字段。**这件事可以最先做，而且不依赖任何其他步骤**——见 P0。

### 3.3 【high】三个长任务和 Reacho 的请求形态直接冲突

- 全量同步 `POST /api/sites/[id]/sync` 打十几个 Google 调用，实际可到几十秒，靠 nginx `proxy_read_timeout 120s` 撑着。
- AI 分析是一个贴着 120s 上限的 **110s 同步请求**（`ai-analysis.ts:287`），
  而且超时的 try 必须**包住读正文**——这些 API 先回响应头、正文慢慢传，`fetch` 0.2s 就 resolve 了，真正的等待在 `response.json()`。
- `auto-sync.ts:69` 把一个 6 小时 `setInterval` **挂在 globalThis 上，由第一个访问 `/api/sites` 的请求冷启动**。
  在多 worker 的 Compose 里这要么每个 worker 各跑一份，要么永远不跑。

Reacho 前面是 Caddy + 前端 SSR + FastAPI，为它放宽超时等于给所有租户放宽。

**处置（推荐 a）**：下沉到 Reacho 已有的 Celery。sync 与 AI 分析改成「提交 → 返回 run_id → 前端轮询」（复用 `sync_runs` 表），
定时同步改成 `beat_schedule` + `_for_each_tenant`。
**注意**：`_for_each_tenant` 的 contextvar **不会传进 ThreadPoolExecutor**——GSC 的 client 不是 async，
很可能要用线程池，那里会丢租户上下文。这是这一步唯一容易出事的地方。

### 3.4 【high】Google 授权模型在全量租户下不成立

凭证是全局一份服务账号（`lib/google-access.ts`）。当初否掉「每租户 Google OAuth」是因为
GA4/GSC 都是 sensitive scope，要过 Google 审核（周级）。这个决定在只服务 Kevin 一人时没问题，
放大到 N 个租户后有三条压力：

1. 一把私钥接进 N 个租户的数据，泄一次全泄；
2. GA4 Data API 有**每属性配额**，多租户并发同步会互相撞时间窗；
3. **每个站点仍然要租户自己手动去 GA4 和 Search Console 加一次 reader**——这一步我们无法代劳、无法自动验证。

这是「能不能全量开放」的问题，不是实现细节。

**处置**：(a) 先按受控开放（白名单 / 付费套餐），同步下沉 Celery 后逐租户串行 + 失败状态落 `sync_runs`；
(b) 同时启动 Google OAuth sensitive scope 审核（周期不属于本次合并）；(c) 干脆不开放，只给 Kevin 自己用。
推荐 (a)，把 (b) 作为后续；但**这个必须在合并 PR 之前拍板**，否则会被返工。

### 3.5 【high】每租户自带 AI key，Reacho 现在没有这个容器

ops-desk 的 `ai_providers` 是租户级的，`api_key` 用 `lib/secrets.ts` 的 AES-256-GCM 密封（HKDF 按 purpose 分域）。
Reacho 的 `app_settings` 是**全局单表**（无 `tenant_id`、无 RLS），LLM key **只有平台超管能改**
（`api/v1/settings.py:80-84` 全部 `require_platform_admin`），加密用的是 `core/crypto` 的 Fernet。
直接接过来 = 一个租户的 key 变成全平台可用。

**处置**：(a) 用 Reacho 已有的 `core/llm.chat()`，平台统一 key + 走 metering 扣积分——最省事，
但租户不能自带 key；(b) 新建 `tenant_ai_providers`（`tenant_id` + RLS + Fernet），保留自带 key。
推荐 (a) 为默认路径、(b) 为付费可选。**必须在动手前拍板**——选 (a) 的话 `ai-analysis.ts` 那套自己实现的
四协议 HTTP 客户端可以整块删掉，工作量差一个数量级。

密钥迁移的硬约束：`secrets.ts` 的密封格式 `v1.<iv>.<ct>.<tag>`（base64url + HKDF-SHA256 分域）
只剩 `ai_providers` 一张表需要，**一次性解密后重加密成 Fernet 即可**，不必在 Python 里复刻 HKDF+GCM。
（会话 cookie 和 `rcho_` token 随 OAuth 客户端一起废弃。）

### 3.6 【high】ops-desk 前端没有路由，八个页面全压在一个文件里

`dashboard.tsx` 是 52KB / 32 行——**JSX 全压在第 28 行一行 39802 字符里**。
任何 codemod / AI 编辑器对它都只能做字符串替换，diff 无法审阅。八个 tab 靠 `useState` 切，
而且拿翻译后的标签做相等比较（`active === zh.manage`）。整个应用只有 `/` 和 `/login` 两条真路由。

**处置（强烈推荐 a）**：(a) **先在 ops-desk 仓库内**把 `dashboard.tsx` 拆成 6-8 个 section 组件、
抽出 zh/en 字典、八个 tab 改成真实路由、Tailwind 4 入口降到 v3 写法。这一步全在旧仓库、旧栈上完成，
可独立跑测试、可独立回滚。(b) 边搬边拆——出问题时分不清是搬坏了还是拆坏了。

顺带的版本差：Reacho 是 Next 15 + React 18（`await headers()/searchParams` 语义相同，不是障碍），
recharts 都是 3.x（^3.8.1 vs ^3.10.1），Tailwind 4→3 唯一要人工核对的类是 `site-editor.tsx:106` 的 `min-w-56`。

---

## 4. 分期实施（每期独立上线、独立回滚）

### P0 —— 只动 Reacho，不碰 ops-desk 生产 ✅ 已完成 2026-08-30

迁移 `site0830_sites_and_inquiry_attribution.py`（`down_revision = paylink0827`），已在**开发库**
apply，未动生产。改动：

| 文件 | 内容 |
|---|---|
| `backend/alembic/versions/site0830_*.py` | 新建 `sites` 表 + RLS 四步；`prospects` 加 `site_id` 与 8 个归因列；`email_senders` 加 `site_id` |
| `backend/app/models/site.py` | 新建 `Site` 模型 |
| `backend/app/models/prospect.py` | 8 个归因列 + `idx_prospects_site` |
| `backend/app/models/email_sender.py` | `site_id` 外键 |
| `backend/app/models/__init__.py` | 登记 `Site`（漏登记会让 autogenerate 生成 `drop_table`） |
| `backend/app/api/v1/inquiry_webhook.py` | `_ATTRIBUTION_KEYS` 别名表、`_resolve_site_id`、`_capture_attribution` |
| `backend/tests/test_site_attribution.py` | 6 条用例，全绿 |

四个刻意的设计决定：

- **`domain` 用 DB 层 CHECK 强制小写**，不靠「大家记得 `lower()` 一下」——后者正是
  `prospect.source` 的现状，也正是询盘从站点漏斗里静默消失的原因。
- **唯一约束是 `(tenant_id, domain)`**，不是 domain 全局唯一。ops-desk 那边是全局唯一
  （一租户一个 SQLite 文件，没这问题），照搬会让第二个想接同一域名的租户撞约束，
  而且报错文案是「域名已存在」，租户只会以为自己的站被人占了。
- **`channel` 这一列只建不写**。归因规则（UTM medium 优先级、付费社交不能记成付费搜索、
  referrer 被剥离时靠落地页查询串兜底）是 130 行、8 条测试守着的逻辑，要在 P2 连同
  测试向量一起移植。用半套规则先算出来的是错数据，而原始信号不当场收就永远没有了。
- **首次触点归因**：`_create_lead_from_form` 会按邮箱/手机把新询盘归并到已有客资，
  所以写入用 `COALESCE(旧值, 新值)` 只填空列。同一个客户三个月后再来一次，
  拿这次的渠道盖掉第一次的，等于把「他当初是怎么找到我们的」抹掉——那恰恰是这些列唯一的用处。
- **归不了站就留空，绝不自动建站**：否则拼错的域名会各自变成一个站，租户的站点列表里
  冒出一堆他没加过的条目。

`_capture_attribution` 整个吞异常：归因是锦上添花，不能让一条询盘因为写归因失败而丢掉。

回滚 = `alembic downgrade paylink0827`，现有功能零影响。

> ⚠️ 2026-08-30 发现 Reacho-AI 仓库有**并发改动**：`poolhide0830_shared_lead_hidden.py`
> 在 `site0830` 之后 4 分钟出现并挂在它下面，另有 `pool.py` / `mcp/tools.py` /
> `shared_lead.py` / `frontend/app/pool/PoolClient.tsx` 未提交。链是线性的、无冲突，
> 但后续每一期开工前都要先确认那边的状态。

### P1 —— 只动 ops-desk 仓库，仍跑在原机原 SQLite ✅ 结构部分已完成 2026-08-30

| 产出 | 说明 |
|---|---|
| `lib/i18n.ts` | zh / en 两张字典。中文从 `\uXXXX` 转义**解回真字符**——原来改一句文案要先解码才知道自己在改什么。`Dict` 由 zh 推导、en 声明成同一类型，**少一个键编译不过** |
| `app/components/format.tsx` | `sourceLabel` / `timeAgo` / `percent`，四个 section 共用，避免复制三份后口径漂移 |
| `sections/overview-section.tsx` | 225 行 |
| `sections/manage-section.tsx` | 189 行。5 个只服务本页的表单 `useState` 一并搬进组件自己身上 |
| `sections/detail-section.tsx` | 467 行。逐行比对确认与原文**字符级一致**（除转义还原） |
| `sections/seo-section.tsx` | 517 行。498 行中 485 行字节一致，13 行差异全部是转义还原处 |
| `app/(desk)/` + `desk-shell.tsx` | 8 条真实路由 + 共享外壳 |
| `tailwind.config.js` / `postcss.config.mjs` / `globals.css` | Tailwind 4 → 3.4.19（对齐 Reacho 的 ^3.4.17） |

**那个 39802 字符的单行 JSX 没有了。**

三处刻意的行为变化：

- **切语言不再把你踢回总览。** 原来 `active` 存的是**翻译后的中文标签**，切语言会让所有
  `active === zh.xxx` 比较落空、内容区一片空白，所以必须重置。路由化之后这个耦合不存在了。
- **「站点配置」不再是假标签**（原来是把 `active` 设成 `"站点配置"` 这个字符串），
  它成为 `/manage` 下的子视图，后退键行为符合预期。
- **建站表单的草稿状态**从外壳搬进了 `ManageSection`——外壳不该替某一个页面存表单草稿。

共享数据放在 layout 而不是每个 page：App Router 在标签间做客户端导航时不重挂载 layout，
**否则每切一次标签就重跑一遍那次 34KB 的聚合查询**。

验证：`eslint` 零告警；`next build` 通过（8 条页面路由全部出现在产物里）；
69 个单元测试全绿；生产 CSS 23.9KB，逐个确认面板实际用到的类都在
（`min-w-56` / `min-w-40` 在 v3.4 里存在，盘点时标的那条风险不成立）；
起真实服务逐条 curl，8 条路由全 200，且 `/manage` 渲染出真实站点数据。

**P1 清理项**（逐条核实后处理，2026-08-30）：

- **删三张死表** ✅ 28 → 25。`gsc_query_metrics` / `gsc_page_metrics` 是早期「按天存 GSC 词与页面」
  的设计，被 `gsc_*_window_metrics` 取代后建表语句和读取方留了下来，**全代码库零写入方**；
  `alerts` 表同样零读零写（告警是 `dashboard-data.ts` 每次现算的）。
  **存量库不发 DROP**：一条 DROP 迁移要作用到所有租户库上，为几张废表担那个风险不值得。
  并入 Reacho 时新库直接不建。

  > ⚠️ **更正（P2 时核实数据后）**：上面写「三张表都是空的」是**从代码推的，没核实数据，
  > 这句是错的**。实际只有 `alerts` 是 0 行；`gsc_query_metrics` / `gsc_page_metrics`
  > 在本地库里各有 **632 / 628 行**，日期覆盖 2026-07-23 ~ 07-24 —— 那套按天设计是
  > 07-24 被 window 表取代的，留下两天残留。window 表从 07-24 起有完整数据，
  > 所以并入时真正丢掉的是 **07-23 一天的逐词/逐页明细**（逐日总量仍在
  > `gsc_daily_metrics`，04-26 起）。结论不变，但这是有意取舍，不是「反正是空的」。
- **两路恒空的 AI 输入** ✅ 与上一条是同一个发现：`ai-analysis.ts` 把那两张没有写入方的表
  当成两路输入，模型一直收到的是两个空数组。已删除（连同只服务它们的 `gscDimension` helper）。
  ⚠️ **但这暴露了一个真缺口**：模型因此**没有**逐词、逐页的搜索表现数据，而数据其实存在于
  `gsc_query_window_metrics` / `gsc_page_window_metrics`——只是那两张是快照表
  （`snapshot_date` + `window_days`），给不出本期/上期对比，接进来要照 `queryPages` 的做法
  单独说明窗口。**要不要补是一个独立决定**，见 §5 新增的第 9 问。
- **日期拼接收敛** ✅ 新增 `lib/dates.ts` 的 `dayStart()` / `dayEnd()`，替换散在 5 个文件的
  21 处字面量拼接。库里有两种日期口径（GA/GSC 存 `YYYY-MM-DD`，`leads.created_at` /
  `orders.ordered_at` 存完整 ISO），拿前者直接比后者会把边界那天整天漏掉。
  配了 5 条断言的单元测试（70 个测试全绿）。P2 这两列变成 `TIMESTAMPTZ` 时只改这两个函数。
- **统一布尔列** ❌ **核实后不成立，未改动**。`enabled` / `qualified` / `responded` /
  `manual_status` 四列全是 `INTEGER NOT NULL DEFAULT`，SQL 里一律 `=0` / `=1`，
  TS 边界显式 `? 1 : 0`——已经是一致的。这条实际上是 P2 迁 Postgres 时「选 INTEGER 还是
  BOOLEAN」的决定，不是当下的清理项。

**搬运中发现的两个原有 bug，按「只搬不改」原则未修**：

- `detail-section`：中文副标题写死「以近 28 天为统计窗口。」，英文那支用的是 `rangeText(rangeDays)`。
  切到 7 天或 90 天时中文界面仍显示「28 天」。
- `seo-section`：同类问题，中文写死「最新 90 天统计快照」。

回滚 = git revert + 原部署脚本重发。

### P2 —— 换库 🔶 建表已完成 2026-08-30，后续步骤待你定（见下）

**已完成：24 张表进 Postgres**（`opsdesk0830_site_metrics_tables.py`，commit `80c6ed3a`）。
`sites` 在 P0 已建，这里是挂在它下面的其余 24 张。逐表核实：25 张表全部
`tenant_id` + `RLS on` + policy 1 条。

一处强制改名：ops-desk 的 `orders` → **`site_orders`**。Reacho 已经有一张 `orders`
（订阅/积分支付订单，`app/models/order.py`），同名不同物。24 张表逐个比对过，
这是**唯一**一处真撞名。ops-desk 侧 SQL 要跟着改。

四个类型决定：`site_id` TEXT→INTEGER（唯一需要翻译的字段，靠迁移脚本建旧→新 id 映射）；
业务主键保持 TEXT（改 SERIAL 要多一轮 id 重映射，换不来好处，P5 retire 时再说）；
日期分 DATE / TIMESTAMPTZ 两种（对应库里本来就有的两种口径）；
`raw_json` / `sources` 保持 TEXT 不转 JSONB（只被整存整取，转了换不来查询能力，
却让任何一行历史脏数据都能让整次迁移失败）。
`alert_notifications` 主键 `key` → `(tenant_id, key)`：不带 tenant_id 会让一个租户的
告警冷却静默压住另一个租户的同名告警。

---

#### ⚠️ P2 原计划「换库不换语言」经核实代价过高，建议改形

**核实到的事实**：ops-desk 的数据层**整个是同步的**——`dashboard-data` / `funnel-data` /
`weekly-report` / `keywords` / `leads` 五个模块导出 15 个函数，**没有一个是 async**；
`node:sqlite` 的 `DatabaseSync` 是同步 API，而 Node 生态里的 Postgres 客户端（`pg`）只有异步。

所以「TS + Postgres」这个中间态要求：135 个 `db.prepare` 调用点、15 个导出函数、
`dashboard-data.ts` 里那一堆同步小闭包（`sum()` / `daily()` / `capped()` / `realLeads()`）
全部改成 async，再级联到所有 route handler 和 `(desk)/layout.tsx`。
**而这些 TypeScript 在 §5 Q1 已拍板的 Python 重写里全部删掉**——是一次性废弃工作。

原计划选这个中间态的理由是「同时换库又换语言，数字对不上时无法二分定位」。
但**二分不是只有这一种做法**：

> **建议改成**：不动 ops-desk 的 TS 与 SQLite（它继续跑在原机，作为**对照基准**），
> 直接建 Python 读取层，用同一个窗口跑两边、diff JSON。
> 老系统全程不变、零风险，而且是真正的 A/B——比「先造一个中间态再比」更干净。

改形后的 P2：

| 步骤 | 内容 | 状态 |
|---|---|---|
| P2a | Alembic 建 24 张表 + RLS | ✅ 完成 |
| P2b | SQLite → Postgres 单向数据搬运脚本（幂等、可重跑，切换前再跑一次） | ✅ 完成 |
| P2c | Python 读取层 + 对数工具（同窗口跑两边，JSON diff 必须为空） | ✅ 完成（2026-09-01 复跑 24 组 0 差异） |

#### P2c 已完成 2026-08-30

**① 规则层**（`bd6cf429`）：7 个纯函数模块从 TS 移植，48 个 pytest 用例全绿。
断言逐条核对：45/45、21/21、26/26、30/30、53/53，一条不少。

**② 取数层 + 四个快照**（`9b96b420` / `279c0f7e` / `def83687` / `680a15f8`）：
`query.py` + `funnel` / `weekly_report` / `keywords` / `dashboard`，约 2900 行。
取数层刻意用 `text()` 写裸 SQL 而不是 Reacho 惯用的 ORM——验收标准是逐条对得上数，
ORM 会把我们正要比对的表达式藏起来。

**③ 对数结果**（两个站 × 四个端点 × 三个窗口）：
`keywords` / `report` **全部 0 差异**；`funnel` / `dashboard` 剩下的差异**全部是并列行在
`LIMIT` 截断边界上的取舍不同**——已逐项核实：按国家名（而非位置）比对时，两边都有的
国家其 `isTarget` 和 `users` 完全一致；数值序列逐位相同，差异只落在并列组内。

对数工具的两个设计决定值得记：
- **`generatedAt` 这类字段不比取值，但不是静默跳过**——仍校验两边有值且形状一致，
  并显式打印出来。悄悄忽略字段正是对数工具最容易骗人的地方。
- **站点主键（TEXT→SERIAL）不豁免，而是按 domain 对出映射后改写旧侧再比**。
  跳过只是不看；改写则验证了同一个映射在它出现的每一处都成立。

**④ 对数工具抓出的真问题**（不是推理出来的）：

- **搬运脚本原本是「合并」不是「镜像」**。`site-sync.ts:143` 重写 GA 维度表前会先
  `DELETE` 整个窗口，GA4 事后重新归因时某天的某个渠道行会**从源库消失**；只增不删的
  upsert 让目标库留下幽灵行，`Unassigned` 用户数对成 2 vs 8。已改成按 tenant_id
  清空再整表写入。**这个 bug 只在重复跑时显形，而重复跑正是切换当天要做的事。**
- **影子期必须搬运与对数背靠背**：跑对数时旧面板还在自动同步，`data_import_runs`
  从 61 涨到 64，「错位一行」看着像移植 bug，其实是基准在动。

**⑤ 三条清单外的方言坑**（都只在运行时炸或静默出错）：
`date` 列传字符串报 `'str' object has no attribute 'toordinal'`（看不出跟日期有关）；
`HAVING` 里用输出别名 SQLite 允许而 PG 报 `column does not exist`；
驼峰别名 `AS monthlySearches` 被 PG 折成小写，取不到键。
另有 `CAST(x AS REAL)` 不能翻成 `::real`（PG 的 real 是 4 字节，ctr 会从第 8 位开始差）。
| — | ops-desk 的 TS 在切换前**一行不改**，继续读 SQLite | — |

净效果：省掉整个 sync→async 改造，安全性不降反升（对照基准是没被动过的生产代码）。

#### P2c 对数验收通过 2026-09-01

**这次是重新跑一遍闸门，不是复述 08-30 的结论。**先按「搬运与对数背靠背」的规矩
重来一遍：旧面板自 08-31 起又自动同步过（`ga_country_metrics` 从 738 涨到 760 行），
所以先让旧面板把当天的同步跑完、落定，再重跑镜像搬运（25 张表行数逐表一致、
37 项值核对 0 差异），然后才对数。

**闸门结果：2 站 × 4 端点 × 3 窗口 = 24 组，全部 0 差异。**
`generatedAt` / `alerts[].createdAt` 照旧只校验形态、显式打印，不比取值。

**第一轮复跑抓出一条 08-30 漏掉的**：`keywords / elandbag.com / 90 天` 报
「元素完全相同但顺序不同」——`df7ca82` 那次「ORDER BY 全部补上确定次级键」漏了
`keywords.ts:231`。核对数据后确认不只是显示顺序：90 天窗口里 `/factory.html` 与
`/blog.html` 都是 58 次浏览，另有两页并列 14 次**正好卡在 LIMIT 20 的第 20/21 位**——
并列一变，**取到哪几页**都会变。

顺着这条把两边的 ORDER BY 逐条对了一遍，旧侧还差 12 处（新侧移植时都已补上），
全部按「新旧两边同改」补齐：

- `keywords.ts`：承接页 `page_url ASC`、trends 序列 `country`（rising() 取的是序列
  最后一条，顺序变结论就变）、词库 `keyword`、页面浏览 `page_path ASC`、
  落地页分组 `landing_page ASC`
- `weekly-report.ts`：排名变化 `c.query ASC`、渠道 `SUM(users) DESC, channel ASC`、
  超期询盘 `id ASC`（同批导入的 `created_at` 可能完全相同）、同步失败 `r.source ASC`、
  机会词 `k.keyword ASC`、零询盘页 `page_path ASC`、最近同步 `source ASC`
- `dashboard-data.ts`：未收录 URL `url ASC`、排名变化 `c.query ASC`、
  同步失败 `si.name ASC, r.source ASC`、SLA 告警 `si.name ASC`

补完再跑，24 组全绿。**这条也说明「上次全绿」不能当结论用**：闸门要在每次改动后
重跑，而不是引用一次历史结果。

#### P2b 已完成 2026-08-30（Reacho commit `86ce3c4f`）

两个脚本配套：`scripts/import_ops_desk_sqlite.py`（搬）+ `scripts/verify_ops_desk_import.py`（验）。

- **幂等**：全部 `ON CONFLICT DO UPDATE`。切换那天要在停服后再跑一次补上影子期新增的行，
  所以「只能跑一次」的脚本不合格。本地重复跑已验证不产生重复行。
- **列映射从目标库 `information_schema` 反查**，不手写 200 列对照表——手写漏一列不报错，
  只会让一列静默变 NULL，而搬的是历史指标，少一列没人看得出来。
- 本地实测：**25 张表行数逐表一致，37 项值核对 0 差异**。

**值核对脚本抓出了一个真 bug，所以它进了仓库**：`sitemap_status.submitted`
**不是布尔，是 sitemap 里的 URL 条数**（实测 278 / 262）。第一版建表按名字当布尔搬，
278 变成 `true`——SEO 页的「已提交」会从 540 变成 2，页面照常渲染、数字看着也合理，只是全错。

这条给 P2c 定了个标准：**行数相同不等于值搬对了**。SQLite 那边日期是字符串、布尔是 0/1，
转类型转错了行数照样对得上。所以核对要挑能暴露类型错误的聚合——数值列比 SUM/MAX
（精度丢失会露馅）、日期列比带毫秒的 MIN/MAX 文本（时区偏移或截断会露馅）、
布尔列同时比 `SUM` 与 `FILTER` 计数（只有真是 0/1 才相等）。

28 张表按 `tenant_id` + RLS 迁进 Reacho 的 Postgres（Alembic 一条 initial revision，
把四次 addColumn 补的列并进初始建表，三个懒执行的数据迁移改成一次性 data migration）；
**ops-desk 仍是 Next**，改用 `oem_app` 角色连 Postgres 并每事务 `SET LOCAL`。
设一段影子期：新旧两套并行跑、比对快照数字（用户 / 点击 / 展现 / 询盘 / 漏斗四层）。
回滚 = 环境变量切回 SQLite，`/var/lib/ops-desk` 全程不动。
**发布闸**：跨租户隔离用例 + tenant-2488 账号实测。

> 这一期是全案的分水岭。之所以「换库不换语言」，是因为把 40 个复杂聚合查询
> （dashboard-data 34KB + weekly-report 15KB + keywords 17KB + funnel-data）
> 同时换库又换语言，出了数字对不上的问题将无法二分定位。**见 §5 第 1 问。**

### P3 —— 长任务下沉 ✅ 后端与同步任务态完成 2026-09-01（AI 分析页面移植留 P4）

site sync、reacho 同步、AI 分析改成 Celery 任务 + 状态轮询；
auto-sync 从「请求冷启动 setInterval」改成 `beat_schedule` + `_for_each_tenant`。
回滚 = 保留旧的同步端点并用开关切回，两条路径共存一个版本周期。

#### 已完成（Reacho 侧新增 `services/site_sync/` + `tasks/site_sync_tasks.py`）

| 步骤 | 内容 | 状态 |
|---|---|---|
| P3a | 任务骨架：`site_sync` / `site_ai_report` 两个任务 + `tick_site_sync` beat（每小时看一眼，到期判据仍是 6 小时） | ✅ |
| P3b | GA4 / Search Console / 索引检查移植（九份报表 + 三个窗口 + 每轮 40 条 inspect） | ✅ 真实数据跑通 |
| P3c | 询盘同步：不再走 HTTP，直读同库 `prospects` | ✅ |
| P3d | AI 分析下沉 + 计费动作 `ai_site_report` | ✅ |
| P3e | 提交/轮询 API（4 个端点）+ 前端同步任务态 | ✅ |
| — | AI 分析的**页面**（选模型、看报告）随其余页面在 P4 移植 | ⬜ |

**§3.3 点名的那个坑（contextvar 不进线程池）在这一版结构上就不存在了。**
原计划要用 `google-api-python-client`，那套客户端是同步阻塞的，放进任务就得丢线程池，
而租户上下文不会跟过去 —— RLS 失明不报错，只会让任务看不到数据或看到别人的。
改用 `httpx.AsyncClient` 直接打三个 REST 端点后全程单线程单事件循环，
顺带省掉两个新依赖（只留已有的 `google-auth` 取 token）。

**询盘同步少了一整段。** 旧实现拿 `rcho_` agent token 打自己的 REST 列表接口、翻页
最多一万条、再在内存里按 source 过滤。同库之后一条 SQL 就够，跟着消失的是：60 天到期
且不能续期的 token（每个租户都注定在第 61 天走到那条分支）、「同一账号在别处重新登录
会撤销这里的 token」这条隐蔽失效路径、以及翻页上限。
**但过滤口径逐条保住**：`source` 恰好等于站点域名、且 `archived_at IS NULL` ——
后者是旧实现走列表接口默认参数带来的，直连数据库时「默认过滤」不存在，
不显式写出来就等于悄悄把漏斗第一层的分母放宽了。

#### 写入路径的对数（这次不是只测「跑通」）

用 elandbag.com 的真实数据跑了一次完整同步（79 秒，正是它不能待在 HTTP 请求里的原因），
再把新实现写进 Postgres 的行与旧面板写进 SQLite 的行逐行比：

| 表 | 旧 | 新 | 差异 |
|---|---|---|---|
| ga_daily_metrics | 74 | 74 | 0 |
| gsc_daily_metrics | 77 | 77 | 0 |
| ga_page_metrics | 961 | 961 | 0 |
| ga_channel_metrics | 186 | 186 | 0 |
| ga_country_metrics | 354 | 354 | 0 |
| ga_source_metrics | 192 | 192 | 0 |
| ga_outbound_clicks | 26 | 26 | 0 |
| gsc_query_window_metrics | 2747 | 2747 | 0 |

这一遍同时验掉了两处最容易错的：**先清窗口再整表写**（GA4 让已归因的行整行消失，
只 upsert 会留幽灵行）与**页面归一化后先合并再写**（1004 行 GA 明细合并成 961 行）。

#### Q4 拍板落地（2026-09-01：同步不计费、AI 分析计费）

- **同步不计费，改用配额**：每站每天 12 次，自动同步（6 小时一次，占 4 次）也计入，
  超了回 429 并把原因说清楚。按次扣积分会让人为了省积分不同步 —— 面板的数字一旦
  不新鲜就不可信了，那比省下的几分钱贵得多。
- **AI 分析计费**：新增 `ai_site_report`，与 `ai_background` / `ai_draft` 同族按次收。
  预扣在调用之前、失败与「模型返回空文本」都退回 —— 没拿到结论不该扣钱。
  ⚠️ **单价还没定**：`credit_prices` 里没有这一行就是免费（`_price` 返回空即不扣），
  上线前要在后台把价定了，否则护栏形同虚设。

#### 一并处置的旧账

- **D1 询盘源没有搬**（§5 Q6 的落地）：它依赖一个全账号的 Cloudflare D1 读 token，
  多租户下不成立；网站表单的归因信息现在由 Reacho 自己的 `prospects.utm_*` 承载。
- **`ai_providers` 表进入退役状态**（§3.5）：AI 分析改走 Reacho 的 `core/llm.chat()`，
  provider/model 按功能配、key 从 app_settings 或 env 取。P5 收尾时删表。

#### 需要你决定 / 需要你的手

1. **要不要把 `prospects.utm_*` 接进询盘归因？** P0 建的那几列现在就在同一张表里，
   技术上随手就能带上，接上之后询盘就不再全是「未知」渠道了。**但它会当场改变历史
   询盘的渠道分布**，是业务口径变更，不该由一次移植顺手做掉。
2. **Reacho 的 `.env` 要加 `GOOGLE_APPLICATION_CREDENTIALS`**（本次验证是用环境变量
   临时指向 ops-desk 那份服务账号跑的，没写进 .env）。
3. **prod 要起 `celery beat`**，否则 `tick-site-sync` 不会跑，自动同步等于没有。
4. **`ai_site_report` 的单价**（见上）。

#### 现状与验证

- 新增 14 个 pytest 用例（写入层 9 + AI 分析 5）+ 3 个端点用例，全绿；
  相关既有用例（billing / admin / site rules / attribution）46 个全绿。
- 本地 dev 库在验证后已用搬运脚本还原成 SQLite 的镜像，P2 的对数基线未被污染。

### P4 —— 登录与挂载 🔶 Reacho 侧挂载完成 2026-09-01，旧仓库的拆除**未执行**（见下）

#### 已完成（都在 Reacho 侧）

| 项 | 内容 | 状态 |
|---|---|---|
| 页面挂载 | `/site` 六个页签：仪表盘 / 漏斗 / 关键词 / 周报 / **AI 分析** / **站点管理** | ✅ |
| 两份导航清单 | `Sidebar.tsx` 的 `NAV_GROUPS`（已有）+ `CommandPalette.tsx` 的 `NAV`（本次补） | ✅ |
| AI 分析页 | 提交 → 轮询 → 渲染，接的是 P3 下沉好的任务；旧页那一整块「模型接口配置」不再需要 | ✅ |
| 站点管理页 | 建站 / 改 GA4 属性与 GSC 资源 / 删站（要求原样敲域名）+ 服务账号邮箱 | ✅ |
| 站点 CRUD 接口 | `POST/PATCH/DELETE /site/sites` + `GET /site/google-access`，**admin 档** | ✅ |
| 鉴权 | 无需逐个路由挂 —— `AuthTenantMiddleware` 对所有 `/api/` 业务路由统一 401；前端 `/site` 不在 `PUBLIC_PATHS` | ✅ 已核 |

**没有站点 CRUD 之前，`sites` 是一张只能靠 DBA 写的表**（现有两个站是搬运脚本导进去的）。
挂载不只是「页面能打开」，还得包括新租户自己走完接入：建站 → 拿服务账号邮箱去 Google
授权 → 填属性 ID → 同步。所以管理页在一个站都没有时也必须能进 —— 外壳原来那句
「还没有站点」会把新租户挡在门外，这次改成提示与内容并存。

#### 顺带修掉的两个真问题

1. **AI 分析结果曾是一条跨租户读路径。** 结果按 `task_id` 从 Celery 的 result backend
   取，而 **RLS 在那里不存在** —— 其余站点端点的隔离全靠取数走数据库兜着，这一条不走。
   `task_id` 是 uuid，但「猜不到」从来不是隔离。现在任务结果里带 `tenantId`，端点比一次，
   对不上回 404（不是 403：告诉对方「有这么个任务但你不能看」本身就是信息泄漏）。
   缺 `tenantId` 的旧结果也不放行。
2. **域名必须转小写**。`sites` 上有 `CHECK (domain = lower(domain))`（P0 为「按域名对齐
   `prospects.source`」定的），而旧实现的建站接口不转 —— 用户填 `ElandBag.com` 会撞在
   约束上，报出来的是一句数据库错误。新接口在入口处归一化（连 `https://` 和结尾斜杠一起）。

删站也不再手写「要清哪些表」的清单：24 张指标表的外键都是 `ON DELETE CASCADE`。
旧实现在代码里维护那份表名清单，加一张新表忘了同步就会留下孤儿行。
**`prospects` 不跟着删**（外键是 `SET NULL`）—— 站点是面板这一侧的概念，
删掉它不该顺手删掉 CRM 里的客资。

#### ✅ 旧仓库的拆除：清单已列，**2026-09-02 已按序执行**（见 §9）

> 下面这段写于 2026-09-01，当时刻意没执行，理由是「回滚方案正是域名指回旧机」。
> 第二天新栈在生产上跑通、归因链路验通之后，Kevin 拍板不等观察期，按这个顺序执行了。

PRD 原文要求删掉 ops-desk 的 OAuth 客户端整套与 single 模式的四处分支，且**必须一起删，
漏一处就是无鉴权路径**。这件事**不能在切换之前做**：ops-desk 现在还在 VPS 上服务 Kevin，
而本期的回滚方案正是「域名指回旧机、旧 systemd 服务不停」。先删就等于把回滚路径拆了。

所以它归入**切换日清单**，按这个顺序：

1. 停 ops-desk 的自动同步（先停写，避免两边同时往各自的库里写）
2. 最后一次跑搬运脚本（`import_ops_desk_sqlite.py`，幂等，补上影子期新增的行）
3. 再跑一次对数闸门（2 站 × 4 端点 × 3 窗口，必须 0 差异）
4. `desk.reachoai.com` 改成 302 到 `/site`，**保留至少一个版本周期**
5. 观察一个版本周期；期间旧机与旧 systemd 服务保持不动
6. 确认无回滚需求后，再在 ops-desk 仓库里**一次性**删掉：
   `proxy.ts`、`app/api/auth/*`、控制库的 `reacho_tokens`、`secrets.ts` 的会话密封，
   以及 single 模式的四处分支（`seedSite`、`reacho.ts:66` 的 env token、
   `proxy.ts:22` 的放行、`page.tsx:12` 的免会话渲染）

#### 还需要你的手

1. **Caddy 上的 302**（第 4 步）——属于线上入口配置，我没有动。
2. **`GOOGLE_APPLICATION_CREDENTIALS` 写进 Reacho 的 `.env`**（P3 遗留的同一条）。
3. **谁能建站**：现在是 admin。如果希望业务员也能自助接站，改
   `core/permissions.py` 里那条注释指向的路由权限即可。

#### 现状与验证

- 前端 `tsc --noEmit` 与 `eslint app/site` 干净（只剩 `report/page.tsx` 一条既有的 unused 警告）。
- 站点端点用例 24 个全绿（新增站点 CRUD 4 个 + AI 结果跨租户 1 个）。
- **改动碰到了对数验收过的读取层**（`SiteRow` 加了两列给管理页用），
  所以按规矩把 P2 的闸门整套重跑了一遍：**24 组仍然 0 差异**。

### P4 —— 原始计划（保留原文）

删掉 OAuth 客户端整套（`proxy.ts`、`app/api/auth/*`、控制库的 `reacho_tokens`、`secrets.ts` 的会话密封）
与 single 模式的**四处分支**（`seedSite`、`reacho.ts:66` 的 env token、`proxy.ts:22` 的放行、
`page.tsx:12` 的免会话渲染）——**必须一起删，漏一处就是无鉴权路径**。
`ai_providers` 的 key 按 §3.5 拍板结果落位；页面挂进 Reacho 前端 `/site`；
`Sidebar.tsx` 的 `NAV_GROUPS` 与 `CommandPalette.tsx` 的 `NAV` **两份清单都要登记**。
`desk.reachoai.com` 保留 302 到新路径一段时间当回滚兜底。
回滚 = 域名指回旧机，旧 systemd 服务在这一期结束前不停。

### P5 —— 数据源收敛与收尾 🔶 可逆的两项已完成 2026-09-01，其余卡在切换与一个待拍板

原计划五件事，现在的状态：

| 项 | 状态 |
|---|---|
| 砍掉 ops-desk → Reacho 的 HTTPS 同步链路 | ✅ P3 已做（`inquiries.py` 直读同库） |
| 废掉 `analytics.py` 的旧漏斗 | ✅ 本期完成 |
| `prospects` 的渠道归因落位（`leads` 退役的前置） | ✅ 本期完成 |
| D1 询盘源 | ✅ P3 已处置（未移植，§5 Q6 落地） |
| `leads` 表退役并入 `prospects` | 🔶 口径已拍（(a)）；视图与闸门已就绪，**切读取层等生产比对** |
| 企微告警 | ⬜ §5 Q8 仍未拍板 |
| 停旧机、归档数据目录 | ⬜ 切换日，且**不可回滚** |

#### 本期完成的两项

**① 报表页漏斗收敛。** Reacho 内部有两套口径不同的漏斗（§6 记过）：`analytics.py`
自己算一套，`dashboard.py` 在 2026-07-28 重做过一套并写明旧口径「跟实际对不上」，
但报表页照旧用旧的。实测差多少（dev 库 4664 条客资）：

| 层 | 旧（analytics） | 新（dashboard） |
|---|---|---|
| 打底 | 4664 | 1814 |
| 报价 | 4 | 15 |
| 寄样 | 4 | 14 |
| 下单 | 3 | 10 |

打底把归档和测试 source 的客资也数了进去，各层又只认「当前停留」——
报过价又标流失的客资从「报价+」掉出去。两个方向的错叠在一起，转化率差一个量级。
现在两页共用一份实现。返回结构没变，xlsx 导出照常，前端的层名字典本来就两套都有。

**② `prospects.channel` 从「只建不写」变成真的写。** P0 建了那几列却留空，注释写着
「归因规则要在 P2 连同测试向量一起移植过来，用半套规则先算出来的是错数据」；
规则在 P2c 移植完了（48 条向量），所以这期补上：webhook 落完信号之后按**合并后**的
值算渠道，另配一个回填脚本（`--dry-run` 先看分布）。

> ⚠️ **开发库里一条归因信号都没有**（4664 条客资的 utm / 落地页 / referrer 全空，
> 表单 webhook 没在这边跑过），dry-run 出来 100% 是「未知」。所以这个回填要在**生产**
> 上跑才有意义；如果生产上也是绝大多数未知，该查的是归因链上游（表单有没有把 UTM
> 带上来），而不是继续补 channel。

#### ✅ 口径已拍：(a)，2026-09-01

**Kevin 选 (a)**：漏斗继续只看「站点来的询盘」，不扩成 CRM 全量。
按这个口径，`leads` 退役的前两步已经落地：

**① `site_inquiries` 视图**（迁移 `opsdesk0901`）。跟今天的 `sync_inquiries`
逐字段对齐 —— 过滤是 `LOWER(TRIM(source)) = sites.domain AND archived_at IS NULL`，
派生字段照抄同一套算法。做它的理由不只是「少一张表」：`leads` 是同步出来的副本，
**刚进来的询盘要等下一轮同步（最长 6 小时）才出现在漏斗里**，视图是现算的。

**② 切换闸门**（`scripts/diff_site_inquiries.py`）。标准是**除 channel 外 0 差异**：
channel 是这次退役唯一故意变的一列（旧同步进来的渠道一律「未知」，现在是真算过的），
其余任何字段的差异都算 bug。

已经在开发库上跑通一次：先跑 `sync_inquiries` 让两边变成同一批人，再比 ——
**300 条共有行 × 19 个字段，0 处差异**。跑完把镜像还原了，P2 的对数基线没受影响。

**三处数据其实有、但视图照旧留空**：`first_response_at` / `message` / `name`。
打开 `first_response_at`（从 interactions 算首次回复时刻）之后，「响应时长中位数」
才第一次有意义 —— 今天它恒为 NULL，那个指标实际只算了 2 条 D1 来源的询盘。
但那会改数字，该作为独立改动，混在退役里就说不清哪个差异来自哪次改动。

#### ✅ 生产实跑（2026-09-01 晚）：新栈在生产上通了，闸门也真的比出了东西

当天晚些时候把 P3–P5 全部部署到生产并逐步跑通。按第 1–5 步的顺序：

| 步 | 结果 |
|---|---|
| 1 部署 | master @ `3d2f9a8`，迁移到 `opsdesk0901`（视图与国家表已建） |
| 2 建站 | 两个站按旧面板原参数建好（GA4 541628978 / 513415341，时区、目标市场一并搬） |
| 3 同步 | **两个站 success**：GA4 75/90 天、GSC 214/704 词、索引各查 40 条、询盘 31/11 条 |
| 4 归因转发 | 仍未配（见下） |
| 5 历史搬运 | 快照搬进生产，25 张表逐表核对 0 差异（含 43562 行 query×page） |

**服务账号那一步比预想省事**：旧面板用的 `b2b-operations-reader@…` 本来就是两个站的
reader —— 把同一份凭证给 Reacho，「配凭证」和「去 Google 授权」一次解决，
不用进 Google 后台。为此加了一条 `GOOGLE_CREDENTIALS_JSON`（生产的后端镜像是 COPY
进去的、仓库没挂进容器，放文件要么烤进镜像要么多挂一个卷）。

##### 生产暴露的一个 bug：任务提交一次之后「什么都看不到」

第一次在生产跑同步，报的是「0 inquiries，out of **0** prospects scanned」，
而同一时刻 psql 里数得到 738 条。

`_in_session` 用 `set_config('app.tenant_id', …, true)` 设租户 —— 第三个参数 true 是
**事务级**。站点同步会先落一行 `data_import_runs` 表示「正在跑」并提交，
设置就在那一刻没了；后面的查询跑在没有租户的会话里，RLS 谓词恒假，一行都看不到。
不报错，只是数字变成 0。

**开发库永远看不到它**（`rls_enforce=False`）。第一版改成会话级还不够：commit 之后
连接还回池，下一条语句可能换一条连接。最终把租户挂在**引擎**上（asyncpg 的
`server_settings` 写进每条新连接的启动包）。影响面不止站点同步 —— 任何在
`_in_session` 里中途提交的 Celery 任务都中过这一枪。

##### 闸门在真数据上比出了什么

搬完历史数据（`leads` 变成旧面板的 51 条）之后跑 P5 闸门：

| 项 | 数 | 是什么 |
|---|---|---|
| shared | 31 | CRM 来源的询盘，两边都有 |
| only_leads | 20 | 键空间不同：这些行以 `d1:…` 为 external_id |
| only_view | 11 | 同一批人在视图里以 `reacho:prospect:N` 为键 |
| diff_created_at | 31 | **亚毫秒**：旧值 `…131+00`，新值 `…131014+00` |
| diff_landing_page / utm_source / channel | 各 1 | 共有行里唯一一条带归因的 |

三条结论：

1. **created_at 那 31 处不是错**：旧面板的 CRM 同步走 JSON ISO 字符串，只到毫秒；
   视图给的是 prospects 的原值（微秒）。差 <1ms，所有窗口都是按天切的，指标不受影响。
   这是精度**变好**，但闸门照报不误 —— 这正是要它的原因。
2. **行数差是键空间差，不是数据差**：20 条 `d1:` 键的行里，12 条后来被 CRM 同步按邮箱
   认领（`lead_aliases` 有记录），它们在视图里以 prospect 为键出现，就是那 11 条
   only_view；剩下 3 条纯 D1、CRM 里根本没有 —— 逐条查了邮箱：
   `407762174@qq.com`、`jan19870622@gmail.com`、`kevinlee@elandbag.com`，
   **全是你自己发的测试**，不是丢掉的真客户。
3. **归因的账现在有准数了**：生产 51 条询盘里 16 条渠道不是「未知」
   （AI Assistant 7 / Direct 4 / Referral 2 / Organic Social 2 / Organic Search 1），
   15 条带落地页 —— 而它们**全部来自 D1**。今天切过去，漏斗的渠道分布会从
   31% 有归因变成 0%。

所以 §5 Q6 的顺序不变，而且现在有数字撑着：**先把表单指向 Reacho 的 webhook、
验一条真询盘的 channel 不是「未知」，D1 才能退役。** 两个站的转发代码早就写好了
（`elandmake/functions/api/inquiry.js` 的 `REACHO_WEBHOOK`、
`elandbag/worker/src/index.js` 的 `REACHO_WEBHOOK_URL`），差的只是 Cloudflare 上那个
环境变量 —— elandbag 那版甚至会为没配打一条 warning。

#### ⛔ 上午那次实测（保留原文）：闸门当时跑不了，而且暴露了一个更要紧的问题

连上生产库跑闸门，结果是 **0 行** —— 因为两边都是空的：

| 生产 Reacho 的现状 | 数 |
|---|---|
| `alembic_version` | `opsdesk0830`（P2 的建表**已经部署**） |
| `sites` | **0 行**（生产上一个站都没建） |
| `leads` | **0 行**（P2b 的搬运只在开发库跑过） |
| `prospects` 里 source 是两个站域名的 | 44 条（elandbag 33 / elandmake 11） |

所以「leads vs 视图」这个闸门**属于切换日**：得先在生产建站、跑一次搬运，两边才有东西可比。
这一条本身不意外（切换还没做），但顺手查的下一个数是意外：

**那 44 条询盘里，带归因信号的是 0 条。** utm_source、landing_page、referrer、
site_id 全部为空，channel 自然也全空。

而面板这边今天是有归因的 —— 本地库 48 条询盘里 7 条带落地页、5 条渠道不是「未知」
（4 条 AI Assistant、1 条 Direct）。逐条看它们的 `external_id`：**全部以 `d1:` 开头**。

也就是说：

> **今天面板里所有能用的归因，来源都是 D1（网站表单），没有一条来自 Reacho 的客资。**

网站表单现在 POST 的是站点自己的 `/api/inquiry`（Cloudflare Worker → D1，实测端点还在），
Reacho 那边是靠邮件轮询知道这条询盘的 —— 而邮件那条路**拿不到 UTM**，
`inquiry_webhook.py` 的注释早就写明了这一点。

**这直接推翻了 P3 里「不移植 D1」那条决定的依据。** 当时写的是「网站表单的归因信息现在
由 Reacho 自己的 `prospects.utm_*` 承载」，生产数据说：并没有。照现在的状态切过去，
漏斗的渠道分布会从「7 条有归因」变成 **100% 未知** —— 而「哪条渠道带来了询盘」正是
这个面板存在的理由。

**所以切换清单要加一条前置，且它在停旧机之前：**

1. **把两个站的表单改成 POST 到 Reacho 的 `/api/v1/inquiry/webhook/{token}`**
   （那条路径会把 UTM / 落地页 / referrer 存进 `prospects`，channel 也就跟着算出来了）。
   过渡期两边都发也行 —— Reacho 侧按邮箱归并，不会出双份。
2. **真发一条询盘验证**：`prospects` 上那几列非空、`channel` 不是「未知」。
3. 确认之后，D1 才可以退役（§5 Q6 的结论不变，但**顺序反了就会丢数据**）。

在此之前，`ops-desk` 的 D1 同步不能停 —— 它是目前唯一在采集归因的那条链路。

**还差的两步**（都不该在切换前做）：

1. 在**生产**上跑一次闸门（那边两边本来就是同一批人，不需要先同步）。
2. 读取层从 `FROM leads` 改成 `FROM site_inquiries`，然后才谈删表。
   `lead_aliases` / `lead_stage_events` 跟着一起退役：视图不需要它们，
   而 `prospects` 自己的时间轴取代了阶段事件。

原来那个待拍板的问题（保留原文）：

技术上现在挡在路上的只剩一件事，但它不是技术问题：**面板的漏斗改读 `prospects` 之后，
数字会变，而「跟旧实现对数为零」这个贯穿 P2–P4 的验收标准从此不再适用。**

两边本来就不是同一批东西：

- `leads` 是面板自己的询盘副本，口径是「`prospects.source` 恰好等于站点域名、且未归档」；
- `prospects` 是 CRM 的全量客资（含展会名录、Amazon 这类出站线索），
  漏斗层的判定还多了「有单据/交互即算曾经到达」这一套。

所以要么：**(a)** 漏斗继续只看「站点来的询盘」，那就是在 `prospects` 上加同一套过滤，
数字与今天一致，`leads` 可以退役，代价是 CRM 里手工录入的询盘仍然进不了漏斗；
**(b)** 漏斗改成看全部客资，与 Reacho 自己的漏斗合并成一个，数字会变大且不再可对数，
代价是「网站带来了多少询盘」这个问题反而答不了了。

我的建议是 **(a)**：面板存在的理由就是回答「哪条渠道带来了询盘」，把它扩成 CRM 全量
等于把它变成另一个 dashboard。但这是你的业务判断，不该由移植顺手决定。
拍了之后 `lead_aliases` / `lead_stage_events` 的去留也就跟着定了
（(a) 下它们继续有用，(b) 下 `prospects` 自己的时间轴取代它们）。

#### 仍然不可回滚的那一步

停旧机、归档数据目录，与 P4 的拆除清单是同一件事的两半，都排在切换日之后。
**到这一步才不可回滚，所以前面每期都必须真的独立可回滚** —— 到目前为止这条守住了：
任何一期都能靠「域名指回旧机」退回去。

---

## 5. 待拍板的问题

> Q1 / Q2 / Q3 已于 2026-08-30 拍板，见开头「决策记录」。以下是仍未定的。

4. **站点同步、AI 分析算不算计费动作？** 每天同步几次、每站每天几次、每次分析多少积分，要和 metering 的
   `CREDIT_ACTION` 一起定；不定的话 P3 完成后没有护栏。
5. **tenant-2488 是谁？** 是否连它的存量数据一起迁？要不要写一次性迁移脚本？
6. **`lib/d1-leads.ts`（Cloudflare D1 询盘源）留不留？** 它现在是唯一带完整归因的询盘来源，
   但依赖一个全账号 D1 读 token，在多租户下不成立。P0 做完后 Reacho 自己就有归因了，可以直接删。
7. **`desk.reachoai.com` 保留多久？** 建议保留 302 至少一个版本周期当回滚兜底。
8. **企微告警在多租户下怎么办？** 现在是被明确关掉的（全局群机器人 = 把每租户数据推进运维方的群）。
   要么彻底关闭，要么做成每租户通知渠道配置。
9. **要不要把逐词 / 逐页搜索表现补进 AI 分析？**（P1 清理时暴露的）数据在
   `gsc_query_window_metrics` / `gsc_page_window_metrics` 里，但那是快照表，给不出本期/上期对比，
   只能像 `queryPages` 那样送一期快照 + 一句窗口说明。收益是模型终于能看到关键词层面的表现；
   代价是 payload 多约 600 行——`ai-analysis.ts` 里已记明「payload 大小对耗时影响不大」，
   但那个 110s 超时本来就贴着上限。

另外一个背景问题：`PUBLIC-ENTRY.md:10-13` 当初明确反对把面板搬到跑着所有租户 CRM 的那台机器。
**这次合并的理由要写清楚。** 如果是「省一台机器」，那不成立（kevinai-studio 与 video-worker 仍在原机）；
如果是「消除 ops-desk 无法自证 RLS 是否开着」这条外部依赖，那它应该写进合并目标，并做成启动期硬断言。

---

## 5.5 移植期间发现的既有 bug（都**照搬未改**，待单独决定）

移植时一律「行为逐条照搬」——改了的话数字一对不上就分不清是哪边的错。以下按影响排序：

| # | 问题 | 实测影响 |
|---|---|---|
| 1 | **off-target 告警的分子分母都取自被 `LIMIT 12` 截断的 countries 数组**，不是全站流量 | elandbag 有 53 个国家却只用前 12 个算，**27% 的用户不在分母里**：现口径 27.9%，正确口径 32.0%；elandmake 49.8% vs 48.6%，而阈值就是 50%。方向不单向，取决于长尾比头部更偏目标还是更不偏 |
| 2 | **index-coverage 告警同一个毛病**：`notIndexed` 先 `slice(0,20)` 再拿其 `length` 算比例 | 抽查 100 页有 60 页未收录会算成 20%，低于 0.3 阈值 → **该报的告警不报**。且 `indexed + notIndexed.length ≠ inspected` |
| 3 | **`normalize_stage` 的 lost 用子串匹配且优先级最高** | 「关闭赢单」「已关闭-成交」会被判成 `lost`，成交单从漏斗末端消失。当前 stage 只有 qualified/inquiry/quoted 三种，**潜伏未发作** |
| 4 | **周报里的数字格式取决于服务器环境** | `toLocaleString()` 不带 locale，用 Node 进程默认 ICU；「最近成功同步」的时间戳用**宿主机时区**，搬进容器后同一份数据会显示不同时间 |
| 5 | **周报待办的 SLA 判定用 `now()` 且无窗口过滤** | 半年前没回的询盘**每周**都出现在待办里，而读者以为是本周期的 |
| 6 | **关键词页没走 `normalize_page_path`** | `a8877fb` 那次落地页归一化没覆盖到这里，`?batch3-local=N` 变体各占一行、各自摊薄 views，可能把真的零询盘热门页挤出前 20 |
| 7 | **`orderAmount` 只筛第一个站的币种** | 多站聚合且币种不同时，非首站的订单金额被静默丢弃，页面无提示 |
| 8 | **`leadsByPage` 是覆盖不是求和** | `a.com/p` 与 `b.com/p` 去掉 origin 后撞键，只留最后一条 |
| 9 | **`Türkiye` 别名对不上** | GA 里真实存在（8+6 users），别名表写的是 `turkey`。当前没站以土耳其为目标，**潜伏** |
| 10 | **`ga_country_metrics.continent` 是懒加列** | 早期行为 NULL（实测 25 users），永远匹配不上大洲类目标 |

「前 12 个国家」这类榜单在并列时本来就**不可复现**（旧实现的 `ORDER BY` 没有唯一次级键，
两个引擎排得不一样）。新实现一律补了确定的次级键——这不是改行为，是把未定义变成确定。

---

## 6. 顺带发现的、和合并无关但值得记的

- Reacho 内部有**两套口径不同的漏斗**：`analytics.py` 的 `_funnel_impl` 与 `dashboard.py:683`，
  代码注释自己说前者口径可疑、实际对不上，但当前前端 `/analytics` 用的就是它。
- `gsc_query_metrics` 和 `gsc_page_metrics` 有写入方，却在 `ai-analysis.ts:240/241` 被当成两路 AI 输入，
  而那两路实际恒空——AI 分析在拿着两个空数组当上下文。
- `lib/leads.ts:156` 的 `responded=MAX(responded,?)`：SQLite 有二元标量 MAX，Postgres 只有聚合，要改 `GREATEST`。
  这类 SQLite 方言点共 12 处，全部记在盘点里，迁移时逐条核对。
- 术语要统一：Reacho 侧边栏 `nav.prospects` 英文写的是 Leads，指的是全球拓客挖来的公司（约 708 条）；
  ops-desk 的 `leads` 指的是网站询盘。合并后并列出现会指同一个词两个意思——建议 ops-desk 侧一律叫 inquiries / 询盘。

---

## 7. 本次没做的事

> ⚠️ 这一节写于 2026-08-30 拍板之前，当时确实一个文件都没动。现在 P0–P4 已经落地，
> 各期的实际改动记在上面每一期自己的小节里。**唯一仍然成立的一条**：ops-desk 旧仓库的
> 拆除（OAuth 整套 + single 模式四处分支）没有执行，理由与顺序见 P4。

本文档只做盘点与方案，**没有修改 ops-desk 或 Reacho-AI 的任何文件**。
拍板后按 P0 → P5 逐期开工，每期结束请你验一次再进下一期。

---

## 8. 仓库布局：Reacho 侧有两路在并行

2026-09-01 起，Reacho-AI 仓库上**同时有两路 Claude 会话在动**（本项目的合并工作，
以及另一路做站点工作台前端与 TODO 分组的）。共用一棵工作树时出过一次事故：
另一路把本路还没提交的 P3 改动当成「工作树里已存在的并行工作」一并提交了
（commit `e4d00851`，内容没被改动，但归属混了）。同一天还发生过反向的一次：
本路在共用树上 `git checkout -b` 建分支，等于把主树切到了本路的分支上 ——
另一路再提交就会提到别人的分支去。

所以现在按 worktree 隔开：

| 目录 | 分支 | 归属 |
|---|---|---|
| `E:\agent\Reacho-AI` | `master` | 另一路（他们直接提交 master） |
| `E:\agent\Reacho-AI-p4` | `feat/site-workbench-p4` | 本项目的 Reacho 侧改动 |

两者共用同一个 `.git`，分支互不影响。**开新一期时从 worktree 里开分支，不要回主树
切分支** —— 在共用树上 `git checkout` 会把另一路正在编辑的文件一起换掉。
合并回主线：`git checkout master && git merge feat/site-workbench-p4`（可快进）。

被 `.gitignore` 的那几样是**链过去的，不是复制的**（改一边两边都变）：

| 路径 | 方式 |
|---|---|
| `backend/.venv`、`frontend/node_modules` | 目录联接 `mklink /J` |
| `backend/.env`、`fcm-service-account.json`、`frontend/.env.local` | 硬链接 `mklink /H` |

选链接而不是复制，是因为 `.env` 一旦复制就会开始分叉，而两棵树连的还是同一个
Postgres —— 配置不一致时最难查。代价是 `.venv` 与 `node_modules` 共享：
**另一路装了新依赖，这边立刻跟着变**，装依赖前要意识到这一点。

> 另一路是靠 Reacho 仓库里的 `TODO.md` 协同的，本文件他们看不到。
> 这条分工需要他们知道的话，得在那边说一句。


---

## 9. 切换记录（2026-09-02）

P0–P5 走完，旧面板已从 `kevinai-studio.com` 上清空。**顺序严格按 P4 的切换清单**，
每一步都验过才走下一步：

| 步 | 动作 | 验证 |
|---|---|---|
| 1 | 停 ops-desk 服务并 `disable` | `systemctl is-active` → inactive |
| 2 | 最后一次快照（SQLite 备份 API，WAL 已并入） | leads **56**、ga_daily 202、sync_runs 547 —— 比前一晚那份多，**确实还在写** |
| 3 | 传到 Reacho 并跑镜像搬运 | 25 张表逐表核对 **0 差异**，两端 sha256 一致 |
| 4 | 跑 P5 闸门 | 差异与前一次完全一致（亚毫秒 created_at、D1 键空间、1 条带归因），**无新增** |
| 5 | 归档 | `/var/backups/` 三份，见下 |
| 6 | 子域名 | **直接删掉**（Kevin 决定），vhost 下线 + `certbot delete` |
| 7 | 删除 | `/opt/ops-desk`(1.1G)、`/var/lib/ops-desk`、`/etc/ops-desk`、systemd 单元 |

**跟原计划的两处偏离，都是 Kevin 当场拍的**：

1. **没有留 302，直接删子域名。** 原计划是「`desk.reachoai.com` 保留 302 一个版本周期当
   回滚兜底」。实际做法是 vhost 下线 + 证书删除。代价：书签会连不上（不是 404，是连不上），
   而不是被引导到新地址。**Cloudflare 上那条 DNS 记录还在，需要单独删。**
2. **没有等观察期。** 原计划是「302 → 观察一个版本周期 → 才停服清代码」。
   实际是验完当天就执行了。

#### 归档在哪（唯一的还原路径）

```
/var/backups/ops-desk-final-20260902-merged.sqlite   ← 正式还原件，leads 56
/var/backups/ops-desk-final-20260902.tar.gz          ← 整个数据目录原样（含 -wal）
/var/backups/ops-desk-env.20260902                   ← 服务环境变量
/var/backups/ops-desk.bak.20260902                   ← 原 nginx vhost
```

⚠️ **验归档时踩到一个坑，值得记**：单独从 tar 里取出 `tenant-1.sqlite` 读到的是 **51 条**
leads，而真实是 56 条 —— 最后 5 条还在 `-wal` 里没合并，不报错、只是少。所以另存了一份
**已合并**的快照当正式还原件。生产库里的数据是从合并快照导入的，56 条都在。

（这跟另一路那条「搬运脚本挡住未合并的 WAL」是同一个坑的两个面：他们防的是搬运时少搬，
这里遇到的是归档还原时少还原。）

#### 切换之后仍然没做的事

1. **`leads` 退役的最后一步**：读取层现在仍然读 `leads` 表（它由新的 `sync_inquiries`
   每 6 小时刷新，所以面板照常工作）。`site_inquiries` 视图和闸门都就绪了，
   差的是「把 `FROM leads` 改成 `FROM site_inquiries` 并删表」这一下，
   以及接受闸门报出的那三类已知差异。
2. **`ai_site_report` 定价**：`credit_prices` 里没有这一行 = 目前免费，护栏形同虚设。
3. **企微告警**（§5 Q8）仍未拍板。
4. **D1 现在是只写不读**：两个站仍然把询盘存进各自的 D1（那是站点自己的存储），
   但已经没有任何东西去读它了 —— ops-desk 那条同步随机器一起没了。
   留着当原始投递的备份也行，但这是一个该明说的状态，不是遗留。
5. **Cloudflare 的 `desk` DNS 记录**要人去删。
