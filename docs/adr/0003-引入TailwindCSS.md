# ADR 0003 · 引入 Tailwind CSS 作为样式体系

| | |
|---|---|
| 编号 | ADR-0003 |
| 状态 | **已通过**（2026-12-28） |
| 影响范围 | `design-tokens.css`、`.postcssrc.json`、`shell/styles.css`、`shell/app/**`、`plugins/tailwind.src.css`、`plugins/*/index.html`、`package.json` |
| 触发阶段 | 对照课程大作业考查内容补齐样式要求 |

---

## 背景

大作业考查内容的基本要求写明：应用**需要采用现代的 CSS 框架（Tailwind CSS 等）**。
而 v2.0 的 §3 依赖预算写着"禁止引入 UI 组件库、CSS 框架、外部 CDN"，
样式全部是 `shell/styles.css`（316 行）与 `plugins/plugin-base.css`（121 行）
加上六个插件各自的内联 `<style>` 手写出来的。两者直接冲突。

手写 CSS 本身没有技术问题，但课程明确把"现代 CSS 框架"列为基本要求，
不采用就属于硬性不符合；同时，手写样式的重复（壳层与插件各定义一份色板、
六个插件各写一段表单/按钮样式）也确实是维护负担。

## 选项

**A. 保持手写 CSS，在报告里说明取舍。**
代价：零改动。但这是对基本要求的直接违背，评分时按"未采用现代 CSS 框架"处理的风险很高。
**否决。**

**B. 引入 Tailwind CSS，壳层用工具类，插件用 `@apply` 语义类 + 预编译产物。**
代价：多一套构建步骤（壳层走 PostCSS，插件样式走 Tailwind CLI 生成一份静态
`plugins/tailwind.css`）；devDependencies 增加 `tailwindcss`、`@tailwindcss/postcss`、
`@tailwindcss/cli` 三个包。设计令牌集中到 `design-tokens.css`，由 `@theme` 生成
`bg-bg`、`text-ink`、`text-body`、`ease-wb` 等工具类。**采纳。**

**C. 使用 Tailwind 浏览器 CDN（`@tailwindcss/browser`），插件免构建。**
代价：运行时编译，首屏抖动；且项目一直坚持"离线必须可完整运行"、
禁止外部 CDN，与部署约束冲突。**否决。**

**D. 引入 UI 组件库（如 Angular Material）替代手写样式。**
代价：组件库只覆盖壳层常见控件，插件是零框架独立页面用不上；
还会把依赖预算顶到上限，且视觉上失去现有克制的设计。**否决。**

## 决定

1. 采用 **Tailwind CSS 4** 作为唯一 CSS 框架，设计令牌抽到根目录 `design-tokens.css`
   的 `@theme` 中，壳层与插件共用，改配色、字号、断点只改这一处。
2. **壳层**：`shell/styles.css` 只保留 `@import "tailwindcss"`、令牌引用和全局基线
   （body 字体、focus-visible、reduced-motion）；五个组件模板全部改为 Tailwind 工具类，
   条件状态用完整类名字面量写在 TS 里，保证 Tailwind 能扫描到。
3. **插件**：保持语义类名（`.btn` / `.pane` / `.err` …）与零构建的独立页面形态，
   样式定义从 `plugin-base.css` 与各自 `<style>` 迁移到 `plugins/tailwind.src.css`
   的 `@layer components`，全部用 `@apply` 工具类表达；Tailwind CLI 编译出
   `plugins/tailwind.css` 供六个页面共同引用。插件特有规则用 `body.plugin-<id>` 作用域隔离
   （避免 `.flag`、`.field` 等类名在不同插件间冲突）。
4. 构建脚本：`npm run build` = `ng build && npm run build:css`；
   `plugins/tailwind.css` 作为运行必需的静态产物提交进仓库。

## 后果

**被放松的约束**

- §3 依赖预算由"禁止 CSS 框架"改为"采用 Tailwind CSS"；
  devDependencies 增加 Tailwind 工具链，生产依赖不变（仍只有 `fastify`、`@fastify/static`）。
- 插件不再完全"零构建"：改 `plugins/tailwind.src.css` 后要跑 `npm run build:css`；
  但插件页面本身（HTML/JS）仍不跑构建，仍不依赖宿主工具链，`contract/` 与运行时一行未动。

**被收紧的约束**

- 样式值只能写成 Tailwind 工具类或令牌，禁止再往组件里写手写 CSS 属性；
  确需全局规则（reduced-motion 基线）必须放在 `@layer base` 并注明理由。
- 插件独有样式必须带 `plugin-<id>` 作用域，否则六个插件共用一份产物会互相污染。

**需要注意的地方**

- 壳层 `md` 断点被令牌改为 `761px`（原 CSS 为 `min-width: 761px`），语义是"md 及以上为桌面端"，
  与 `max-md` 配合还原原来的移动端抽屉行为。
- Tailwind v4 的 preflight 会重置按钮、标题默认样式；基线由工具类与 `@layer base` 接管，
  已通过浏览器逐页核对（首页、注册页、base64、timestamp、regex、event-log 及侧栏收起态）。
- 权限 / 协议 / API 等架构不变量（I1–I3）不受影响：新增插件仍然只需新建目录，
  样式沿用共享编译产物，最多在 `tailwind.src.css` 补几条自己的 `@apply` 类。
