# NestJS 概念对照

第六章两份 PPT 里，NestJS 那份讲的是另一套组织代码的方式。本项目用的是 Fastify，
没有引入 NestJS——Fastify 章 P12 已经给四个框架定了位：

| 框架 | 特点 | 课程定位 |
|---|---|---|
| Express | 最小、传统、生态大 | 基础参照 |
| Fastify | Schema、Lifecycle、Plugin | **实践 HTTP 运行时** |
| NestJS | 企业结构、DI、抽象较多 | 完整架构运行时，架构比较与趋势扩展 |
| Hono | Web Standards、多运行时 | 趋势案例 |

所以这份不是"为什么不用 NestJS"，而是**把 NestJS 的概念和本项目的实现对一遍**。
两边解决的是同一批问题，只是抽象层次不同。

## 概念对照

| NestJS | 本项目 | 位置 | 差别 |
|---|---|---|---|
| Module（`@Module()`） | Fastify Plugin | `server/routes/*.js`、`server/app.js` | NestJS 用装饰器元数据声明 imports / providers / exports；Fastify 靠 `register()` 的作用域封装，子插件能访问父级能力，父级访问不到子级内部装饰 |
| Controller（`@Controller()`） | Route + Handler | `server/routes/plugins.js` | NestJS 把路由前缀写在装饰器里；Fastify 用 `register(routes, { prefix: '/api' })`，语义等价 |
| Provider / 依赖注入 | 直接 import | `server/services/plugins.js` | 本项目没有 DI 容器。服务是普通模块，靠 import 拿到。代价是没法在测试里替换实现，收益是没有运行时反射、不需要装饰器支持 |
| Middleware | Hook | `app.js` 的 `setErrorHandler` / `setNotFoundHandler` | NestJS 中间件在路由处理前调用、能拿到 `next()`；Fastify 的 Hook 阶段更细（onRequest / preParsing / preValidation / preHandler / onSend / onResponse） |
| Pipe（转换 + 验证） | JSON Schema | `contract/manifest.schema.json`、`server/routes/*.js` | 两者都在 Handler 之前拦参数。NestJS 的 Pipe 是类，可以写异步逻辑；Fastify 的 Schema 是声明式的，**不能查库**——这反而是好事，第六章 P32 说在 Validator 里查库会扩大 DoS 面 |
| Guard（授权） | `shell/app/core/bridge.ts` 的 `hasPermission` + 服务端路由独立校验 | 内核侧 + 服务端 | 职责相近：决定这次请求能不能往下走。本项目没有登录体系，内核侧只做代理请求的权限协商与输入夹紧，不是安全边界（§6.5）；真正的校验在每个服务端路由 |
| Interceptor（AOP） | `onSend` / `onResponse` Hook | 未使用 | NestJS 用拦截器统一改写返回值、转换异常、做缓存。本项目的统一改写靠 Response Schema，异常映射靠全局 Error Handler，功能上覆盖了同一批需求 |
| Exception Filter | `setErrorHandler` | `server/app.js` | NestJS 用 `@Catch()` 按异常类型分流；本项目用 `instanceof AppError` 判定业务错误，其余按 `ERROR_CODES` 查表兜底 |
| 装饰器元数据 | JSDoc + `// @ts-check` | 全项目 | NestJS 依赖 TypeScript 装饰器；本项目是原生 ES Modules，用 JSDoc 拿类型检查能力，不引入编译产物 |
| `nest new` 的目录模板 | 手写目录 | `server/` | NestJS 一上来就给 `modules/ controllers/ services/ dto/`；本项目是按实际规模长出来的——一开始只有 `routes/`，业务规则变复杂之后才抽出 `services/` |

## 三处值得注意的差异

**一、抽象层次的代价不一样。**

NestJS 的 Module / Provider / DI 让"换个实现"变成改一行注入配置，代价是运行时反射、
装饰器、编译步骤。本项目没有这些，代价是 `services/plugins.js` 直接 import 了
`store/write.js`——想换存储实现得改代码而不是改配置。

对当前规模（单人、6 个插件、JSON 文件存储）这个交换是划算的；项目再大一个量级就不一定了。

**二、"能运行"和"可维护"的边界不同。**

第六章 P40 警告的"巨大 Handler"在本项目里出现过：`routes/plugins.js` 曾经有 290 行，
状态机、唯一性检查、协议判定、事件记录全在 Handler 里，测试只能靠 inject 打接口。
抽出 Service 之后 Handler 剩约 130 行，业务规则可以直接测（`tests/service.test.js`）。
NestJS 从模板上就避免了这个问题，因为它一开始就把 Controller 和 Service 分开了。

**三、Schema 是谁的。**

NestJS 生态里常见做法是 DTO 类 + class-validator，验证规则写在类上；
Fastify 的做法是 JSON Schema 声明在 Route 上。前者对 TypeScript 友好，后者是"一份可执行契约"，
能被内核侧（`contract/validate.js`）和服务端（ajv）共用同一份语义——本项目两处校验必须一致，
所以选了后者。

## 结论

本项目对应的是 Fastify 章的实践路线，NestJS 的概念在项目里都有对应物，
只是用更薄的机制实现：Plugin 代替 Module，Schema 代替 Pipe，全局 Error Handler 代替 Exception Filter。
没有引入的是 DI 容器和装饰器——它们解决的是本项目当前规模还没遇到的问题。
