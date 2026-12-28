# webjishu · 可扩展开发者工作台

一个 **宿主（Shell）+ 一套契约（Contract）+ N 个独立插件（Plugins）** 组成的开发者工作台。

内核只负责注册、装载、隔离与通信，**功能全部由插件提供**；新增功能不需要修改内核代码。

## 快速开始

```bash
npm install
npm run build     # Angular 壳层 + 插件共享 Tailwind CSS，需要先构建
npm start
```

打开 http://127.0.0.1:3000/ 。需要 Node.js 24 LTS。

改壳层或 `plugins/tailwind.src.css` 后要重新 `npm run build`（或 `npm run build:css`）；
改插件页面的 HTML/JS 或服务端代码只需要重启服务。

## 现在有什么

| 层               | 内容                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 契约 `contract/` | 清单 JSON Schema、校验器、协议版本判定、消息常量、插件侧运行时                                                                  |
| 内核 `shell/`    | Angular 22 应用：Router 管理视图、Signal 表达状态、HttpClient 走契约；iframe 装载、postMessage 桥、3 秒就绪超时、心跳、故障隔离 |
| 服务端 `server/` | 8 个 REST 接口、请求与响应双向 Schema、统一错误模型、原子写 + 串行队列、启动时插件自动发现                                      |
| 插件 `plugins/`  | `base64` 编解码 · `json-fmt` JSON 格式化 · `timestamp` 时间戳 · `text-clean` 格式清洗 · `regex` 正则测试 · `event-log` 事件台   |
| 测试 `tests/`    | 66 条：契约坏样例、编解码往返、业务规则、存储层并发、8 个接口的成功与错误路径                                                   |

## 目录

```
├─ contract/     契约：schema、消息常量、校验器、版本判定、运行时、protocol.md
├─ shell/        内核：Angular 应用（app/ 源码 + dist/ 构建产物）
├─ server/       app.js（装配）+ server.js（监听）+ routes/ + services/ + store/ + schemas.js
├─ plugins/      插件目录，一个插件一个子目录
├─ tests/        node:test 用例
├─ docs/         架构说明、接口契约、ADR
└─ data/         运行时状态（不提交）
```

## 写一个新插件

**只需要新建一个目录，不碰内核、不碰契约。**

```
plugins/my-tool/
├─ manifest.json    声明
├─ index.html       页面
└─ plugin.js        逻辑
```

`manifest.json` 最小示例：

```json
{
  "id": "my-tool",
  "name": "我的工具",
  "version": "1.0.0",
  "protocolVersion": 1,
  "entry": "/plugins/my-tool/",
  "permissions": []
}
```

`plugin.js` 里用 `contract/runtime.js` 接入协议，不用自己写 `postMessage`：

```js
import { createHost } from '../../contract/runtime.js';

const host = createHost({
  root: document.getElementById('app'),
  onInit: (payload) => { /* payload.permissions / payload.storagePrefix */ },
  onTeardown: () => { /* 清自己的定时器 */ },
});

host.start();                        // 发 plugin:ready，开始工作
host.reportHeight();                 // 内容高度变了就调
await host.request('/api/events');   // 经内核代理访问接口
```

重启服务后它会被自动发现并出现在侧栏（初始为未启用，点击即启用装载）。

## 技术选型

- **Node.js 24 LTS + Fastify 5**，原生 ES Modules，无 TypeScript 编译产物
  （类型靠 JSDoc + `tsc --checkJs`）
- **壳层 Angular 22**：Standalone + Signal + Router + HttpClient + Signal Forms，有构建步骤
- **样式 Tailwind CSS 4**：壳层模板直接写工具类（`@tailwindcss/postcss` 构建）；
  插件用 `@apply` 语义类，Tailwind CLI 编译出共享的 `plugins/tailwind.css`（`npm run build:css`）；
  设计令牌集中在 `design-tokens.css`
- **插件零框架、零构建**：同源 `<iframe>` 里的独立页面，不跑自己的构建，也不依赖宿主的工具链；
  样式只引用一份预编译的 Tailwind 产物
- **无数据库**：`data/*.json`，临时文件 + rename 原子替换，单进程串行写队列
- **生产依赖 2 个**：`fastify`、`@fastify/static`

## 测试

```bash
npm test
```

三层：

| 文件                     | 测什么                                                                     |
| ------------------------ | -------------------------------------------------------------------------- |
| `tests/contract.test.js` | 清单校验的 6 个坏样例、协议版本判定、base64 编解码往返                     |
| `tests/service.test.js`  | 业务规则：状态机、唯一性、协议判定、完整生命周期（不经 HTTP）              |
| `tests/store.test.js`    | 串行队列、原子替换、队列溢出、并发读改写不丢更新                           |
| `tests/api.test.js`      | 8 个接口的状态码、响应体、响应头、输出契约（`fastify.inject()`，不占端口） |

验证方式是可证伪的。两个例子：

- 把 `contract/validate.js` 里 `entry` 的 `/plugins/` 前缀校验删掉，用例 3b 立刻转红；
- 把详情接口的 response schema 摘掉，"内部字段不得出现在响应里"那条立刻转红。

## 文档

- [`docs/requirements.md`](docs/requirements.md) — 需求规格说明（背景、用户场景、功能与非功能需求）
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — 架构说明（唯一事实来源）
- [`docs/api-contract.md`](docs/api-contract.md) — 8 个接口的契约
- [`contract/protocol.md`](contract/protocol.md) — 消息协议
- [`docs/framework-comparison.md`](docs/framework-comparison.md) — NestJS 概念与本项目实现对照
- [`docs/adr/`](docs/adr/) — 架构决策记录（0001 协议缺口修补、0002 运行时下沉、0003 引入 Tailwind CSS）

## 已知缺口

写在前面比被问到再解释要好：

- **壳层与样式需要构建。** 壳层是 Angular 应用，改代码后要 `npm run build`；
  插件共享样式由 Tailwind CLI 从 `plugins/tailwind.src.css` 编译出 `plugins/tailwind.css`（`npm run build:css`）。
  后端与插件页面的 HTML/JS 不用构建。这是为了对齐课程技术路线（D-01）付出的代价，详见 `docs/ARCHITECTURE.md` §13。
- **没有数据库。** 存储是 JSON 文件 + 串行写队列，够当前规模用，但没有事务、没有索引。
- **没有自动备份。** `data/` 误删只能手工恢复。
- **插件权限不是安全边界。** 同源 iframe 拦不住插件直接 `fetch`。真正的边界在服务端。
  详见 `docs/ARCHITECTURE.md` §6.5。

## AI 使用说明

按课程原则 **AI Allowed · Human Owned · Evidence Verified**：

- **契约先行**：manifest 字段、消息类型、错误码先在文档中定义，代码按此落地，不由实现反推；
- **代码与文档初稿由 AI 辅助生成**，每一处核心逻辑都可在答辩中逐行解释；
- **测试可证伪**：用例不仅跑通，还验证过"改坏实现会转红"；
- 不把密码、Token、真实用户数据交给公共 AI。

`docs/ARCHITECTURE.md` §11.4 有一张对照表，逐条列出第六章 P60"AI 生成后端代码的常见缺陷"
在本项目里的命中情况——包括两条曾经命中、后来补上的。
