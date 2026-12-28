# 接口契约 · api-contract.md

| | |
|---|---|
| 版本 | v2.0 |
| 上位文档 | `docs/ARCHITECTURE.md` §7 |
| 状态 | 生效。实现与本文冲突时，先改实现 |

本文是服务端 `server/routes/` 的施工图。任何未被本文覆盖的接口不得实现。

---

## 0. 通用约定

| 项 | 规则 |
|---|---|
| 前缀 | 所有接口以 `/api/` 开头 |
| 请求/响应类型 | `application/json; charset=utf-8` |
| 时间格式 | ISO 8601 字符串，UTC |
| 成功状态码 | `200` 查询/更新 · `201` 创建（带 `Location`）· `204` 删除 |
| 失败状态码 | `400` 参数非法 · `403` 权限不足 · `404` 不存在 · `409` 状态冲突 · `500` 服务端异常 · `503` 队列溢出 |
| 禁止 | 一律返回 200 用 body 表达失败；用 GET 改变状态；URI 里堆动作词 |

### 0.1 统一错误模型

```json
{
  "code": "MANIFEST_INVALID",
  "message": "插件清单未通过校验",
  "details": [{ "field": "entry", "message": "必须以 /plugins/ 开头、以 / 结尾" }],
  "requestId": "req_8f3k2"
}
```

- `code`：机器判读，取自 `contract/messages.js` 的 `ERROR_CODES`；
- `message`：给人看，不含堆栈；
- `details`：仅字段级错误时出现；
- `requestId`：关联服务端日志，每次响应必有。

未知的接口路径同样返回 `404` + `NOT_FOUND`，不返回 HTML 错误页。

### 0.2 输出契约

每个接口都声明 Response Schema（集中在 `server/schemas.js`）。
**未在 schema 里声明的字段不会出现在响应里**——`fast-json-stringify` 只序列化声明过的属性。

这带来两个结果：

1. 给存储记录加内部属性时，不会自动泄漏到客户端；
2. 接口加字段必须先改 `schemas.js`，改动在 review 里是显式的。

`tests/api.test.js` 里有一条用例专门锁这个行为：往存储里塞 `internalNote` 和 `passwordHash`，
断言它们不出现在响应里。

### 0.3 分页

列表接口统一支持 `?page=1&pageSize=20`（`pageSize` 上限 100），响应体：

```json
{ "items": [], "page": 1, "pageSize": 20, "total": 0 }
```

---

## 1. 资源模型 · Plugin 注册项

```json
{
  "id": "base64",
  "manifest": { "...": "原文，只读" },
  "state": "validated",
  "enabled": false,
  "registeredAt": "2026-11-25T10:00:00.000Z",
  "lastLoadedAt": null,
  "failCount": 0
}
```

`state` 取值见 ARCHITECTURE §5.2。`enabled` 为派生值，恒等于 `state === "enabled"`，
**不单独存储**，也不单独赋值。

---

## 2. 接口清单

| # | 方法 | 路径 | 幂等 | 说明 |
|---|---|---|---|---|
| 1 | GET | `/api/plugins` | 是 | 插件列表 |
| 2 | GET | `/api/plugins/:id` | 是 | 插件详情 |
| 3 | POST | `/api/plugins` | 否 | 注册插件 |
| 4 | PATCH | `/api/plugins/:id` | 是 | 启用/禁用 |
| 5 | DELETE | `/api/plugins/:id` | 是 | 移除插件 |
| 6 | GET | `/api/plugins/:id/manifest` | 是 | 原始清单 |
| 7 | GET | `/api/events` | 是 | 事件流 |
| 8 | GET | `/api/health` | 是 | 健康检查 |

### 2.1 启动时自动发现

服务启动时会扫描 `plugins/*/manifest.json`：

- 未登记过的清单 → 以 `validated` 落库，**不自动启用**（启用仍是显式动作）；
- 已登记的 `id` 不覆盖（清单原文只读）；
- 清单不合法的目录记事件后跳过，不影响其他插件。事件类型按失败原因区分：
  形状错记 `manifest.invalid`，版本不兼容记 `protocol.mismatch`。

这不改变任何接口语义：`POST /api/plugins` 仍是唯一的显式注册入口，重复提交仍返回 409。
自动发现只是让手工注册不再是必需步骤。

---

## 3. 接口详情

### 3.1 GET `/api/plugins`

**Query**：`state`（可选，枚举）、`enabled`（可选，`true`/`false`）、`page`、`pageSize`

**200**

```json
{ "items": [ { "id": "base64", "state": "enabled", "enabled": true } ],
  "page": 1, "pageSize": 20, "total": 1 }
```

**400 `VALIDATION_ERROR`**：`state` 不在枚举内 / `pageSize` 越界。

---

### 3.2 GET `/api/plugins/:id`

**200**：完整注册项（含 `manifest` 原文）。
**404 `PLUGIN_NOT_FOUND`**：`id` 不存在。

---

### 3.3 POST `/api/plugins`

请求体**就是 manifest 本身**（不额外包一层）：

```json
{ "id": "base64", "name": "Base64 编解码", "version": "1.0.0",
  "protocolVersion": 1, "entry": "/plugins/base64/", "permissions": [] }
```

**校验顺序**（必须照此执行）：

1. 路由层 schema（`contract/manifest.schema.json`，由 Fastify + ajv 执行）与 `validate.js` 校验形状 → 失败 `400 MANIFEST_INVALID`
2. 协议层：`version.js` 判定 `protocolVersion` → 不支持 `409 PROTOCOL_MISMATCH`
3. 业务层：落盘的同一个队列任务里查重 → `id` 已存在 `409 PLUGIN_ID_CONFLICT`

**201** + `Location: /api/plugins/base64`，响应体为注册项，`state` 恒为 `"validated"`。

**注意**：`PROTOCOL_MISMATCH` 是 **409 不是 400**。`protocolVersion: 2` 在 schema 层是合法的
（正整数），必须走到第 3 步才被拒——这是 ADR 0001 定下的分工，不要在 schema 里提前拦。

**非幂等**：重复提交同一 `id` 返回 409，刻意不静默覆盖。

**唯一性检查与落盘是原子的**：`updateData()` 在同一个队列任务里做"查重 + 插入"。
分两步做的话，两个同 id 的注册请求能双双通过检查。

---

### 3.4 PATCH `/api/plugins/:id`

请求体只允许一个字段：

```json
{ "enabled": true }
```

**200**：更新后的注册项。
**400 `VALIDATION_ERROR`**：出现 `enabled` 以外的字段（不做宽容处理）。
**404 `PLUGIN_NOT_FOUND`**
**409 `STATE_CONFLICT`**：目标状态不可达，例如对 `error` 状态启用。
**409 `PROTOCOL_MISMATCH`**：从 `disabled` 启用时协议主版本已不匹配，此时状态转为 `error` 并落盘。

**幂等**：重复设置同一值返回相同结果，不报错，**也不重复记事件**。

---

### 3.5 DELETE `/api/plugins/:id`

**204**，无响应体。
**404 `PLUGIN_NOT_FOUND`**
**409 `STATE_CONFLICT`**：插件处于 `enabled`，必须先禁用。

**幂等**：重复删除返回 404，视为同一最终状态。

---

### 3.6 GET `/api/plugins/:id/manifest`

返回清单原文（不经任何补丁）。响应头必须带 `Cache-Control: no-store`——内核每次装载都要拿最新清单，
不允许缓存。

**200**：manifest JSON。
**404 `PLUGIN_NOT_FOUND`**

---

### 3.7 GET `/api/events`

**Query**：`pluginId`（可选）、`type`（可选，枚举见 ARCHITECTURE §10.2）、`limit`（1–200，默认 50）

**200**

```json
{ "items": [ { "id": "e-1", "type": "plugin.loaded", "pluginId": "base64",
               "level": "info", "detail": {}, "at": "2026-11-25T10:12:33.412Z" } ],
  "total": 1 }
```

按时间倒序返回，最新在前。**400 `VALIDATION_ERROR`**：`limit` 越界或 `type` 不在枚举内。

`detail` 中不得含密钥、请求体全文、文件绝对路径。

---

### 3.8 GET `/api/health`

**200**

```json
{ "status": "ok", "uptime": 1234.5, "protocolVersion": 1, "plugins": 6 }
```

无鉴权，不返回任何内部路径与环境变量。

---

## 4. 静态托管

`server/app.js` 注册三处 `@fastify/static`，**仓库根目录本身不对外**：

| URL | 实际文件 |
|---|---|
| `/` | `shell/dist/browser/index.html`（Angular 构建产物） |
| `/view/:id`、`/register` | 同上，客户端路由由 SPA 兜底返回 index.html |
| `/plugins/<id>/` | `plugins/<id>/index.html`（插件页面，无构建） |
| `/plugins/plugin-base.css` | `plugins/plugin-base.css`（插件共享基础样式） |
| `/contract/*` | `contract/`（插件需要 import `messages.js` 与 `runtime.js`） |

壳层是 Angular 应用，托管的是 `shell/dist/browser/`。构建产物缺失时这一处静态挂载会被跳过
并记一条 warn，接口与插件不受影响（`npm test` 因此不需要先构建）。

**壳层路由刻意避开 `/plugins/` 前缀**：插件页面托管在 `/plugins/<id>/`，两者只差一个尾斜杠，
撞在一起的话将来改静态托管行为就会把壳层路由吃掉。所以壳层用 `/view/:id`。

**这就是 manifest 的 `entry` 必须以 `/` 结尾的原因**：它指向目录而非文件。
写成 `/plugins/base64/index.html` 会被校验拒绝——这是刻意设计，保证入口恒为目录，
将来插件换成多页结构也不需要改清单。

`/contract/` 必须可被插件读取（ARCHITECTURE §4.2 允许插件依赖契约）；
除上述路径外不得暴露仓库其他目录，`docs/`、`tests/`、`data/` 一律不对外。

---

## 5. 两处校验的对应关系

| 位置 | 实现 | 触发时机 | 失败错误码 |
|---|---|---|---|
| 服务端注册 | `contract/manifest.schema.json`（ajv） | `POST /api/plugins` | `MANIFEST_INVALID` |
| 内核装载前 | `contract/validate.js`（手写） | 每次 `GET /api/plugins/:id/manifest` 之后 | `MANIFEST_INVALID` |

两份实现必须语义一致，`tests/contract.test.js` 同时覆盖。
**不允许只做一处**——清单文件也是外部输入，不能因为是自己写的就跳过校验。

---

## 6. 应用构建与监听

`server/app.js` 导出 `buildApp()`，只装配路由、错误处理器与静态托管，**不监听端口**。
`server/server.js` 负责扫描插件、监听端口、处理退出信号。

分开的理由：`fastify.inject()` 测试需要拿到 app 实例而不占端口。
接口测试在 `tests/api.test.js`，通过环境变量 `WB_DATA_DIR` 指向临时目录，
不会碰开发时攒的 `data/`。
