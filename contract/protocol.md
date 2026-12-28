# 消息协议 · protocol.md

| | |
|---|---|
| 版本 | v2.0 |
| 上位文档 | `docs/ARCHITECTURE.md` §6.3 / §6.4 / §6.7 |
| 状态 | 生效。与上位文档冲突时以上位文档为准 |

本文定义内核（`shell/`，Angular 应用）与插件（`plugins/*`，无构建的独立页面）之间的全部通信规则。
插件不得通过其他任何途径与内核交互。

> v2.0 变化：协议桥从 6 个插件里各自一份，收敛到 `contract/runtime.js`（ADR 0002）；
> 修正了失败响应的载荷形状——原先把错误塞在 `body` 里，与本文 §4.2 不符。

---

## 1. 信封

所有消息都是一个 JSON 对象，四个固定键：

```json
{ "v": 1, "type": "plugin:ready", "requestId": "p-1", "payload": {} }
```

| 键 | 必填 | 类型 | 约束 |
|---|---|---|---|
| `v` | 是 | integer | 协议主版本，当前恒为 `1` |
| `type` | 是 | string | 见 §2 的两张表，不在表内的一律忽略 |
| `requestId` | 否 | string | 仅请求-响应对使用；`^[A-Za-z0-9_-]{1,32}$` |
| `payload` | 是 | object | 纯 JSON，不得含函数、DOM、`undefined` |

**硬性规则**

- 收发双方都必须先校验 `event.origin === location.origin` 且 `event.source === 对端 window`，再读 `data`；
- `v` 不等于本地支持的版本：直接忽略，不回复、不报错；
- 单条消息序列化后 **≤ 256 KB**（`LIMITS.MAX_MESSAGE_BYTES`），超限者丢弃并记 `warn`；
- 消息体必须是纯 JSON。

**关于 256 KB**：这条规则最初只在文档里写着，代码里没人查。一个插件上报 2MB 的 resize
就能把内核主线程卡住。`shell/app/core/bridge.ts` 现在在读取 `data` 之后、`switch` 之前做了字节数检查。

---

## 2. 消息类型

### 2.1 内核 → 插件

| type | payload | 触发时机 | 插件应做什么 |
|---|---|---|---|
| `shell:init` | `{ protocolVersion, pluginId, apiBase, permissions, storagePrefix? }` | 收到 `plugin:ready` 之后 | 缓存上下文，开始工作 |
| `shell:ping` | `{}` | 每 15s | 立即回 `plugin:pong` |
| `shell:teardown` | `{}` | 卸载前 | 清定时器、断开 observer、中止未完成请求 |
| `shell:response` | `{ status, body }` 或 `{ status, error }` | 每次 `plugin:request` 之后 | 按 `requestId` 匹配挂起项 |

`shell:init.payload` 细节：

- `apiBase` 恒为 `"/api"`，插件不得硬编码其他前缀；
- `permissions` 为**内核已授予**的权限数组，当前实现等于清单声明值；
- `storagePrefix` 仅在授予 `storage:local` 时下发，形如 `"plugin:regex:"`，
  插件所有 `localStorage` 键必须加该前缀。

### 2.2 插件 → 内核

| type | payload | 触发时机 |
|---|---|---|
| `plugin:ready` | `{ protocolVersion }` | 上线后立即发出，**上限 3s**，超时 iframe 被销毁 |
| `plugin:pong` | `{}` | 收到 `shell:ping` 后立即回 |
| `plugin:resize` | `{ height }` | 内容高度变化，需节流 |
| `plugin:notify` | `{ level, message }` | 请求内核提示，`level ∈ info/warn/error` |
| `plugin:request` | `{ method, path, body? }` | 需要访问 `/api/*` |
| `plugin:error` | `{ code, message }` | 自报异常，内核记事件但不崩溃 |

---

## 3. 时序

### 3.1 装载

```
内核                                   插件（iframe）
 │  GET /api/plugins/:id/manifest
 │  validate.js 校验 + version.js 判定
 │  new iframe src = manifest.entry（先挂桥，再设 src）
 │─────────────────────────────────────▶│ 模块执行
 │◀─────────────────────────────────────│ plugin:ready { protocolVersion }
 │  （3000ms 内未收到 → 销毁 iframe）
 │─────────────────────────────────────▶│ shell:init { apiBase, permissions… }
 │◀─────────────────────────────────────│ plugin:resize { height }
```

`plugin:ready` 必须在 `shell:init` **之前**发出：内核要先确认插件活着，才值得下发上下文。
反过来做的话，一个已经崩了的插件会收到上下文然后再也没消息。

### 3.2 运行期

- 内核每 15s 发 `shell:ping`，插件立即回 `plugin:pong`；
- 连续 **3 次**未收到 `plugin:pong` → 记 `plugin.runtime_error` 并把该插件标为不健康
  （**不销毁**，避免误杀长任务）；
- 插件可随时发 `plugin:resize` / `plugin:notify` / `plugin:error`。

### 3.3 卸载

```
内核 ──shell:teardown──▶ 插件
     等待 500ms（LIMITS.TEARDOWN_WAIT_MS）
     销毁 iframe，移除 message 监听
```

500ms 是给插件收尾的窗口，不是保证。插件不得依赖该窗口完成持久化。

**调用方必须等这个窗口走完再摘 iframe。** `bridge.teardown()` 返回 Promise，
`shell/app/pages/stage.ts` 的 `unmount()` 里是 `await this.bridge.teardown()` 之后才移除 iframe。
最初写成了"发完通知立刻换 iframe"，500ms 成了摆设，插件根本收不到 `shell:teardown`。

---

## 4. 请求-响应配对

### 4.1 规则

1. **插件生成 `requestId`**，格式 `p-<自增>`，在本次会话内唯一；
2. 内核收到 `plugin:request` 后，**无论成败都必须回一条 `shell:response`**，且带回同一个 `requestId`；
3. 同一 `requestId` 的响应**只能有一条**，重复即协议违规，后到者丢弃；
4. 插件为每个挂起项设 **10s 超时**（`REQUEST_TIMEOUT_MS`），超时后自行清理并提示用户；
5. 卸载时插件必须清空挂起表，不得等待未完成的响应。

### 4.2 响应载荷

成功：

```json
{ "v": 1, "type": "shell:response", "requestId": "p-7",
  "payload": { "status": 200, "body": { "items": [] } } }
```

失败——错误放在 `payload.error`，**不借 `body` 装错误**：

```json
{ "v": 1, "type": "shell:response", "requestId": "p-8",
  "payload": { "status": 403,
               "error": { "code": "PERMISSION_DENIED", "message": "未授予 write:api" } } }
```

两种情况的区分是有意义的：`payload.error` 表示**内核这一侧就没办成**
（权限不够、路径非法、代理本身失败）；`payload.body` 配合 4xx 状态码表示
**服务端收到了请求但拒绝了它**。插件据此能决定是提示"没权限"还是提示"服务端说不行"。

### 4.3 代理侧的权限与路径约束

| 约束 | 规则 | 违反时 |
|---|---|---|
| 路径 | `path` 必须以 `/api/` 开头 | `400 VALIDATION_ERROR` |
| 读权限 | `GET` 需要 `read:api` | `403 PERMISSION_DENIED` |
| 写权限 | `POST`/`PATCH`/`DELETE` 需要 `write:api` | `403 PERMISSION_DENIED` |
| 方法 | 仅上述四种；`PUT`、`HEAD`、`OPTIONS` 不受理 | `400 VALIDATION_ERROR` |

**重要**：代理只是转发。真正的权限与数据校验在服务端每个路由内独立执行。
内核授予权限 ≠ 服务端放行。

---

## 5. 边界值

所有数值集中在 `contract/messages.js` 的 `LIMITS`，任何一处硬编码数字都视为缺陷。

| 项 | 常量 | 值 | 超限行为 |
|---|---|---|---|
| ready 超时 | `READY_TIMEOUT_MS` | 3000 ms | 销毁 iframe，记 `plugin.load_failed` |
| teardown 等待 | `TEARDOWN_WAIT_MS` | 500 ms | 到点强制销毁 |
| ping 间隔 | `PING_INTERVAL_MS` | 15000 ms | — |
| 单条消息 | `MAX_MESSAGE_BYTES` | 262144 B | 丢弃 + `warn` |
| 内容高度 | `MIN_HEIGHT` / `MAX_HEIGHT` | 40 / 4000 px | 内核截断到区间内 + `warn` |
| notify 文本 | `MAX_NOTIFY_MESSAGE` | 200 字符 | 截断 + `warn` |
| 清单描述 | `MAX_DESCRIPTION` | 80 字符 | 注册时 `400 MANIFEST_INVALID` |

`plugin:resize` 的 `height` 必须被内核当作**不可信输入**：非数字 → 丢弃；不在区间 → 截断。
插件上报 `1e9` 不得撑爆内核布局。

---

## 6. 向前兼容与错误

| 情况 | 处理 |
|---|---|
| 未知 `type` | 忽略，记 `warn`，**不抛异常** |
| `payload` 结构不符 | 忽略该消息，记 `warn` |
| 插件发 `plugin:error` | 记 `plugin.runtime_error`，内核与其他插件不受影响 |
| 插件抛未捕获异常 | iframe 内 `window.onerror` 兜底，尽量发 `plugin:error` 后再静默 |
| 同一 `requestId` 重复响应 | 丢弃后到者，记 `warn` |
| 消息超过 256 KB | 丢弃，记 `warn` |

**内核不得因为"这个插件是我们自己写的"而跳过任何校验。**

---

## 7. 安全边界（必须原样保留在答辩材料中）

同一源 iframe 在技术上无法阻止插件直接 `fetch('/api/...')`，也无法阻止插件移除自身的
`sandbox` 属性。因此：

- 插件权限是**能力协商与审计依据**，不是安全边界；
- `sandbox` 在这里只用于防误伤（阻止顶层跳转、表单提交），不防恶意；
- 真正的信任边界在服务端，每个路由独立校验，不信任来源；
- 任何"插件声明了 `read:api` 就能读全部数据"的设计都是错的。

---

## 8. 插件侧运行时

`contract/runtime.js` 的 `createHost()` 把上面这些规则实现成一份可复用的运行时：

```js
import { createHost } from '../../contract/runtime.js';

const host = createHost({
  root: document.getElementById('app'),   // 高度测量对象
  onInit: (payload) => { /* 拿到 permissions / storagePrefix */ },
  onTeardown: () => { /* 清自己的定时器 */ },
});

host.start();          // 挂监听 → 观察高度 → 发 plugin:ready
host.reportHeight();   // 内容变化后调用
await host.request('/api/events?limit=30');  // 走内核代理
```

它负责：信封封装与 origin 校验、`shell:ping` 自动应答、高度测量与节流、
`plugin:request` 的挂起表与 10s 超时、卸载时清理。**插件只写业务**。

`host.embedded` 为 false 时（插件页面被单独打开），`post` 静默丢弃、`request` 退化为直连 `fetch`。
这样每个插件都能脱离内核单独调试，不必为调试再写一套分支。

设计理由与取舍见 `docs/adr/0002-插件运行时下沉.md`。

---

## 9. 相对 ARCHITECTURE 的新增项

| 新增 | 原因 | ADR |
|---|---|---|
| `shell:response` 消息类型 | 原文档定义了 `plugin:request` 却没有任何承载响应的类型，请求-响应无法闭环 | 0001 |
| `plugin:pong` 消息类型 | 原文档有 `shell:ping` 但无对应回应，内核无法据此判断存活 | 0001 |
| `requestId` 的生成方与唯一性范围 | 原文档只说"响应必须唯一"，未说谁生成、作用域多大 | 0001 |
| §5 全部数值边界 | 原文档要求"做类型与长度限制"，但未给任何具体值 | 0001 |
| `storagePrefix` 下发字段 | §6.5 提到"下发命名空间前缀"，未定义字段名 | 0001 |
| 不健康运行态 | ping 失败需要一个"不销毁但不健康"的中间态 | 0001 |
| `contract/runtime.js` | 6 个插件各自复制协议桥，已经出现漂移 | 0002 |
