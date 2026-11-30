# webjishu · 可扩展开发者工作台

一个 **宿主（Shell）+ 一套契约（Contract）+ N 个独立插件（Plugins）** 组成的开发者工作台。

内核只负责注册、装载、隔离与通信，**功能全部由插件提供**；新增功能不需要修改内核代码。

## 快速开始

```bash
npm install
npm start
```

打开 http://127.0.0.1:3000/

## 当前完成度

| 层 | 内容 |
|---|---|
| 契约 `contract/` | 清单 JSON Schema、七步校验器、协议版本判定、消息协议文档 |
| 内核 `shell/` | 清单拉取、iframe 装载、postMessage 桥、3 秒就绪超时、心跳、故障隔离 |
| 服务端 `server/` | 8 个 REST 接口、统一错误模型、原子写 + 串行队列、启动时插件自动发现 |
| 插件 `plugins/base64/` | UTF-8 编解码、URL Safe 变体、可折叠的自定义字符表 |
| 测试 `tests/` | 27 条用例：契约坏样例、编解码往返、自定义字符表 |

## 目录结构

```
├─ contract/     契约：schema、消息常量、校验器、版本判定、protocol.md
├─ shell/        内核：index.html + app.js + core/{registry,loader,bridge,guard}
├─ server/       Fastify 装配、路由、存储、启动发现
├─ plugins/      插件目录，一个插件一个子目录
├─ tests/        node:test 用例
├─ docs/         架构总纲、接口契约、ADR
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

重启服务后它会被自动发现并出现在侧栏（初始为未启用，点击即启用装载）。

插件与内核之间只通过 `postMessage` 通信，握手三步：

```js
// 插件侧
parent.postMessage({ v: 1, type: 'plugin:ready', payload: { protocolVersion: 1 } }, location.origin);
// 内容高度变化时
parent.postMessage({ v: 1, type: 'plugin:resize', payload: { height } }, location.origin);
```

## 技术选型

- **Node.js 22 + Fastify 5**，语言为原生 ES Modules（无 TypeScript 编译产物，类型靠 JSDoc + `tsc --checkJs`）
- **前端零框架、零构建**：不用 React/Vue/Vite/Webpack，插件是同源 `<iframe>` 里的独立页面
- **无数据库**：`data/*.json`，临时文件 + rename 原子替换，单进程串行写队列
- **生产依赖仅 2 个**：`fastify`、`@fastify/static`

## 测试

```bash
npm test
```

契约测试覆盖 6 个故意不合规的清单样例。验证方式是可证伪的：把 `contract/validate.js` 里 `entry` 的 `/plugins/` 前缀校验删掉，用例 3b 会立刻转红。

## 文档

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — 架构总纲（唯一事实来源）
- [`docs/api-contract.md`](docs/api-contract.md) — 8 个接口的契约
- [`contract/protocol.md`](contract/protocol.md) — 消息协议
- [`docs/adr/`](docs/adr/) — 架构决策记录

## AI 使用说明

按课程原则 **AI Allowed · Human Owned · Evidence Verified**：

- **契约先行**：manifest 字段、消息类型、错误码先在文档中定义，代码按此落地，不由实现反推；
- **代码与文档初稿由 AI 辅助生成**，每一处核心逻辑都可在答辩中逐行解释；
- **测试可证伪**：用例不仅跑通，还验证过"改坏实现会转红"；
- 不把密码、Token、真实用户数据交给公共 AI。

> 本节需由本人按实际参与情况核对后定稿。
