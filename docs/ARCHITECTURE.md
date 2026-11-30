# 工作台项目 · 架构总纲

| 项目代号 | `workbench` |
|---|---|
| 文档编号 | WB-ARCH-001 |
| 版本 | v1.1 |
| 状态 | 已冻结（冻结条款见 §13） |
| 适用对象 | 本项目全部代码、文档、提交记录 |
| 变更方式 | 仅可通过 ADR（§15）修改，不得直接编辑正文 |

> **v1.1（2026-11-30）**：按 ADR 0001 同步协议条目与校验职责；按实际实现校正目录树、里程碑交付物与错误码表。

---

## 0. 这份文档的地位

0.1 本文档是本项目**唯一**的架构事实来源（Single Source of Truth）。代码、注释、聊天记录、口头约定与本文档冲突时，以本文档为准。

0.2 发现实现与本文档不一致，有两种处理方式，没有第三种：

- 修改实现，使之符合文档；
- 提交 ADR 说明为何应当修改文档，经确认后更新文档版本。

0.3 不允许"先按代码来，文档以后补"。文档滞后即视为缺陷。

0.4 本文档约束的不只是代码，还包括：依赖选择、目录结构、接口语义、状态流转、提交内容、AI 使用方式。

0.5 读者假设：本人、任课教师、协作者、以及任何参与本项目的 AI 工具。写给 AI 看的条款会用"必须/不得"表述。

---

## 1. 项目定义

### 1.1 一句话

一个可扩展的开发者工作台：**内核只负责注册、装载、隔离与通信，功能全部由插件提供；新增功能不需要修改内核代码。**

### 1.2 是什么

- 一个宿主（Shell）+ 一套契约（Contract）+ N 个独立插件（Plugins）组成的系统；
- 插件可以是本项目自研的，也可以是**外部已有的独立页面**，通过清单文件接入；
- 插件之间互不感知，插件与内核之间只通过消息协议通信。

### 1.3 不是什么（Non-goals，明确不做）

| 编号 | 不做 | 原因 |
|---|---|---|
| N1 | 插件市场、远程下载、在线安装 | 涉及分发、签名、版本仓库，超出课程范围与工期 |
| N2 | 多用户、登录、角色权限体系 | 单机单人使用；引入认证会把工期吞掉 |
| N3 | 低代码/可视化编排 | 与"插件契约"是两条技术路线，不能混做 |
| N4 | 移动端、跨端、桌面打包 | 不在交付范围 |
| N5 | 实时协作、WebSocket 推送 | 课程未覆盖，且非核心价值 |
| N6 | 服务端渲染、微前端框架（Module Federation / qiankun 等） | 需要构建链，与"零构建"冲突 |

### 1.4 三个不变量（Invariants）

任何设计决策都不得破坏以下三条。破坏其中任意一条，方案即被否决。

- **I1 内核封闭**：新增插件不得要求修改 `shell/` 或 `contract/` 下的任何文件。若必须修改，说明契约设计失败，应改契约而非改内核。
- **I2 清单先行**：任何插件都必须通过 `manifest.json` 声明自己，未声明者一律不加载。不存在"代码里硬编码注册"的通道。
- **I3 故障隔离**：单个插件加载失败、协议不匹配、运行中报错，不得影响内核运行，也不得影响其他插件。

---

## 2. 课程约束（外部硬约束，优先级高于本项目自定规则）

> 本章条款来自《Web应用技术》课程讲义。课程要求与本项目设计冲突时，**以课程要求为准**。

### 2.1 技术路线

课程指定路线：**Angular 22 + Fastify + TypeScript**（第一章 P32）。

本项目对该路线的取舍见 §3 与 §14 的 D-01。在 D-01 关闭之前，不得开始内核编码。

### 2.2 明令禁止与反模式

| 编号 | 禁止事项 | 课程出处 | 本项目落点 |
|---|---|---|---|
| C1 | 所有接口返回 200，用 Body 里的 `success:false` 表达失败 | 第一章 P28、第四章 P29 | §6.1 |
| C2 | 用 GET 执行删除或其他改变状态的操作 | 第一章 P19、第四章 P15 | §6.1 |
| C3 | URI 中堆动作（`/getX`、`/createX`、`/deleteX`） | 第四章 P32、P34 | §6.1 |
| C4 | 每个接口自定义一套错误格式 | 第四章 P43 | §6.1 |
| C5 | 把异常堆栈、SQL 错误原样返回给客户端 | 第四章 P43 | §8.4 |
| C6 | 仅在前端做权限判断，并把它当作安全边界 | 第一章 P23 | §8.1 |
| C7 | 相信任何外部输入（Query / Body / Header / 上传文件） | 第四章 P42 | §8.2 |
| C8 | 提交自己完全无法解释的核心代码 | 第一章 P39 | §13 F8 |
| C9 | 把密码、Token、真实用户数据交给公共 AI | 第一章 P39 | §2.3 |
| C10 | 以"AI 说是对的"作为正确性证明 | 第一章 P39 | §11.3 |
| C11 | 使用 AI 推荐但未核实来源与安全性的依赖 | 第一章 P39 | §3.6 |
| C12 | 提交 `node_modules`、构建产物、密钥 | 第一章 P35、P36 | §2.4 |

### 2.3 AI 使用规范

课程原则：**AI Allowed · Human Owned · Evidence Verified**（第一章 P37）。

落到本项目，具体化为四条：

1. AI 可以生成代码初稿、测试、文档草稿；
2. **契约（manifest 字段、消息类型、状态码矩阵）必须由人先定**，不得由 AI 反推；
3. 每一处 AI 生成的核心逻辑，必须能在答辩中逐行解释；解释不了的，重写或删除；
4. 测试必须验证"它真的会失败"——只跑通不叫验证（第三章 P37 同理）。

### 2.4 仓库与交付纪律

| 要求 | 出处 | 落实方式 |
|---|---|---|
| 每次改动小步提交，commit message 说明做了什么 | 第一章 P35 | 中文短句，禁止 `feat:`/`chore:` 之外的机器化格式堆砌 |
| README 必须说明：项目是什么、怎么安装、怎么运行、完成了哪些功能、AI 用在哪 | 第一章 P35、P36 | 仓库根目录 `README.md` |
| 不提交依赖目录、构建产物、密钥 | 第一章 P36 | `.gitignore` 覆盖 `node_modules/`、`data/*.local.json`、`.env` |
| 提交历史参与评价 | 第一章 P35 | 禁止一次性大提交 |

### 2.5 课程未覆盖、本项目不得引入

以下技术课程明确"未深入"或"不深入"（第一章 P34、第四章 P58）。本项目**不引入**，也不作为卖点：

- Git Flow、复杂分支策略、PR 流程、CI/CD
- GraphQL、gRPC、tRPC、WebSocket、SSE
- OAuth、JWT 体系（本项目无登录）
- OpenAPI 完整语法（可用其思想，不引入其工具链）
- API Gateway、服务网格

---

## 3. 技术栈（冻结）

### 3.1 运行时与语言

| 项 | 选定 | 说明 |
|---|---|---|
| 运行时 | Node.js 22 LTS | 与本机环境一致 |
| 语言 | JavaScript（ES2022，ESM） | 不使用 `.cjs`，不混用 CommonJS |
| 类型检查 | JSDoc 注解 + `// @ts-check` + `tsc --noEmit --checkJs` | 用类型检查的能力，不引入编译产物（理由见 ADR-001） |
| 包管理 | npm | 单一 lockfile，提交 `package-lock.json` |

### 3.2 后端

| 项 | 选定 | 说明 |
|---|---|---|
| HTTP 框架 | Fastify 5 | 课程指定路线的后端部分（第一章 P32） |
| 校验 | JSON Schema（Fastify 内置 ajv） | 与课程第四章的 Schema 要求一致 |
| 静态资源 | `@fastify/static` | 内核与插件同源托管 |
| 日志 | Fastify 内置 pino | 结构化 JSON 日志 |

### 3.3 前端

| 项 | 选定 | 说明 |
|---|---|---|
| 框架 | 无（原生 ES Modules） | 插件沙箱要求零构建，见 §14 D-01 |
| 构建工具 | 无 | 禁止 Vite / Webpack / esbuild |
| 模块加载 | 浏览器原生 `import` | 通过 `<script type="module">` |
| 插件容器 | `<iframe>`（同源） | 隔离样式与全局变量，见 §8.3 |

### 3.4 数据

| 项 | 选定 | 说明 |
|---|---|---|
| 存储 | 文件系统 JSON | `data/*.json` |
| 数据库 | **不使用** | 无 DB、无 ORM、无迁移工具 |
| 写入方式 | 临时文件 + `rename` 原子替换 | 见 §9.2 |
| 并发 | 单进程串行写入队列 | 见 §9.3 |

### 3.5 测试

| 项 | 选定 |
|---|---|
| 测试运行器 | `node:test` |
| 断言库 | `node:assert/strict` |
| 契约测试 | 自建"坏插件"样例集（§11.2） |

### 3.6 依赖白名单与预算

**生产依赖上限 5 个**，超出需 ADR。当前白名单：

1. `fastify`
2. `@fastify/static`

开发依赖上限 2 个：`typescript`（仅用于 `--checkJs`）。

**禁止引入**（无论是否"方便"）：

- 任何前端框架：React、Vue、Angular（除非 D-01 变更）、Svelte、Solid
- 任何 UI 组件库与 CSS 框架：Bootstrap、Tailwind、Element、Ant Design、shadcn 等
- 任何数据库客户端与 ORM：Prisma、Sequelize、Knex、better-sqlite3
- 任何前端构建工具与打包器
- 任何外部 CDN 资源（离线必须可完整运行）
- 任何第三方云服务与 AI 接口

新增依赖前必须回答三个问题并写入 ADR：解决什么问题、标准库为何不行、安全来源是否核实（C11）。

---

## 4. 系统架构

### 4.1 分层

| 层 | 目录 | 职责 | 不得做 |
|---|---|---|---|
| L0 内核 Shell | `shell/` | 清单拉取、插件装载、消息路由、状态维护、错误兜底 | 不得包含任何具体业务功能 |
| L1 契约 Contract | `contract/` | manifest 校验、协议版本协商、消息类型定义、常量 | 不得依赖 `shell/` 或 `plugins/` |
| L2 插件 Plugins | `plugins/*` | 各自实现具体功能，独立目录，独立入口 | 不得 import 内核代码 |
| L3 服务 Server | `server/` | REST API、静态托管、数据读写 | 不得包含插件逻辑 |

### 4.2 依赖方向（单向，不可逆）

```
plugins ──▶ contract ◀── shell ──▶ server(HTTP)
```

- 插件只能依赖 `contract/` 中的常量与工具；
- 内核只能依赖 `contract/`；
- `contract/` 不依赖任何一方；
- **禁止** `shell/` 直接 import 任何 `plugins/` 下的文件（违反 I1）。

### 4.3 目录结构（约定）

```
webjishu/                    仓库根目录
├─ docs/
│  ├─ ARCHITECTURE.md          本文档
│  ├─ api-contract.md          接口契约（人写，先于代码）
│  └─ adr/                     架构决策记录
├─ contract/
│  ├─ manifest.schema.json     清单的 JSON Schema
│  ├─ protocol.md              消息协议说明
│  ├─ messages.js              消息类型与常量
│  ├─ validate.js              manifest 校验器
│  └─ version.js               协议版本比较
├─ shell/
│  ├─ index.html               内核唯一入口
│  ├─ app.js                   启动与装配
│  └─ core/
│     ├─ registry.js           清单拉取与缓存
│     ├─ loader.js             iframe 装载与卸载
│     ├─ bridge.js             postMessage 收发与超时
│     └─ guard.js              权限与状态校验
├─ plugins/
│  └─ base64/                  manifest.json + index.html + plugin.js
├─ server/
│  ├─ server.js                装配 Fastify
│  ├─ discover.js              启动时扫描 plugins/，自动登记新插件
│  ├─ routes/
│  │  ├─ plugins.js
│  │  ├─ events.js
│  │  └─ health.js
│  └─ store/
│     ├─ read.js
│     └─ write.js              原子写与队列
├─ tests/
│  └─ contract.test.js         契约测试与 6 个坏样例
└─ data/
   ├─ plugins.json
   └─ events.json
```

**结构规则**：新增一个插件 = 新增一个 `plugins/<id>/` 目录；除此之外**不得**新增任何文件。这条是 I1 的操作化表述。

### 4.4 一次插件装载的时序（文字版）

1. 内核启动，`GET /api/plugins?state=enabled` 拉取清单列表；
2. 对每个清单执行 `contract/validate.js` 校验，失败则跳过并记事件 `manifest.invalid`；
3. 校验 `protocolVersion` 主版本是否等于内核支持版本，不等则拒载并记 `protocol.mismatch`；
4. 用户选择插件后，`loader.js` 创建 `<iframe src="{entry}">`；
5. 插件加载完成，发送 `plugin:ready`；内核在 3 秒内未收到则判定失败并移除 iframe；
6. 内核回复 `shell:init`，携带协议版本与已授予的权限；
7. 运行期间：插件 `plugin:resize` / `plugin:notify` / `plugin:request`；内核 `shell:ping` / `shell:teardown`；
8. 切换插件：内核发送 `shell:teardown`，等待 500ms，销毁 iframe。

### 4.5 边界与隔离

| 隔离维度 | 手段 | 效果 |
|---|---|---|
| 全局变量 | iframe 独立 `window` | 插件不得污染内核 |
| 样式 | iframe 独立文档 | 插件样式不外泄（内核样式也不外泄） |
| 依赖 | 每个插件自带，不共享 | 一个插件升级不影响其他 |
| 故障 | 内核 try/catch + iframe 异常不冒泡 | 满足 I3 |
| 数据 | 插件不直连 `data/`，只走 HTTP | 数据访问统一受服务端校验 |

---

## 5. 领域模型

### 5.1 实体

**Plugin（插件注册项）**

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 唯一，正则 `^[a-z][a-z0-9-]{2,31}$` |
| `manifest` | object | 原始清单，不可变 |
| `state` | enum | 见 §5.2 |
| `enabled` | boolean | 是否出现在可用列表 |
| `registeredAt` | string | ISO 8601 |
| `lastLoadedAt` | string \| null | 最近一次装载时间 |
| `failCount` | number | 连续装载失败次数，≥3 自动转 `error` |

**Event（运行事件）**

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 自增或 UUID |
| `type` | string | 见 §10.2 |
| `pluginId` | string \| null | 关联插件 |
| `level` | enum | `info` / `warn` / `error` |
| `detail` | object | 结构化上下文，不得含密钥 |
| `at` | string | ISO 8601 |

**Preference（本地偏好）**

| 字段 | 类型 | 说明 |
|---|---|---|
| `pluginId` | string | 主键 |
| `enabled` | boolean | 是否启用 |
| `order` | number | 排序权重 |
| `lastOpenedAt` | string \| null | 最近打开 |

### 5.2 插件状态机

```
registered ──validate──▶ validated ──enable──▶ enabled ⇄ disabled
     │                       │                    │
     └──── invalid ──────────┴────────────────────┴──▶ error
                                                      │
                                              remove ─┴──▶ removed
```

迁移规则（**违反即返回 409**）：

| 从 | 到 | 允许条件 |
|---|---|---|
| `registered` | `validated` | manifest 通过 schema 校验 |
| `registered` | `error` | 校验失败，记 `MANIFEST_INVALID` |
| `validated` | `enabled` | 协议主版本匹配 |
| `validated` | `error` | 协议不匹配，记 `PROTOCOL_MISMATCH` |
| `enabled` | `disabled` | 任意时刻允许 |
| `disabled` | `enabled` | 协议主版本仍匹配 |
| `enabled` / `disabled` | `error` | 连续装载失败 3 次 |
| 任意状态 | `removed` | 仅 `disabled` 状态可直接移除；否则先禁用 |
| `removed` | * | 不可逆，需重新注册 |

### 5.3 不可变规则

- `manifest.id` 一经注册不得修改；修改视为新插件；
- `manifest` 原文只读，任何"补丁式修改"禁止；
- `state` 只能通过 §5.2 的迁移表变更，不存在直接赋值。

---

## 6. 接口规范

### 6.1 通用约定

| 约定 | 规则 |
|---|---|
| 风格 | REST；URI 用名词复数，动作交给 Method（C3） |
| 前缀 | `/api/` |
| 方法语义 | GET 只读；POST 创建；PATCH 局部更新；DELETE 删除；PUT 本项目不使用 |
| 成功状态码 | 200 查询/更新；201 创建（带 `Location`）；204 删除 |
| 错误状态码 | 400 参数非法；404 资源不存在；409 状态冲突；500 服务端异常（C1） |
| 错误模型 | 统一为 `{ code, message, details?, requestId }`（C4） |
| 分页 | `?page=1&pageSize=20`，响应含 `items / page / pageSize / total` |
| 内容类型 | 请求与响应均为 `application/json; charset=utf-8` |
| 时间格式 | ISO 8601 字符串，UTC |
| 校验位置 | 路由层 schema → 业务层约束 → 落盘，三层都做（C7） |

**统一错误模型**

```json
{
  "code": "MANIFEST_INVALID",
  "message": "插件清单未通过校验",
  "details": [{ "field": "entry", "message": "entry 必须位于 /plugins/ 下" }],
  "requestId": "req_8f3k2"
}
```

`code` 为机器判读的稳定错误码；`message` 给人看；`details` 仅用于字段级错误；`requestId` 用于关联日志。

### 6.2 平台 API 清单

> 课程要求"至少 6 个接口 + 2 份 Schema"（第四章 P56）。本清单 8 个接口；Schema 共 4 份：清单主体（`manifest.schema.json`）、列表查询参数、PATCH 请求体、事件查询参数。

| # | 方法 | 路径 | 说明 | 成功 | 失败 |
|---|---|---|---|---|---|
| 1 | GET | `/api/plugins` | 插件列表，支持 `?state=&enabled=` | 200 | 400 |
| 2 | GET | `/api/plugins/:id` | 插件详情（含 manifest 原文） | 200 | 404 |
| 3 | POST | `/api/plugins` | 注册插件（提交 manifest） | 201 + Location | 400 / 409 |
| 4 | PATCH | `/api/plugins/:id` | 启用/禁用（body: `{enabled}`） | 200 | 400 / 404 / 409 |
| 5 | DELETE | `/api/plugins/:id` | 移除插件 | 204 | 404 / 409 |
| 6 | GET | `/api/plugins/:id/manifest` | 原始清单（供内核校验，不缓存） | 200 | 404 |
| 7 | GET | `/api/events` | 事件流，支持 `?pluginId=&type=&limit=` | 200 | 400 |
| 8 | GET | `/api/health` | 健康检查 | 200 | — |

### 6.3 关键契约摘要

**POST /api/plugins**

- 请求体：`manifest` 对象（见 §7.1）
- 成功：`201`，`Location: /api/plugins/{id}`，响应体为完整注册项
- 失败：
  - `400 MANIFEST_INVALID` — 字段缺失、类型错误、`id` 不合规、`entry` 越界
  - `409 PLUGIN_ID_CONFLICT` — `id` 已存在
- 幂等性：**非幂等**。重复提交同一 manifest 会得到 409，这是刻意设计（避免静默覆盖）。

**PATCH /api/plugins/:id**

- 请求体：`{ "enabled": true | false }`，其他字段一律 400
- 成功：`200`，返回更新后的注册项
- 失败：
  - `400 VALIDATION_ERROR` — 传入未允许的字段
  - `404 PLUGIN_NOT_FOUND`
  - `409 STATE_CONFLICT` — 例如对 `error` 状态执行启用
- 幂等性：**幂等**。重复设置同一值返回同一结果。

**DELETE /api/plugins/:id**

- 成功：`204`，无响应体
- 失败：
  - `404 PLUGIN_NOT_FOUND`
  - `409 STATE_CONFLICT` — 插件处于 `enabled`，必须先禁用
- 幂等性：**幂等**。重复删除返回 404，视为同一最终状态（契约中已写明）。

**GET /api/events**

- Query：`pluginId`（可选）、`type`（可选枚举）、`limit`（1–200，默认 50）
- 失败：`400 VALIDATION_ERROR`（limit 越界或 type 不在枚举内）
- 只读，Safe 且幂等。

---

## 7. 插件契约（本项目核心）

### 7.1 manifest 字段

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

| 字段 | 必填 | 类型 | 约束 |
|---|---|---|---|
| `id` | 是 | string | `^[a-z][a-z0-9-]{2,31}$`，全局唯一 |
| `name` | 是 | string | 1–24 字符 |
| `version` | 是 | string | 语义化版本 `MAJOR.MINOR.PATCH` |
| `protocolVersion` | 是 | integer | 正整数；是否受支持见 §7.4（ADR 0001） |
| `entry` | 是 | string | 同源绝对路径，必须以 `/` 结尾，必须以 `/plugins/` 开头 |
| `permissions` | 是 | string[] | 枚举子集，见 §7.5；空数组合法 |
| `capabilities` | 否 | string[] | 自由标签，用于筛选，不参与鉴权 |
| `description` | 否 | string | ≤ 80 字符 |

**校验必须发生在两个地方**：注册时（服务端）与装载前（内核）。两处都校验，不允许只做一处（C7）。

### 7.2 校验规则（按顺序执行，任一失败即拒）

1. JSON 可解析；
2. 必填字段齐全；
3. 类型与长度符合；
4. `id` 正则匹配；
5. `entry` 以 `/plugins/` 开头、以 `/` 结尾、不含 `..`；
6. `permissions` 每一项都在枚举内；
7. `protocolVersion` 为正整数；**是否受支持**由 §7.4 判定，不支持时返回 `PROTOCOL_MISMATCH`（ADR 0001）。

失败必须返回**具体到字段**的 `details`，不允许只返回"格式错误"。

### 7.3 消息协议

所有消息统一格式：

```json
{ "v": 1, "type": "plugin:ready", "requestId": "opt", "payload": {} }
```

**内核 → 插件**

| type | payload | 说明 |
|---|---|---|
| `shell:init` | `{ protocolVersion, pluginId, apiBase, permissions }` | 装载完成后下发上下文 |
| `shell:ping` | `{}` | 每 15s 一次，用于探测存活 |
| `shell:teardown` | `{}` | 卸载前通知，插件应停止定时器与未完成请求 |
| `shell:response` | `{ status, body, error? }` | 每次 `plugin:request` 之后回包，用 `requestId` 配对（ADR 0001） |

**插件 → 内核**

| type | payload | 说明 |
|---|---|---|
| `plugin:ready` | `{ protocolVersion }` | 必须在上线后 3s 内发出，否则判定装载失败 |
| `plugin:pong` | `{}` | 收到 `shell:ping` 后立即回；连续 3 次未回判定不健康（ADR 0001） |
| `plugin:resize` | `{ height }` | 上报内容高度，内核据此调整容器 |
| `plugin:notify` | `{ level, message }` | 请求内核提示，`level ∈ info/warn/error` |
| `plugin:request` | `{ method, path, body? }` | 经由内核代理访问 `/api/*` |
| `plugin:error` | `{ code, message }` | 插件自报异常，内核记事件但不崩溃 |

**协议规则**

- 未知 `type` 必须忽略并记录，不得抛异常（向前兼容）；
- 请求-响应由**插件**生成 `requestId`（会话内唯一），内核必须在 `shell:response` 中带回同一个值；同一 `requestId` 的重复响应丢弃后到者并记 `warn`（ADR 0001）；
- 消息体必须是纯 JSON，不得传函数、DOM 节点、`undefined`；
- 单条消息序列化后不得超过 256 KB（具体边界见 §7.7）。

### 7.4 版本协商

- `protocolVersion` 采用**主版本号**语义：主版本不同 → 直接拒载；
- 内核支持版本记录在 `contract/messages.js` 的 `SUPPORTED_PROTOCOL`；
- 拒绝时返回事件 `protocol.mismatch`，并在注册项上标 `error`；
- **不提供兼容层**。宁可拒载，也不做"尽力兼容"——兼容层会让契约失去约束力。

### 7.5 权限模型

权限枚举：

| 权限 | 含义 | 内核行为 |
|---|---|---|
| `read:api` | 读取 `/api/*` | 允许 `plugin:request` 使用 GET |
| `write:api` | 写入 `/api/*` | 允许 `plugin:request` 使用 POST/PATCH/DELETE |
| `notify` | 请求内核提示 | 允许 `plugin:notify` |
| `storage:local` | 使用 `localStorage` | 在 `shell:init.storagePrefix` 中下发命名空间前缀（如 `plugin:base64:`） |

**必须写明的诚实边界**：同源 iframe 无法在技术上阻止插件直接 `fetch`。因此：

- 插件权限是**能力协商与审计依据**，不是安全边界（与课程第一章 P23 的判断一致）；
- 真正的数据校验与权限判断在**服务端**，每个 `/api` 路由独立校验，不信任来源；
- 任何"插件声明了 `read:api` 就能读全部数据"的设计都是错的，服务端必须按资源再校验。

这一段必须原样保留在答辩材料中。**说清楚能力边界，比假装有沙箱更可信。**

### 7.6 降级与拒绝策略

| 情况 | 处理 | 用户可见结果 |
|---|---|---|
| manifest 不存在 | 跳过，记 `manifest.missing` | 该插件不出现 |
| manifest 校验失败 | 标记 `error`，记 `MANIFEST_INVALID` | 显示为不可用，附原因 |
| 协议不匹配 | 拒载，记 `PROTOCOL_MISMATCH` | 显示版本不兼容 |
| 3 秒内未 `ready` | 销毁 iframe，记 `PLUGIN_LOAD_FAILED` | 显示加载失败，可重试 |
| 插件运行中报错 | 捕获 `plugin:error`，记事件 | 当前插件区域降级，内核与其他插件不受影响 |
| `entry` 返回 404 | 视同加载失败，`failCount + 1` | 同上 |

**I3 的验收标准**：任意一个插件崩溃，内核页面不得白屏、不得丢失其他插件的状态。

### 7.7 数值边界

全部边界集中在 `contract/messages.js` 的 `LIMITS`，任何一处硬编码数字都视为缺陷；完整表见 `contract/protocol.md` §5。

| 项 | 常量 | 值 | 超限行为 |
|---|---|---|---|
| ready 超时 | `READY_TIMEOUT_MS` | 3000 ms | 销毁 iframe，记 `plugin.load_failed` |
| teardown 等待 | `TEARDOWN_WAIT_MS` | 500 ms | 到点强制销毁 |
| ping 间隔 | `PING_INTERVAL_MS` | 15000 ms | — |
| 单条消息 | `MAX_MESSAGE_BYTES` | 256 KB | 丢弃 + `warn` |
| 内容高度 | `MIN_HEIGHT` / `MAX_HEIGHT` | 40 / 4000 px | 内核截断 + `warn` |
| notify 文本 | `MAX_NOTIFY_MESSAGE` | 200 字符 | 截断 + `warn` |
| 清单描述 | `MAX_DESCRIPTION` | 80 字符 | 注册时 400 |

内核必须把 `height` 当作不可信输入：非数字丢弃，越界截断。插件上报 `1e9` 不得撑爆内核布局。

---

## 8. 安全模型

### 8.1 信任边界

- **服务端是唯一信任边界**（第一章 P23）。前端与插件的一切输入都不可信；
- 插件清单本身是**外部输入**，必须校验（C7）；
- 插件上报的 `height`、`message` 都按不可信数据处理，必须做类型与长度限制；
- 内核不得因为"这个插件是自己写的"而跳过校验。

### 8.2 校验位置

```
HTTP 请求 → 路由 schema 校验 → 业务约束校验 → 落盘
                 ↓ 失败 400        ↓ 失败 400/409
```

- 路由层：类型、必填、长度、枚举、数值范围；
- 业务层：唯一性、状态迁移合法性、引用完整性；
- 落盘层：只写经过前两层的数据，不做"边写边修"。

### 8.3 隔离手段

| 手段 | 配置 | 目的 |
|---|---|---|
| iframe 同源 | `src` 指向 `/plugins/…` | 便于 `postMessage` 与高度回传 |
| `sandbox` | `allow-scripts allow-same-origin` | 限制顶层跳转与表单提交 |
| CSP | `frame-ancestors 'self'` | 防止被外部站点嵌入 |
| 路径白名单 | `entry` 必须在 `/plugins/` 下 | 防止指向任意路径 |
| 目录隔离 | 每个插件一个目录 | 构造上无法互相引用 |

### 8.4 本项目不做的安全能力（明确列出）

- 不做登录、会话、Token；
- 不做插件代码签名与完整性校验；
- 不做网络出口限制（同源环境下无法可靠实现）；
- 不返回任何异常堆栈给客户端（C5），统一映射为 `INTERNAL_ERROR`。

---

## 9. 数据持久化

### 9.1 形态

- 全部数据落在 `data/` 下的单个 JSON 文件；
- 文件结构：`{ "version": 1, "items": [] }`，**带版本号**，便于将来迁移；
- 读取时若 `version` 不匹配，拒绝启动并给出明确错误，不做静默兼容。

### 9.2 写入原子性

```
1. 序列化为字符串
2. 写入 data/xxx.json.tmp
3. fs.rename(tmp, target)   ← 同分区内原子
4. 失败则删除 tmp，保留原文件
```

禁止直接 `writeFile` 覆盖目标文件——中途崩溃会产生半截 JSON。

### 9.3 并发策略

- 单进程，所有写操作进入**串行队列**；
- 队列长度上限 100，超出返回 `503 SERVER_BUSY`；
- 读操作读内存缓存，缓存由写操作成功后失效；
- 不使用文件锁（单进程无需）。

### 9.4 备份

- 每次启动时，若 `data/` 存在且非空，复制一份到 `data/backup/{YYYYMMDD-HHmm}/`；
- 备份最多保留 5 份，超出删除最旧；
- `data/backup/` 不提交仓库。

---

## 10. 可观测性

### 10.1 日志格式

每行一条 JSON（JSON Lines），字段固定：

```json
{ "t": "2026-11-25T10:12:33.412Z", "level": "info", "event": "plugin.loaded", "pluginId": "base64", "ms": 43, "requestId": "req_8f3k2" }
```

不得记录：请求体全文、任何密钥、文件绝对路径。

### 10.2 事件类型

| type | level | 触发时机 |
|---|---|---|
| `plugin.registered` | info | 注册成功 |
| `plugin.enabled` / `plugin.disabled` | info | 状态切换 |
| `plugin.removed` | info | 移除 |
| `plugin.loaded` | info | 装载完成并收到 `ready` |
| `plugin.load_failed` | error | 超时或 404 |
| `manifest.invalid` | error | 校验失败 |
| `protocol.mismatch` | error | 版本不兼容 |
| `plugin.runtime_error` | error | 插件自报异常 |
| `api.request` | info | 每次 API 调用（含状态码与耗时） |

### 10.3 错误码表

| code | HTTP | 含义 |
|---|---|---|
| `VALIDATION_ERROR` | 400 | 参数不合法 |
| `MANIFEST_INVALID` | 400 | 清单校验失败 |
| `PLUGIN_NOT_FOUND` | 404 | 插件不存在 |
| `PLUGIN_ID_CONFLICT` | 409 | id 重复 |
| `STATE_CONFLICT` | 409 | 状态迁移不允许 |
| `PROTOCOL_MISMATCH` | 409 | 协议版本不兼容 |
| `PERMISSION_DENIED` | 403 | 权限不足（保留，本期无登录不使用） |
| `SERVER_BUSY` | 503 | 写入队列溢出 |
| `INTERNAL_ERROR` | 500 | 未预期异常，不暴露细节 |
| `NOT_FOUND` | 404 | 接口路径不存在（平台路由层，不用于业务资源） |

---

## 11. 测试与验收

### 11.1 分层

| 层 | 范围 | 工具 |
|---|---|---|
| 单元 | `validate.js`、`version.js`、状态迁移表 | `node:test` |
| 集成 | 注册 → 启用 → 拉清单 → 装载 | `node:test` + 本地启动 |
| 契约 | 坏插件样例集 | 自建 fixture |
| 手工 | Network 面板验证状态码 | DevTools |

### 11.2 契约测试（必须全部通过）

准备 6 个"故意不合规"的 fixture，每一个都必须被拒绝，且错误码正确：

1. `manifest.json` 语法错误 → `MANIFEST_INVALID`
2. 缺 `entry` 字段 → `MANIFEST_INVALID`，`details` 含 `entry`
3. `entry` 指向 `/etc/passwd` → `MANIFEST_INVALID`
4. `id` 用大写字母 → `MANIFEST_INVALID`
5. `protocolVersion: 2` → `PROTOCOL_MISMATCH`
6. `permissions` 含未定义项 → `MANIFEST_INVALID`

**验收要求**：这 6 个用例必须能独立运行，且必须证明"改坏校验器后测试会失败"（C10）。

### 11.3 验收证据

每个里程碑交付时必须附带：

- 测试运行输出（截图或日志）；
- Network 面板截图：至少覆盖 201 / 400 / 409 三种状态；
- 一段 200 字以内的说明：本阶段做了什么、AI 参与了哪些、人工修改了什么。

---

## 12. 里程碑

| 阶段 | 目标 | 交付物 | 完成判据 |
|---|---|---|---|
| **M0 契约冻结** | 不写业务代码，只定契约 | `manifest.schema.json`、`protocol.md`、`api-contract.md`、6 个坏样例 | 6 个样例全部被正确拒绝；教师确认 D-01 |
| **M1 内核跑通** | 一个插件能装载 | `shell/` 全部、`server/` 三个路由、`plugins/base64` | 注册 → 启用 → 装载 → 收到 ready；Network 可见 201/200 |
| **M2 插件扩展** | 三个插件共存 | `api-tester`、`regex-tester`、权限协商、失败隔离 | 任意插件崩溃不影响内核；权限未授予时请求被拦 |
| **M3 收尾** | 可交付 | 事件日志、测试套件、README、答辩材料 | 契约测试全绿；README 含 AI 使用说明 |

**阶段纪律**：M0 未完成不得进入 M1。违反此条视为架构失败，不是进度问题。

---

## 13. 冻结条款（不可协商）

| 编号 | 条款 |
|---|---|
| **F1** | 内核不得 import 任何插件代码（I1） |
| **F2** | 新增插件不得修改 `shell/` 与 `contract/` 下任何文件 |
| **F3** | 无 manifest 的页面一律不得装载（I2） |
| **F4** | API 必须使用 REST 语义与正确状态码；禁止全 200（C1） |
| **F5** | 错误响应必须使用统一模型（C4） |
| **F6** | 不引入数据库、ORM、前端框架、构建工具（§3.6） |
| **F7** | 生产依赖不得超过 5 个；新增须 ADR |
| **F8** | 不能逐行解释的核心代码不得提交（C8） |
| **F9** | 不提交 `node_modules/`、`data/backup/`、任何密钥（C12） |
| **F10** | 单插件故障不得导致内核白屏（I3） |

违反 F1–F10 任意一条的改动，**直接回退，不进入评审**。

---

## 14. 待确认项

| 编号 | 问题 | 影响 | 截止 | 默认方案 |
|---|---|---|---|---|
| **D-01** | 课程技术路线指定 Angular 22 + Fastify + TypeScript（第一章 P32），本项目前端是否必须使用 Angular？ | 决定 `shell/` 的实现形态；不影响 `contract/` 与 `plugins/` | M0 结束前，需教师确认 | 采用原生 ES Modules；若必须 Angular，则仅 `shell/` 下沉为 Angular 应用，插件仍为独立页面，改造点三处：路由容器、消息桥、静态托管路径 |

D-01 未关闭前，**不得开始 `shell/` 编码**。这是本项目唯一允许阻塞进度的未决事项。

> **v1.1 现状**：为不阻塞 M1，已按上表默认方案（原生 ES Modules）实现 `shell/`。若教师最终要求 Angular 22，改造点仅限外壳（路由容器、消息桥、静态托管路径），`contract/` 与 `plugins/` 不受影响。

---

## 15. 变更流程

15.1 任何涉及 §3（技术栈）、§5.2（状态机）、§6（接口）、§7（契约）、§13（冻结条款）的修改，必须走 ADR。

15.2 ADR 存放于 `docs/adr/`，命名 `NNNN-短标题.md`，内容固定四段：

```
## 背景
为什么现在必须做这个决定

## 选项
A / B / C，各自代价

## 决定
选哪个，一句话说清

## 后果
哪些地方要改，哪些约束被放松或收紧
```

15.3 ADR 通过后，同步更新本文档并升版本号（次版本号 +1）。文档与 ADR 必须同时提交。

15.4 紧急修复可先改代码，但必须在 48 小时内补 ADR；逾期视为违规提交。

15.5 本文档正文不允许"就地小改"。任何正文变动都是一次版本发布。

---

## 附录 A · 课程条款对照表

| 课程条款 | 出处 | 本文档落点 |
|---|---|---|
| 技术路线 Angular 22 + Fastify + TypeScript | 第一章 P32 | §3.2、§3.3、§14 D-01 |
| AI Allowed · Human Owned · Evidence Verified | 第一章 P37 | §2.3 |
| AI 使用五条底线 | 第一章 P39 | §2.3、§13 F8、§11.2 |
| 状态码语义（200/201/204/400/401/403/404/409/500） | 第一章 P28、第四章 P23–P28 | §6.1、§10.3 |
| 禁止"全部返回 200" | 第四章 P29 | §6.1、§13 F4 |
| 统一错误模型 | 第四章 P43 | §6.1、§13 F5 |
| Validation 必须在业务逻辑之前 | 第四章 P42 | §8.2 |
| REST：资源式 URI，Path/Query/Body 分工 | 第四章 P34–P35 | §6.1 |
| 至少 6 个接口、2 份 Schema | 第四章 P56 | §6.2（8 个接口，3 份 Schema） |
| 前端权限不是安全边界 | 第一章 P23 | §7.5、§8.1 |
| Git 最小工作流与 README 要求 | 第一章 P34–P36 | §2.4 |
| 不提交 node_modules / 密钥 | 第一章 P36 | §2.4、§13 F9 |
| 课程未深入：GraphQL/gRPC/OAuth/CI-CD 等 | 第一章 P34、第四章 P58 | §2.5 |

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

---

*本文档 v1.0，自 M0 阶段起生效。*
