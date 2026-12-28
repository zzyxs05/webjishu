# 工作台 · 需求规格说明

| | |
|---|---|
| 文档版本 | v1.0 |
| 日期 | 2026-12-28 |
| 对应项目 | webjishu（可扩展开发者工作台） |
| 关联文档 | `docs/ARCHITECTURE.md`（架构）、`docs/api-contract.md`（接口契约）、`contract/protocol.md`（消息协议） |

---

## 1. 引言

### 1.1 目的

本文说明「可扩展开发者工作台」（下称"工作台"）的需求背景、用户与使用上下文、
业务过程、功能与非功能需求及验收标准。架构如何落地见 `docs/ARCHITECTURE.md`，
接口细节见 `docs/api-contract.md`，本文不重复。

### 1.2 范围

工作台是一个运行在浏览器中的单机 Web 应用：**一个宿主 + 一套契约 + N 个插件**。
内核只负责插件的注册、装载、隔离与通信，具体工具能力全部由插件提供；
新增一个工具只需新增一个插件目录，不改内核代码。

首期随仓库提供六个内置插件：Base64 编解码、JSON 格式化、时间戳转换、
格式清洗、正则测试、插件事件台。

**明确不做**（范围边界，详见 `ARCHITECTURE.md` §1.1）：插件市场与远程安装、
多用户登录与角色权限、低代码编排、移动端 / 桌面打包、实时协作与 WebSocket、
微前端框架。

### 1.3 读者

课程任课教师（评审需求与实现的一致性）、项目作者（开发与自测依据）、
后续维护者与参与本项目的 AI 工具。

### 1.4 术语

| 术语 | 含义 |
|---|---|
| 内核 / Shell | 宿主程序，负责清单拉取、装载、消息路由、状态维护、错误兜底 |
| 契约 / Contract | manifest 结构与消息协议的统称，是插件接入的唯一依据 |
| 插件 / Plugin | 独立页面单元，通过 `manifest.json` 声明，运行在同源 iframe 中 |
| 清单 / manifest | 插件的 JSON 声明文件（id、name、version、entry、permissions 等） |
| 装载 / mount | 创建 iframe、下发 `shell:init`、收到 `plugin:ready` 的完整过程 |
| 降级 / degrade | 插件不可用时内核保持运行并给出可理解的状态 |

---

## 2. 选题背景与目标

### 2.1 背景与问题

日常开发中大量小工具（编解码、JSON 格式化、时间戳换算、正则调试、文本清洗）
散落在各个网页与命令行里，存在三个问题：

1. **入口分散**：每个工具一个页面，数据格式与交互习惯不统一；
2. **难以扩展**：把新工具塞进一个单体页面，改一处动全身，工具之间互相影响；
3. **缺少隔离**：一个工具脚本报错，整个页面白屏。

Web 技术课程要求综合运用现代前端框架、RESTful 接口、JSON 数据交换与组件化设计
完成一个完整应用。工作台正是把这些课程技能串起来的一个载体，同时在工程上回答
"如何让一个前端应用可以低成本地持续接入新功能"。

### 2.2 目标

| 编号 | 目标 | 衡量方式 |
|---|---|---|
| G1 | 内核稳定、插件可扩展 | 新增插件只新增 `plugins/<id>/` 目录，不修改 `shell/`、`contract/`（不变量 I1） |
| G2 | 插件声明式接入 | 任何插件都必须有 `manifest.json` 并通过校验，没有硬编码注册通道（I2） |
| G3 | 故障隔离 | 任意插件加载失败、协议不匹配或运行中报错，内核不白屏、其他插件不受影响（I3） |
| G4 | 前后端分离的数据通路 | 前端只通过 REST API + 契约访问服务端数据，所有接口有输入/输出 Schema |
| G5 | 现代前端工程实践 | Angular 22（组件化 + Signal + Router + HttpClient + Signal Forms）+ Tailwind CSS 4 |
| G6 | 可验证的质量 | 自动化测试覆盖契约、业务规则、存储并发与 8 个接口的成功/错误路径，且用例可证伪 |

### 2.3 预期达到的效果

打开 `http://127.0.0.1:3000/` 后，用户看到插件清单与侧栏列表；点击任一插件即启用并装载，
在画布内使用；切换插件时上一个插件被安全卸载；插件崩溃或加载超时只影响当前画布，
侧栏与其他插件仍可用；注册新插件在前端即时校验、在服务端二次拒绝非法输入；
所有运行事件可在「插件事件台」中按时间查看。

---

## 3. 用户与使用上下文

### 3.1 用户角色

| 角色 | 描述 | 关注点 |
|---|---|---|
| 主要用户：开发者 / 课程学生 | 在本机启动服务后使用内置工具，或接入自己写的新插件 | 打开快、工具齐、切插件不丢状态、新增插件成本低 |
| 次要用户：课程评审 / 协作者 | 阅读代码与文档、运行测试、按契约扩展插件 | 架构清晰、契约可执行、测试可证伪、文档与实现一致 |

本期为单机单用户工具，**不设登录与角色权限**，因此不区分线上多租户角色。

### 3.2 使用上下文

| 维度 | 说明 |
|---|---|
| 运行环境 | 本地 Node.js 24 LTS 进程监听 3000 端口；浏览器访问 `http://127.0.0.1:3000/` |
| 网络 | 完全离线可运行，不依赖外部 CDN、在线字体或云服务 |
| 设备 | 桌面浏览器为主（≥761px 侧栏常驻）；窄屏（≤760px）侧栏折叠为抽屉，保证可用 |
| 数据 | 无数据库；运行状态落在 `data/*.json`，刷新页面不丢注册表与事件 |
| 前置操作 | `npm install` → `npm run build`（壳层与插件共享样式）→ `npm start` |

### 3.3 典型使用场景

**S1 首次使用内置工具**

用户打开首页 → 看到 "共 6 个插件，6 个已启用" → 点击「Base64 编解码」→ 画布装载插件 →
输入文本即时得到编码结果 → 切到「时间戳转换」→ 上一个插件被卸载，画布显示新插件。

**S2 注册一个新插件**

用户点击侧栏「注册插件」→ 填写 id、名称、版本、入口路径（`/plugins/my-tool/`）、协议版本、
权限、说明 → 前端按与 `manifest.schema.json` 一致的规则即时提示 →
提交后服务端校验并落库，返回 201 与新插件（状态为未启用）→ 返回首页可见新插件 →
把工具目录放进 `plugins/my-tool/` 后无需改代码，重启服务即被自动发现。

**S3 插件异常时的降级**

某插件入口路径错误或 3 秒内未发出 `plugin:ready` → 内核销毁 iframe，画布显示失败原因，
侧栏与其他插件不受影响；用户可切换其他插件继续工作。

**S4 查看运行事件**

用户打开「插件事件台」→ 插件通过 `plugin:request` 经内核代理读取 `/api/events` →
列表显示时间、事件类型、插件 id；可按类型/插件过滤（接口参数）核对注册、启用、装载、
协议不匹配、运行时报错等事件。

**S5 窄屏使用**

用户在窄屏下打开页面 → 顶栏出现菜单按钮 → 点击后侧栏以抽屉形式滑出，遮罩点击关闭；
选择插件后抽屉自动收起。

---

## 4. 业务过程

### 4.1 主业务流程

```mermaid
flowchart TD
    A[启动服务 npm start] --> B[扫描 plugins/ 目录<br/>校验 manifest]
    B -->|合法| C[登记为 validated 状态]
    B -->|非法/协议不匹配| E[记事件并跳过该目录<br/>不影响其他插件]
    C --> D[打开工作台页面<br/>GET /api/plugins]
    D --> F{用户选择插件}
    F -->|未启用| G[PATCH /api/plugins/:id<br/>enabled=true]
    F -->|已启用| H[GET /api/plugins/:id/manifest<br/>二次校验与版本判定]
    G --> H
    H -->|通过| I[创建 iframe 并先挂消息桥<br/>下发 shell:init]
    I --> J{3 秒内收到 plugin:ready?}
    J -->|是| K[装载完成 画布可用]
    J -->|否| L[销毁 iframe 记 plugin.load_failed<br/>画布显示可重试提示]
    K --> M[运行期：resize/notify/request/心跳]
    M -->|切换插件| N[下发 shell:teardown<br/>等 500ms 后销毁 iframe]
    N --> F
    M -->|运行时报错/连续心跳失败| O[记事件 当前插件降级<br/>内核与其他插件不受影响]
```

### 4.2 插件生命周期状态机

```mermaid
stateDiagram-v2
    [*] --> registered: 注册 / 自动发现
    registered --> validated: manifest 通过校验
    registered --> error: 校验失败 MANIFEST_INVALID
    validated --> enabled: 启用且协议主版本匹配
    validated --> error: 协议不匹配 PROTOCOL_MISMATCH
    enabled --> disabled: 禁用
    disabled --> enabled: 重新启用（协议仍匹配）
    enabled --> error: 连续装载失败 3 次
    disabled --> error: 连续装载失败 3 次
    enabled --> [*]: 移除（不限状态，启用中不可删）
```

### 4.3 插件请求代理过程（权限最小化闭环）

```mermaid
sequenceDiagram
    autonumber
    participant P as 插件 iframe
    participant R as contract/runtime.js
    participant S as 内核 bridge
    participant A as 服务端 /api
    P->>R: host.request(GET, /api/events)
    R->>S: plugin:request {requestId, method, path}
    S->>S: 校验 origin/source、权限 read:api、路径白名单、大小限制
    S->>A: 代理请求（带同一 requestId）
    A-->>S: HTTP 响应（成功 body / 错误 code）
    S-->>R: shell:response {requestId, payload}
    R-->>P: resolve(body) 或 reject(error)
```

内核只做能力协商与输入夹紧，**不是安全边界**；真正的校验在每个服务端路由
（`ARCHITECTURE.md` §6.5 / §8.1）。

### 4.4 功能结构

```mermaid
flowchart LR
    W[可扩展开发者工作台] --> U[用户界面]
    W --> C[插件契约]
    W --> S[服务端 API]
    W --> P[内置插件]
    U --> U1[首页：插件清单]
    U --> U2[侧栏：启用/选中/拖拽排序]
    U --> U3[画布：iframe 装载/错误态]
    U --> U4[注册插件表单]
    C --> C1[manifest 校验]
    C --> C2[消息协议与版本协商]
    C --> C3[插件运行时]
    S --> S1[插件注册表 CRUD]
    S --> S2[启停状态机]
    S --> S3[运行事件流]
    S --> S4[健康检查]
    P --> P1[Base64]
    P --> P2[JSON]
    P --> P3[时间戳]
    P --> P4[格式清洗]
    P --> P5[正则]
    P --> P6[事件台]
```

---

## 5. 功能需求

优先级：M（必须）/ S（应该）/ C（可以）。

### 5.1 插件管理

| 编号 | 需求 | 优先级 | 说明 / 验收要点 |
|---|---|---|---|
| FR-01 | 服务启动时自动发现插件 | M | 扫描 `plugins/<dir>/manifest.json`，合法登记为 `validated`，不自动启用；非法目录记事件后跳过（G2/G3） |
| FR-02 | 查看插件列表与详情 | M | `GET /api/plugins` 支持 `state/enabled/page/pageSize` 过滤与分页；详情含清单原文 |
| FR-03 | 注册插件 | M | `POST /api/plugins` 校验 manifest；成功 201 + `Location`；`id` 重复 409；字段非法 400 且 `details` 定位到字段 |
| FR-04 | 启用 / 禁用插件 | M | `PATCH /api/plugins/:id` body 仅接受 `enabled`；启用要求协议主版本匹配；重复启用幂等 |
| FR-05 | 移除插件 | S | `DELETE /api/plugins/:id`；启用中删除返回 409 STATE_CONFLICT；成功 204 |
| FR-06 | 获取原始清单 | S | `GET /api/plugins/:id/manifest`，`Cache-Control: no-store`，装载前内核二次校验 |
| FR-07 | 事件查询 | M | `GET /api/events` 支持 `pluginId/type/limit`；事件最多保留 500 条，超出丢最旧 |
| FR-08 | 健康检查 | C | `GET /api/health` 返回服务状态 |

### 5.2 内核与插件装载

| 编号 | 需求 | 优先级 | 说明 / 验收要点 |
|---|---|---|---|
| FR-09 | 插件清单双重校验 | M | 注册时服务端 schema 校验 + 装载前内核 `validate.js` 校验，两处语义一致；6 个坏样例全部被拒且错误码正确 |
| FR-10 | 协议版本协商 | M | 主版本不同直接拒载；注册/启用时返回 409 PROTOCOL_MISMATCH，事件类型为 `protocol.mismatch` |
| FR-11 | iframe 隔离装载 | M | 同源 iframe + `sandbox="allow-scripts allow-same-origin"`；先挂消息桥再设 `src`；`entry` 必须以 `/plugins/` 开头、以 `/` 结尾 |
| FR-12 | 就绪超时与心跳 | M | 3 秒内未收到 `plugin:ready` 则销毁 iframe 并记 `plugin.load_failed`；运行期心跳失败记事件并标记不健康，不直接销毁 |
| FR-13 | 卸载宽限期 | S | 切换插件先发 `shell:teardown`，等待 500ms 后再销毁 iframe |
| FR-14 | 统一消息协议 | M | 信封 `{v,type,requestId?,payload}`；收发先验 `origin/source`；未知类型忽略并记录；单条消息 ≤256KB，超限丢弃并记 warn |
| FR-15 | 插件请求代理 | M | 插件经 `plugin:request` → 内核代理 → `shell:response` 访问 `/api/*`；无权限或路径越界被拒；插件不直接读 `data/` |
| FR-16 | 插件高度自适应 | S | 插件内容高度变化上报 `plugin:resize`，内核校验数值边界（非数字丢弃、越界截断）后设置 iframe 高度 |
| FR-17 | 运行事件记录 | M | 记录 `plugin.registered/enabled/disabled/removed/loaded/load_failed`、`manifest.invalid`、`protocol.mismatch`、`plugin.runtime_error` 等 |
| FR-18 | 故障降级 | M | 任意插件崩溃，内核不白屏、不丢失其他插件状态；画布显示可理解的错误与重试提示 |

### 5.3 用户界面

| 编号 | 需求 | 优先级 | 说明 / 验收要点 |
|---|---|---|---|
| FR-19 | 首页插件清单 | M | 展示名称、说明、启用状态；点击已启用项直接打开，未启用项先启用再打开；可显示加载/空/错误态 |
| FR-20 | 侧栏插件列表 | M | 显示全部插件；当前项高亮；可拖拽排序（含 Alt+↑/↓ 键盘替代）；排序偏好持久化；异常插件不可点击并提示原因 |
| FR-21 | 画布四种状态 | M | idle / loading / error / ready 均有界面表达，错误态给出原因与建议 |
| FR-22 | 注册表单 | M | 字段与 `manifest.schema.json` 一致；前端即时校验（必填、长度、正则、版本格式）；提交按状态码分流：201 成功、400 定位字段、409 保留输入并提示 |
| FR-23 | 响应式布局 | S | 桌面侧栏常驻可收起（56px 图标态）；窄屏侧栏变抽屉 + 遮罩；顶栏/底栏在窄屏不溢出 |
| FR-24 | 状态与事件展示 | S | 顶栏显示服务连接状态；底栏显示最近事件与已启用数量 |

### 5.4 内置插件

| 编号 | 插件 | 需求 | 优先级 |
|---|---|---|---|
| FR-25 | base64 | 文本与 Base64 互转，支持 UTF-8 与 URL Safe，支持自定义字符表并校验字符合法性 | M |
| FR-26 | json-fmt | JSON 格式化/压缩/键排序，支持缩进选择，非法 JSON 明确报错并定位 | M |
| FR-27 | timestamp | 10 位/13 位时间戳与日期字符串互转，展示本地时间、UTC、ISO、相对时间，点击行复制 | M |
| FR-28 | text-clean | 清洗剪贴板/文本：零宽字符、全角空格、行尾空白、Markdown 标记、行号，可撤销写回 | M |
| FR-29 | regex | 正则匹配高亮、匹配列表、替换预览、标志位开关、收藏常用正则（存插件命名空间 localStorage） | M |
| FR-30 | event-log | 只申请 `read:api`，经内核代理读事件列表，展示 requestId 与事件类型 | M |

每个插件页面应可脱离内核单独打开调试（运行时退化为直连 `fetch`）。

---

## 6. 非功能需求

| 编号 | 类别 | 需求 | 验收要点 |
|---|---|---|---|
| NFR-01 | 性能 | 首屏可用、交互响应及时；本地服务启动后的列表与详情请求为毫秒级 | 列表/详情接口在本地测试环境下快速返回；装载超时上限 3 秒可配置在 `LIMITS` |
| NFR-02 | 可靠性 | 写操作原子、并发不丢更新 | 临时文件 + rename 原子替换；写操作进单进程串行队列（上限 100，溢出返回 503）；并发追加测试不丢条 |
| NFR-03 | 安全性 | 服务端是唯一信任边界；不信任任何外部输入 | 路由 schema → 业务约束 → 落盘三层校验；500 不返回原始异常/堆栈；日志不记请求体全文、密钥、绝对路径；静态托管不暴露 `docs/`、`tests/`、`data/` |
| NFR-04 | 安全性 | 插件权限为能力协商与审计依据，不假装安全边界 | 文档明示同源 iframe 无法阻止直接 fetch；服务端每个路由独立校验 |
| NFR-05 | 可维护性 | 单一事实来源 | 架构以 `ARCHITECTURE.md` 为准，接口以 `api-contract.md` 为准，消息以 `protocol.md` 为准；改动需走 ADR |
| NFR-06 | 可扩展性 | 新增插件零内核改动 | 新插件仅新增 `plugins/<id>/` 目录；共享样式如需新类在 `tailwind.src.css` 追加；不触碰 `shell/`、`contract/` |
| NFR-07 | 可测试性 | 测试可证伪、不占端口 | `buildApp()` 与 `listen` 分离，接口测试用 `fastify.inject()`；关键断言验证过"改坏实现会转红" |
| NFR-08 | 可用性 | 键盘可达、焦点可见、减少动效偏好生效 | 所有交互可键盘操作；focus-visible 样式统一；`prefers-reduced-motion` 时关闭过渡 |
| NFR-09 | 兼容性 | 支持现代常青浏览器（Chrome/Edge/Firefox/Safari 近两年版本），桌面优先、窄屏可用 | 桌面与窄屏布局均可用；不依赖外部 CDN |
| NFR-10 | 可观测性 | 结构化日志 + 事件流 | pino 每行 JSON；`requestId` 串联日志与响应；事件文件按上限滚动 |
| NFR-11 | 工程质量 | 依赖克制 | 生产依赖仅 `fastify`、`@fastify/static`；样式只引入 Tailwind CSS；数据库客户端、UI 组件库、外部 CDN 不引入 |
| NFR-12 | 学术规范 | AI 使用遵守课程原则 | AI Allowed · Human Owned · Evidence Verified；契约先由人定义，AI 辅助初稿；核心逻辑可逐行解释 |

---

## 7. 约束与假设

### 7.1 约束

- **技术路线**：前端 Angular 22 + 样式 Tailwind CSS 4 + 后端 Node.js 24 / Fastify 5（课程指定路线）。
- **形态**：SPA；前后端同源部署，一个进程同时托管 API、壳层构建产物与插件静态资源。
- **存储**：无数据库，`data/*.json`；不提交 `node_modules/`、构建产物、`data/`、密钥。
- **协议**：插件协议主版本当前仅支持 1，不做兼容层。
- **离线**：运行时不访问外网；所有前端依赖本地打包。

### 7.2 假设

- 用户在具备 Node.js 24 的本机上通过 `npm install && npm run build && npm start` 运行；
- 插件页面与内核同源部署在 `/plugins/` 下；
- 单用户单机使用，不存在并发多用户写入场景（但存储层仍按并发安全设计）。

---

## 8. 验收标准与需求追踪

### 8.1 关键验收标准

1. `npm test` 全部通过（66 条：契约坏样例、编解码往返、业务规则、存储并发、8 个接口成功/错误路径）。
2. 浏览器走通 S1–S5：首页清单、插件装载/切换、注册表单（201/400/409）、事件台、窄屏抽屉。
3. 6 个契约坏样例全部被拒且错误码正确；坏插件目录不影响其他插件装载。
4. 新增一个插件目录后重启服务即可被发现并出现在侧栏，`shell/` 与 `contract/` 无改动。
5. 文档与实现一致：接口、状态码、错误码、消息类型与契约文档一致。

### 8.2 需求追踪矩阵

| 需求域 | 实现位置 | 验证 |
|---|---|---|
| FR-01～FR-08 插件管理 API | `server/routes/*.js`、`server/services/plugins.js`、`server/discover.js` | `tests/api.test.js`、`tests/service.test.js` |
| FR-09、FR-10 校验与版本 | `contract/validate.js`、`contract/version.js`、`contract/manifest.schema.json` | `tests/contract.test.js` |
| FR-11～FR-18 装载/协议/隔离/降级 | `shell/app/core/bridge.ts`、`shell/app/pages/stage.ts`、`contract/runtime.js`、`contract/messages.js` | 手工走查 + `tests/contract.test.js`（常量/边界） |
| FR-19～FR-24 界面 | `shell/app/app.ts`、`components/plugin-list.ts`、`pages/{home,stage,register}.ts` | 浏览器逐页检查（桌面/窄屏/收起态） |
| FR-25～FR-30 内置插件 | `plugins/*/` | 手工走查；`tests/contract.test.js`（base64 往返） |
| NFR-02 存储并发 | `server/store/{read,write}.js` | `tests/store.test.js` |
| NFR-03 安全与错误模型 | `server/app.js`、`server/schemas.js`、`server/errors.js` | `tests/api.test.js` |
| NFR-05、NFR-06 文档与扩展性 | `docs/`、`contract/`、`plugins/` | 人工评审 + 新增插件演练 |
| NFR-11 依赖与样式 | `package.json`、`design-tokens.css`、`plugins/tailwind.src.css` | 依赖清单评审、`npm run build` |

---

## 9. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 插件直接 `fetch` 绕过内核权限 | 权限声明形同虚设 | 文档明确权限不是安全边界；所有安全校验放在服务端路由（NFR-03/04） |
| 无数据库，JSON 文件损坏 | 运行状态丢失 | 临时文件 + rename 原子写；写队列串行；启动校验 `version` 不匹配即拒绝继续 |
| 壳层与插件等样式产物不一致 | 视觉割裂 | 共用 `design-tokens.css`；改样式后统一 `npm run build` |
| 插件样式互相污染 | 页面错乱 | 插件独有规则用 `body.plugin-<id>` 作用域 |
| 修改技术栈与既有约束冲突 | 文档与实现漂移 | 走 ADR（如 ADR-0003）；架构文档为唯一事实来源 |
| AI 生成代码带入常见缺陷 | 质量与答辩风险 | 对照课程第六章常见缺陷清单逐条检查；核心逻辑人工可解释；测试可证伪 |

---

## 10. 附录：需求与课程评估项对照

| 考查内容评估项 | 本文对应章节 |
|---|---|
| 1. 需求规格说明（需求、背景、用户上下文、预期目标） | §1–§4、§5 |
| 2. 系统架构设计（技术路线、系统架构、数据交换、认证方式、部署结构） | 见 `docs/ARCHITECTURE.md` §3、§4、§7、§8、§9；本文 §7 约束 |
| 3. API 设计及实现 | §5.1、§5.2；接口细节见 `docs/api-contract.md` |
| 4. 前端细设计（页面、路由、脚本、样式组织） | 见 `docs/ARCHITECTURE.md` §4.3、§4.5；样式体系见 ADR-0003 |
| 5. 项目实现（Angular、MVVM、组件化、Ajax、SPA） | §2.2 G5、§5.3、§8.2 |
