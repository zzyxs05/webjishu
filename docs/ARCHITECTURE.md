# 工作台 · 架构说明

| | |
|---|---|
| 版本 | v2.1 |
| 日期 | 2026-12-28 |
| 状态 | 生效 |
| 变更方式 | 只能通过 `docs/adr/` 改，不能直接改正文 |

> v2.1（ADR-0003）：引入 Tailwind CSS 4 作为样式体系——壳层模板改用工具类，
> 插件语义类改为 `@apply` + Tailwind CLI 预编译产物，设计令牌集中到 `design-tokens.css`；
> 同时解除"禁止 CSS 框架"的约束。
>
> v2.0 相比 v1.1 的变化：按第六章（Fastify）补齐了输出契约与应用构建分离；
> 把协议运行时下沉到 `contract/runtime.js`；删掉了原先大量"必须/不得/违反即回退"
> 的条款——那些条款没有一条被真正执行过，留着只是让文档看起来像规格书。

---

## 0. 这份文档怎么用

代码、注释、口头约定和本文冲突时，以本文为准。发现不一致只有两种处理：改实现，或者写 ADR 改本文。没有第三种。

不允许"先按代码来，文档以后补"。文档滞后算缺陷。

读者假设：作者本人、任课教师、协作者，以及参与本项目的 AI 工具。

---

## 1. 项目是什么

一个可扩展的开发者工作台：**内核只负责注册、装载、隔离与通信，功能全部由插件提供；新增功能不需要修改内核代码。**

- 一个宿主（Shell）+ 一套契约（Contract）+ N 个插件（Plugins）；
- 插件可以是自研的，也可以是外部已有的独立页面，通过清单文件接入；
- 插件之间互不感知，插件与内核之间只通过消息协议通信。

### 1.1 明确不做

插件市场与远程安装（涉及分发和签名，超出课程范围）；多用户、登录与角色权限（单机单人，
引入认证会把工期吞掉）；低代码编排（和"插件契约"是两条路线，混做两边都做不好）；
移动端、跨端、桌面打包（不在交付范围）；实时协作与 WebSocket（课程未覆盖）；
微前端框架（需要构建链，与"零构建"冲突）。

### 1.2 三个不变量

任何设计决策都不得破坏这三条。破坏其中任意一条，方案即被否决。

- **I1 内核封闭**：新增插件不得要求修改 `shell/` 或 `contract/` 下的任何文件。
- **I2 清单先行**：任何插件都必须通过 `manifest.json` 声明自己，没有硬编码注册的通道。
- **I3 故障隔离**：单个插件加载失败、协议不匹配或运行中报错，不得影响内核和其他插件。

---

## 2. 课程约束

本章条款来自《Web应用技术》讲义。课程要求与本项目设计冲突时，**以课程要求为准**。

### 2.1 技术路线

课程指定 Angular + Fastify + TypeScript（第一章 P32、第六章 P1）。本项目的取舍见 §13 的 D-01。

### 2.2 明令禁止

课程明令禁止的反模式与本项目的落点：

- 所有接口返回 200、用 body 里的 `success:false` 表达失败（第四章 P29）→ §7 统一状态码；
- 用 GET 改变状态（第四章 P15）、URI 里堆动作（第四章 P32）→ §7 REST 语义；
- 每个接口自定义错误格式（第四章 P43）→ §7 统一错误模型；
- 把异常堆栈、SQL 错误原样返回（第四章 P43、第六章 P49）→ §8.4；
- 仅在前端做权限判断并当作安全边界（第一章 P23）→ §6.5、§8.1；
- 相信任何外部输入（第四章 P42）→ §8.2 三层校验；
- 提交自己解释不了的核心代码、把密钥交给公共 AI、以"AI 说是对的"作为证明（第一章 P39）→ §2.3、§11.3；
- 提交 `node_modules`、构建产物、密钥（第一章 P36）→ `.gitignore`。

### 2.3 AI 使用规范

课程原则：**AI Allowed · Human Owned · Evidence Verified**（第一章 P37）。落到本项目：

1. AI 可以生成代码初稿、测试、文档草稿；
2. **契约必须由人先定**——manifest 字段、消息类型、状态码矩阵不由 AI 反推；
3. AI 生成的核心逻辑必须能逐行解释，解释不了的重写或删除；
4. 测试必须验证"它真的会失败"，只跑通不叫验证。

第六章 P60 列了一份"AI 生成后端代码的常见缺陷"清单，本项目逐条对照的结果写在 §11.3。

### 2.4 课程未覆盖、本项目不引入

Git Flow / PR 流程 / CI-CD、GraphQL / gRPC / tRPC / WebSocket / SSE、OAuth / JWT、
OpenAPI 工具链、API Gateway / 服务网格。

---

## 3. 技术栈

| 项 | 选定 | 说明 |
|---|---|---|
| 运行时 | Node.js 24 LTS | 第六章 P10 指定的课程基线 |
| 语言 | JavaScript（ES2022，ESM） | 不混用 CommonJS |
| 类型检查 | 服务端：JSDoc + `// @ts-check`；壳层：TypeScript（`ng build` 编译检查） | 服务端不引入编译产物；壳层由 Angular 构建链处理 |
| 包管理 | npm | 提交 lockfile |
| HTTP 框架 | Fastify 5 | 课程指定路线的后端部分 |
| 校验 | JSON Schema（Fastify 内置 ajv） | 输入用 request schema，输出用 response schema |
| 静态资源 | `@fastify/static` | 内核与插件同源托管 |
| 日志 | Fastify 内置 pino | 结构化 JSON |
| 前端 | Angular 22（壳层） | Standalone + Signal + Router + HttpClient + Signal Forms；插件仍是无构建的独立页面 |
| 样式 | Tailwind CSS 4 | 壳层模板直接写工具类（`@tailwindcss/postcss` 构建）；插件用 `@apply` 语义类，由 Tailwind CLI 编译为 `plugins/tailwind.css`；设计令牌集中在根目录 `design-tokens.css` |
| 存储 | 文件系统 JSON | `data/*.json`，无数据库、无 ORM |
| 测试 | `node:test` + `node:assert/strict` | 接口测试用 `fastify.inject()` |

**依赖预算**：生产依赖上限 5 个，当前 2 个（`fastify`、`@fastify/static`）。
devDependencies 保留壳层构建所需的 `@angular/cli`、`@angular/build`、`typescript`，
以及样式框架 Tailwind CSS 的工具链（`tailwindcss`、`@tailwindcss/postcss`、`@tailwindcss/cli`）；
禁止引入 UI 组件库、数据库客户端、外部 CDN。壳层构建链不扩散到插件：插件页面本身不跑构建，
只共用一份预编译的 `plugins/tailwind.css`（`npm run build:css` 生成）。

---

## 4. 系统结构

### 4.1 分层

| 层 | 目录 | 职责 | 不得做 |
|---|---|---|---|
| L0 内核 | `shell/` | 清单拉取、装载、消息路由、状态维护、错误兜底 | 不含任何具体业务功能 |
| L1 契约 | `contract/` | manifest 校验、协议版本、消息常量、插件侧运行时 | 不依赖 `shell/` 与 `plugins/` |
| L2 插件 | `plugins/*` | 各自实现功能，独立目录、独立入口 | 不 import 内核代码 |
| L3 服务 | `server/` | REST API、静态托管、数据读写 | 不含插件逻辑 |

### 4.2 依赖方向（单向）

```
plugins ──▶ contract ◀── shell ──▶ server(HTTP)
```

插件只能依赖 `contract/`；内核只能依赖 `contract/`；`contract/` 不依赖任何一方。
`shell/` 禁止直接 import `plugins/` 下的文件。

### 4.3 目录

```
webjishu/
├─ design-tokens.css           设计令牌：Tailwind @theme（壳层与插件共用）
├─ .postcssrc.json             Angular 构建的 PostCSS 配置（@tailwindcss/postcss）
├─ contract/
│  ├─ manifest.schema.json     清单的 JSON Schema
│  ├─ messages.js              消息类型、权限、边界值、错误码
│  ├─ version.js               协议版本判定
│  ├─ validate.js              清单校验器（内核侧）
│  ├─ runtime.js               插件侧运行时（信封、心跳、高度、请求代理）
│  └─ protocol.md              消息协议说明
├─ shell/                      Angular 应用（壳层）
│  ├─ index.html               构建入口模板
│  ├─ styles.css               Tailwind 入口（@import + 全局基线）
│  ├─ app/
│  │  ├─ main.ts               bootstrapApplication
│  │  ├─ app.config.ts         zoneless、Router、HttpClient 配置
│  │  ├─ app.ts                根组件：顶栏 + 侧栏 + router-outlet + 底栏
│  │  ├─ app.routes.ts         / 、/view/:id 、/register
│  │  ├─ core/bridge.ts        postMessage 桥与权限夹紧（协议实现只有这一份）
│  │  ├─ components/plugin-list.ts   侧栏列表（input / output）
│  │  ├─ pages/home.ts         首页：按侧栏偏好排序的插件清单与启用入口
│  │  ├─ pages/stage.ts        画布：按路由参数装载插件
│  │  ├─ pages/register.ts     Signal Form 注册插件
│  │  └─ services/{plugin.service,shell-state}.ts
│  └─ dist/browser/            构建产物，由 Fastify 托管（不提交）
├─ server/
│  ├─ app.js                   buildApp()：装配，不监听端口
│  ├─ server.js                进程入口：扫描插件、监听、处理信号
│  ├─ discover.js              启动时扫描 plugins/
│  ├─ errors.js                AppError：业务错误，不带 HTTP 语义
│  ├─ http.js                  事件构造
│  ├─ schemas.js               Response Schema（输出契约）
│  ├─ routes/{plugins,events,health}.js   HTTP 边界
│  ├─ services/plugins.js      业务规则（状态机、唯一性、协议判定）
│  └─ store/{read,write}.js    数据访问（Repository 角色）
├─ plugins/
│  ├─ tailwind.src.css         插件样式源（Tailwind @apply 语义类 + 令牌引用）
│  ├─ tailwind.css             插件共享编译产物（npm run build:css 生成，提交）
│  └─ {base64,event-log,json-fmt,regex,text-clean,timestamp}/
├─ tests/{contract,service,store,api}.test.js
├─ docs/{ARCHITECTURE.md,api-contract.md,framework-comparison.md,adr/}
└─ data/                       运行时状态，不提交
```

**结构规则**：新增一个插件 = 新增一个 `plugins/<id>/` 目录，除此之外不新增任何文件。这是 I1 的操作化表述。

### 4.4 服务端分层

```
Route + Schema ──▶ Handler ──▶ Service ──▶ Store ──▶ data/*.json
  Method/URL/契约   输入输出映射   业务规则      持久化
```

| 层 | 位置 | 职责 | 不做 |
|---|---|---|---|
| Route | `routes/*.js` | 声明 Method / URL / Schema | 不写业务规则 |
| Handler | `routes/*.js` 内 | 把 request 拆成业务参数，把结果交给 reply | 不设状态码（除 201/204 这类成功语义） |
| Service | `services/*.js` | 状态机、唯一性、协议判定、事件记录 | 不 import fastify，不碰 request/reply |
| Store | `store/*.js` | 读缓存、原子写、串行队列 | 不含业务判断 |

Service 抛 `AppError(code, message, details)`，状态码由 `app.js` 的统一错误处理器查
`ERROR_CODES` 表映射。**业务层不认识 HTTP，HTTP 层也不需要认识业务**——这样 Service 能脱离
HTTP 直接测试，`tests/service.test.js` 就是这么用的。

### 4.5 一次装载的时序

1. 内核启动，`GET /api/plugins` 拉列表；
2. 用户点某个插件；若未启用，先 `PATCH` 启用；
3. `GET /api/plugins/:id/manifest` 重新拉原始清单，过 `validate.js` 与版本判定，失败则拒载；
4. `pages/stage.ts` 创建 `<iframe src="{entry}">`，**先 `createBridge` 挂消息桥再设 src**；
5. 插件发 `plugin:ready`；3 秒内没收到就销毁 iframe 并记 `plugin.load_failed`；
6. 内核回 `shell:init`，带协议版本、已授予权限、存储前缀；
7. 运行期：插件发 `plugin:resize` / `plugin:notify` / `plugin:request` / `plugin:error`；内核发 `shell:ping`；
8. 切换插件：内核发 `shell:teardown`，**等满 500ms** 再销毁 iframe。

第 8 步的"等满 500ms"是踩过坑之后才改对的：最初 `teardown()` 之后立刻摘 iframe，
宽限期成了摆设，插件收不到通知。

### 4.6 隔离

插件跑在同源 `<iframe>` 里，有独立的 `window` 和独立文档，所以全局变量和样式都互不污染；
每个插件自带依赖，不共享；内核对插件的异常做 try/catch，iframe 内的错误不冒泡到内核；
插件不直连 `data/`，只走 HTTP。

---

## 5. 领域模型

### 5.1 实体

**Plugin 注册项**：`id`（唯一，`^[a-z][a-z0-9-]{2,31}$`）、`manifest`（原始清单，只读）、
`state`（见 §5.2）、`registeredAt` / `lastLoadedAt`（ISO 8601）、`failCount`（连续装载失败次数）。

`enabled` **不入库**，恒由 `state === 'enabled'` 派生（`server/services/plugins.js` 的 `toView()`）。
两个字段各存一份就必须保证永远同步，而人总会漏。

**Event 运行事件**：`id`（UUID）、`type`（见 §10.2）、`pluginId`（可空）、`level`
（`info`/`warn`/`error`）、`detail`（结构化上下文，不得含密钥）、`at`（ISO 8601）。

### 5.2 状态机

```
registered ──validate──▶ validated ──enable──▶ enabled ⇄ disabled
     │                       │                    │
     └──── invalid ──────────┴────────────────────┴──▶ error
```

| 从 | 到 | 允许条件 |
|---|---|---|
| `registered` | `validated` | manifest 通过 schema 校验 |
| `registered` | `error` | 校验失败，记 `MANIFEST_INVALID` |
| `validated` | `enabled` | 协议主版本匹配 |
| `validated` | `error` | 协议不匹配，记 `PROTOCOL_MISMATCH` |
| `enabled` | `disabled` | 任意时刻 |
| `disabled` | `enabled` | 协议主版本仍匹配 |
| `enabled` / `disabled` | `error` | 连续装载失败 3 次 |

`removed` 不落库：DELETE 直接把记录从数组里删掉。

**不可变规则**：`manifest.id` 一经注册不得修改，修改视为新插件；`manifest` 原文只读；
`state` 只能通过上表迁移。

---

## 6. 插件契约

### 6.1 manifest 字段

```json
{
  "id": "base64",
  "name": "Base64 编解码",
  "version": "1.0.0",
  "protocolVersion": 1,
  "entry": "/plugins/base64/",
  "permissions": [],
  "capabilities": ["text"],
  "description": "文本与 Base64 互转，支持 UTF-8 与 URL Safe 变体"
}
```

| 字段 | 必填 | 约束 |
|---|---|---|
| `id` | 是 | `^[a-z][a-z0-9-]{2,31}$`，全局唯一 |
| `name` | 是 | 1–24 字符 |
| `version` | 是 | `MAJOR.MINOR.PATCH`，不允许前导零 |
| `protocolVersion` | 是 | 正整数；**是否受支持由 `version.js` 判定** |
| `entry` | 是 | 必须以 `/plugins/` 开头、以 `/` 结尾、不含 `..` |
| `permissions` | 是 | 权限枚举子集，空数组合法，不得重复 |
| `capabilities` | 否 | 自由标签，不参与鉴权 |
| `description` | 否 | ≤ 80 字符 |

**校验发生在两个地方**：注册时（服务端 schema）与装载前（内核 `validate.js`）。两处都做。
两份实现语义必须一致，由 `tests/contract.test.js` 同时覆盖。

### 6.2 校验顺序

1. JSON 可解析；2. 必填齐全且无未声明字段；3. 类型与长度；4. `id` 正则；
5. `entry` 路径白名单；6. `permissions` 枚举与去重；7. `protocolVersion` 为正整数。

失败必须返回**具体到字段**的 `details`，不允许只说"格式错误"。

### 6.3 消息协议

统一信封 `{ v, type, requestId?, payload }`，完整表见 `contract/protocol.md`。

**内核 → 插件**：`shell:init` / `shell:ping` / `shell:teardown` / `shell:response`
**插件 → 内核**：`plugin:ready` / `plugin:pong` / `plugin:resize` / `plugin:notify` / `plugin:request` / `plugin:error`

规则要点：

- 收发双方都要先验 `origin` 与 `source` 再读 `data`；
- 未知 `type` 忽略并记录，不抛异常（向前兼容）；
- 请求-响应由**插件**生成 `requestId`，内核在 `shell:response` 中带回同一个值；
  失败用 `payload.error`，成功用 `payload.body`，不借异常表达失败；
- 单条消息序列化后 ≤ 256 KB，超限丢弃并记 warn。

### 6.4 版本协商

`protocolVersion` 用主版本号语义：主版本不同直接拒载。内核支持版本在
`contract/messages.js` 的 `SUPPORTED_PROTOCOL`。**不做兼容层**——兼容层会让契约失去约束力。

### 6.5 权限模型

| 权限 | 含义 | 内核行为 |
|---|---|---|
| `read:api` | 读 `/api/*` | 允许 `plugin:request` 用 GET |
| `write:api` | 写 `/api/*` | 允许 POST / PATCH / DELETE |
| `notify` | 请求内核提示 | 允许 `plugin:notify` |
| `storage:local` | 用 `localStorage` | 在 `shell:init.storagePrefix` 下发命名空间前缀 |

**必须写明的诚实边界**：同源 iframe 在技术上无法阻止插件直接 `fetch`，也无法阻止插件移除自身的
`sandbox` 属性。因此：

- 插件权限是**能力协商与审计依据**，不是安全边界；
- `sandbox` 只用于防误伤（阻止顶层跳转、表单提交），不防恶意；
- 真正的信任边界在服务端，每个路由独立校验，不信任来源；
- 任何"声明了 `read:api` 就能读全部数据"的设计都是错的。

这一段必须原样保留在答辩材料里。**说清楚能力边界，比假装有沙箱更可信。**

### 6.6 降级策略

| 情况 | 处理 | 用户可见 |
|---|---|---|
| manifest 不存在 | 扫描时跳过，不登记 | 不出现 |
| manifest 校验失败（启动扫描） | 跳过该目录，记 `manifest.invalid` | 不出现，不影响其他插件 |
| 协议不匹配 | 扫描跳过 / 注册返回 409 / 启用时转 `error`，记 `protocol.mismatch` | 显示不可用 |
| 3 秒内未 `ready` | 销毁 iframe，记 `plugin.load_failed` | 显示加载失败，可重试 |
| 插件运行中报错 | 内核记 `plugin.runtime_error` 并降到控制台警告 | 当前插件降级，内核不受影响 |
| 连续 3 次未回心跳 | 记 `plugin.runtime_error`，标不健康 | **不销毁**——长任务可能只是暂时不回话 |

**I3 的验收标准**：任意一个插件崩溃，内核页面不得白屏、不得丢失其他插件的状态。

### 6.7 数值边界

全部集中在 `contract/messages.js` 的 `LIMITS`，任何一处硬编码数字都视为缺陷。完整表见
`contract/protocol.md` §5。

内核必须把 `height` 当作不可信输入：非数字丢弃，越界截断。插件上报 `1e9` 不得撑爆内核布局。

---

## 7. 接口

完整契约见 `docs/api-contract.md`，这里是通用约定。

| 约定 | 规则 |
|---|---|
| 风格 | REST，URI 用名词复数，动作交给 Method |
| 前缀 | `/api/` |
| 方法语义 | GET 只读；POST 创建；PATCH 局部更新；DELETE 删除；不用 PUT |
| 成功状态码 | 200 查询/更新；201 创建（带 `Location`）；204 删除 |
| 错误状态码 | 400 参数非法；404 不存在；409 状态冲突；500 服务端异常；503 队列溢出 |
| 错误模型 | `{ code, message, details?, requestId }` |
| 分页 | `?page=1&pageSize=20` |
| 时间 | ISO 8601，UTC |
| 校验位置 | 路由 schema → 业务约束 → 落盘，三层都做 |

**输出契约**：每个接口都声明 Response Schema（`server/schemas.js`）。
未在 schema 里声明的字段不会出现在响应里——这既是"Database Row ≠ API Response"
（第六章 P64）的要求，也是防止将来有人给记录加内部属性时不小心泄漏出去。

**8 个接口**：

| # | 方法 | 路径 | 说明 |
|---|---|---|---|
| 1 | GET | `/api/plugins` | 列表，支持 `?state=&enabled=&page=&pageSize=` |
| 2 | GET | `/api/plugins/:id` | 详情（含 manifest 原文） |
| 3 | POST | `/api/plugins` | 注册（提交 manifest） |
| 4 | PATCH | `/api/plugins/:id` | 启用/禁用（body 只有 `enabled`） |
| 5 | DELETE | `/api/plugins/:id` | 移除 |
| 6 | GET | `/api/plugins/:id/manifest` | 原始清单，`Cache-Control: no-store` |
| 7 | GET | `/api/events` | 事件流，支持 `?pluginId=&type=&limit=` |
| 8 | GET | `/api/health` | 健康检查 |

**应用构建与监听分离**：`server/app.js` 的 `buildApp()` 只装配不监听，
`server/server.js` 负责扫描插件、监听端口、处理信号。这是 `fastify.inject()` 测试的结构前提
（第六章 P16）——测试不必占端口，也不会和开发服务抢 3000。

---

## 8. 安全模型

### 8.1 信任边界

**服务端是唯一信任边界**。前端与插件的一切输入都不可信，插件清单本身也是外部输入。
内核不得因为"这个插件是自己写的"而跳过校验。

### 8.2 校验位置

```
HTTP 请求 → 路由 schema → 业务约束 → 落盘
              ↓ 400        ↓ 400/409
```

- 路由层：类型、必填、长度、枚举、数值范围、额外字段；
- 业务层：唯一性、状态迁移合法性、引用完整性；
- 落盘层：只写经过前两层的数据，不做"边写边修"。

### 8.3 隔离手段

iframe 同源（`src` 指向 `/plugins/…`）便于 postMessage 与高度回传；`sandbox` 设为
`allow-scripts allow-same-origin`，只用来阻止顶层跳转与表单提交；`entry` 必须在 `/plugins/` 下，
防止指向任意路径；静态托管只挂 `plugins/`、`contract/`、`shell/dist/browser` 三处，
`docs/`、`tests/`、`data/` 一律不对外。

### 8.4 错误与日志

- 统一 Error Handler：Validation → 400，业务错误 → 4xx，未知异常 → 500；
- **500 一律返回"服务器内部错误"**，不返回原始 message——深层库错误可能带表名、SQL、文件路径
  （第六章 P49）；
- 完整异常只进内部日志（`request.log.error({ err })`）；
- 不记录：请求体全文、密钥、Authorization、文件绝对路径。

### 8.5 本项目不做的安全能力

不做登录、会话、Token；不做插件代码签名与完整性校验；不做网络出口限制
（同源环境下无法可靠实现）；不返回任何异常堆栈。

---

## 9. 数据持久化

### 9.1 形态

全部数据落在 `data/` 下的单个 JSON 文件，结构 `{ "version": 1, "items": [] }`。
`version` 不匹配时拒绝继续，不做静默兼容。

数据目录可用环境变量 `WB_DATA_DIR` 覆盖——这是给测试用的：inject 测试要能在干净的临时目录里跑，
而不是每次把开发时攒的 `data/` 搅乱。

### 9.2 写入原子性

```
1. 序列化为字符串
2. 写入 data/xxx.json.tmp
3. fs.rename(tmp, target)   ← 同分区内原子
4. 失败则删除 tmp，保留原文件
```

禁止直接 `writeFile` 覆盖目标文件——中途崩溃会留下半截 JSON。

### 9.3 并发

单进程，所有写操作进入**串行队列**，队列上限 100，超出返回 `503 SERVER_BUSY`。
读操作读内存缓存，缓存由写成功后失效。

**读-改-写必须在队列内部完成**。路由层最初是"先 `readData` 再 `writeData`"，
那是队列外的读改写：缓存命中时大家拿到同一个对象，看着没事；但缓存冷的时候
（服务刚起，或上次写入刚把缓存失效），两个并发请求各自解析出一份独立副本，
后写的把先写的整份盖掉。现在统一走 `store/write.js` 的 `updateData()`，
由 `tests/store.test.js` 锁住这个行为。

### 9.4 备份

当前未实现自动备份。`data/` 不进版本库，误删靠手工恢复。
（这是已知缺口，不是设计选择。）

---

## 10. 可观测性

### 10.1 日志

Fastify 内置 pino，每行一条 JSON。路由里优先用 `request.log`，
`requestId` 会把同一次请求的日志串起来。

### 10.2 事件类型

| type | level | 触发时机 |
|---|---|---|
| `plugin.registered` | info | 注册成功（手工或自动发现） |
| `plugin.enabled` / `plugin.disabled` | info | 状态切换 |
| `plugin.removed` | info | 移除 |
| `plugin.loaded` | info | 装载完成并收到 `ready` |
| `plugin.load_failed` | error | 超时或 404 |
| `manifest.invalid` | error | 清单校验失败 |
| `protocol.mismatch` | error | 版本不兼容 |
| `plugin.runtime_error` | error | 插件自报异常或心跳失败 |
| `api.request` | info | 协议常量预留，当前内核未写入事件文件 |

事件文件最多保留 500 条，超出丢弃最旧的。

### 10.3 错误码

| code | HTTP | 含义 |
|---|---|---|
| `VALIDATION_ERROR` | 400 | 参数不合法 |
| `MANIFEST_INVALID` | 400 | 清单校验失败 |
| `PERMISSION_DENIED` | 403 | 权限不足（保留，本期无登录不使用） |
| `PLUGIN_NOT_FOUND` | 404 | 插件不存在 |
| `NOT_FOUND` | 404 | 接口路径不存在 |
| `PLUGIN_ID_CONFLICT` | 409 | id 重复 |
| `STATE_CONFLICT` | 409 | 状态迁移不允许 |
| `PROTOCOL_MISMATCH` | 409 | 协议版本不兼容 |
| `INTERNAL_ERROR` | 500 | 未预期异常，不暴露细节 |
| `SERVER_BUSY` | 503 | 写入队列溢出 |

---

## 11. 测试与验收

### 11.1 四类用例

| 文件 | 范围 | 手段 |
|---|---|---|
| `tests/contract.test.js` | 清单校验、协议版本判定、base64 编解码 | 纯函数 |
| `tests/service.test.js` | 状态机、唯一性、协议判定、完整生命周期 | 直接调 Service，不经 HTTP |
| `tests/store.test.js` | 串行队列、原子替换、溢出保护、并发不丢更新 | 临时目录 + 真实落盘 |
| `tests/api.test.js` | 8 个接口的状态码、响应体、响应头、输出契约 | `fastify.inject()` |

`npm test` 共 66 条。接口测试走完整链路，只省掉网络层。

### 11.2 契约坏样例（6 个，必须全部被拒且错误码正确）

1. JSON 语法错 → `MANIFEST_INVALID`
2. 缺 `entry` → `MANIFEST_INVALID`，`details` 含 `entry`
3. `entry` 指向 `/etc/passwd` → `MANIFEST_INVALID`
4. `id` 用大写 → `MANIFEST_INVALID`
5. `protocolVersion: 2` → `PROTOCOL_MISMATCH`
6. `permissions` 含未定义项 → `MANIFEST_INVALID`

### 11.3 可证伪性

每个关键断言都验证过"改坏实现会转红"：

- 删掉 `validate.js` 里 `entry` 的 `/plugins/` 前缀校验 → 用例 3b 转红
  （单删前缀的话，`/etc/passwd` 会被"必须以 / 结尾"挡住而假绿，所以专门加了 3b）；
- 摘掉详情接口的 response schema → 输出契约那条用例转红。

### 11.4 对照第六章 P60 的"AI 常见缺陷"清单

| 缺陷 | 本项目 |
|---|---|
| 只有 TypeScript，没有 JSON Schema | 未命中——8 个接口全部有 schema |
| 直接返回数据库行、无 Response Schema | **曾经命中**，v2.0 已补 `server/schemas.js` |
| 巨大 Handler、直接拼接 SQL | 未命中——handler 只做输入输出映射，无 SQL |
| Schema Validator 中访问数据库 | 未命中——唯一性检查在业务层 |
| 错误全返 200 / 500，泄漏内部信息 | 未命中——状态码分明，500 统一隐藏细节 |
| 日志记 Token / Body | 未命中 |
| 只测成功路径 | **曾经命中**，v2.0 已补 `tests/api.test.js` 的错误路径 |

### 11.5 验收证据

每个里程碑交付时附带：测试运行输出；Network 面板截图（至少覆盖 201 / 400 / 409）；
一段 200 字以内的说明——本阶段做了什么、AI 参与了哪些、人工改了什么。

---

## 12. 里程碑

| 阶段 | 目标 | 完成判据 | 状态 |
|---|---|---|---|
| M0 契约冻结 | 只定契约，不写业务代码 | 6 个坏样例全部被正确拒绝 | ✅ |
| M1 内核跑通 | 一个插件能装载 | 注册 → 启用 → 装载 → 收到 ready | ✅ |
| M2 插件扩展 | 多个插件共存 | 任意插件崩溃不影响内核；权限未授予时请求被拦 | ✅ |
| M3 收尾 | 可交付 | 测试全绿；README 含 AI 使用说明 | ✅ |
| M4 输出契约与接口测试 | 补齐第六章要求 | Response Schema + `buildApp()` 分离 + inject 测试 | ✅ |

---

## 13. 待确认项

| 编号 | 问题 | 状态 |
|---|---|---|
| **D-01** | 课程技术路线指定 Angular + Fastify + TypeScript（第一章 P32），本项目前端是否必须用 Angular？ | **已关闭**。`shell/` 已用 Angular 22 重写，插件仍是无构建的独立页面 |

关闭方式按原默认方案执行：只改外壳三处——路由容器、消息桥、静态托管路径。
`contract/` 与 `plugins/` 一行未动，插件的零构建前提保住了。

顺带解决了两个问题：第六章"实践 8"要求的 Angular 调用 Fastify 现在可以做；
第五章要求的 Router / Service / HttpClient / Signal Forms / 四种请求状态也都落到了实处。

**仍然存在的分歧**：壳层与插件共享样式现在需要构建步骤（`npm run build`）。
折中点是壳层与 `plugins/tailwind.src.css` 走构建，插件页面本身（HTML/JS）与后端保持零构建——
插件是外部页面，本来就不该依赖宿主的工具链；共享的只是预编译好的 `plugins/tailwind.css`。

---

## 14. 变更流程

涉及 §3（技术栈）、§5.2（状态机）、§7（接口）、§6（契约）的修改，必须走 ADR。

ADR 存放在 `docs/adr/`，命名 `NNNN-短标题.md`，内容固定四段：**背景 / 选项 / 决定 / 后果**。
ADR 通过后同步更新本文并升版本号，文档与 ADR 同时提交。

---

## 附录 A · 课程条款对照

| 课程条款 | 出处 | 落点 |
|---|---|---|
| 技术路线 Angular + Fastify + TypeScript | 第一章 P32 | §3、§13 D-01 |
| AI Allowed · Human Owned · Evidence Verified | 第一章 P37 | §2.3 |
| 状态码语义 | 第四章 P23–P28 | §7、§10.3 |
| 统一错误模型 | 第四章 P43、第六章 P48 | §7、§8.4 |
| Validation 必须在业务逻辑之前 | 第四章 P42、第六章 P26 | §8.2 |
| Schema-first：输入与输出都要约束 | 第六章 P27、P33 | §6.2、§7 |
| app 与 server 分离以便 inject 测试 | 第六章 P16、P57 | §7、§11.1 |
| 错误路径必须进用例集 | 第六章 P58 | §11.1 |
| Type Check ≠ Runtime Validation | 第六章 P64 | §3（用 JSDoc + JSON Schema） |
| Database Row ≠ API Response | 第六章 P64 | §7 输出契约 |
| Running Server ≠ Correct API | 第六章 P64 | §11.3 |
| 前端权限不是安全边界 | 第一章 P23 | §6.5、§8.1 |
| 不提交 node_modules / 密钥 | 第一章 P36 | `.gitignore` |

---

## 附录 B · 术语表

| 术语 | 含义 |
|---|---|
| 内核 / Shell | 负责注册、装载、通信的宿主程序，不含业务功能 |
| 契约 / Contract | manifest 结构与消息协议的统称，是插件接入的唯一依据 |
| 插件 / Plugin | 独立的页面单元，通过 manifest 声明，运行在 iframe 中 |
| 清单 / manifest | 插件的声明文件，JSON 格式 |
| 装载 / mount | 创建 iframe、下发 `shell:init`、等待 `plugin:ready` 的完整过程 |
| 降级 / degrade | 插件不可用时，内核保持运行并给出可理解的状态 |
| 破坏性变更 | 使既有插件无法继续工作的契约修改（删字段、改语义、升主版本） |
