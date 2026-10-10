# OA 平台架构

## 部署边界

采用模块化服务架构：统一入口网关 + 平台身份服务 + 五个独立业务服务。每个应用有自己的前端构建、后端进程、数据库用户、数据库和版本标签。当前可部署在一台主机及一套 MySQL 实例，后续可分别部署到其他主机；同实例的容量和可用性仍属于共享基础设施。

```mermaid
flowchart TD
  UI[网页 / 手机 App] --> Gateway[同域入口网关]
  Gateway --> Platform[平台：账号与模块授权]
  Gateway --> Project[项目管理]
  Gateway --> Library[资料中心]
  Gateway --> Notices[通知公告]
  Gateway --> Finance[智慧财务]
  Gateway --> TaskCenter[任务中心]
  Project -->|身份接口| Platform
  Library -->|身份接口| Platform
  Notices -->|身份接口| Platform
  Finance -->|身份接口| Platform
  TaskCenter -->|身份接口| Platform
  Finance -->|按登录者权限查询项目引用| Project
  Platform --> DB0[(平台数据库)]
  Project --> DB1[(项目数据库)]
  Library --> DB2[(资料数据库)]
  Notices --> DB3[(公告数据库)]
  Finance --> DB4[(财务数据库)]
  TaskCenter --> DB5[(日常任务数据库)]
  Project --> OSS[私有 OSS]
  Library --> OSS
  Notices --> OSS
  Finance --> OSS
  TaskCenter --> OSS
```

前端路径 `/project/`、`/library/`、`/notices/`、`/finance/`、`/task-center/`，平台在 `/`。完整页面跳转，避免模块共享浏览器状态、组件运行时或业务 store。公共 UI 在各模块构建时打入自己的资源，升级一个已部署镜像不会加载另一个模块的新代码。

## 数据归属与人员互通

平台独占 users、sessions、module_grants 和账号授权审计。会话使用 HttpOnly Cookie，服务端只存 token 哈希。停用用户清理会话，模块权限每次请求重新检查，撤权后立即拒绝后续请求。

模块存储 `user_id` 作为人员引用，不复制账号/密码表。内部 `/internal/identity` 接口通过各模块独立服务密钥与用户会话验证，返回该模块的有效角色和最小人员目录。无模块权限或停用成员不能再被指派任务、目录权限或审核职责；历史姓名仍可展示。外部网关不代理 `/internal`。

平台管理员负责账号与模块授权；业务管理员只管理本模块。同一账号可在项目中为管理者，在资料中心为查看者，在财务中为审核人。不能移除最后一位启用的平台管理员或某业务模块管理员。

| 模块 | 角色 | 能力 |
|---|---|---|
| 项目 | admin / manager / member | 管理员维护模板；管理者查看管理全部项目；成员按项目成员范围操作，只有指定验收人可验收 |
| 资料 | admin / member | 管理员管理目录与授权；成员按目录查看/维护权限操作 |
| 公告 | admin / publisher / member | 管理员管理所有公告；发布人管理自己的公告；读者只能查看阅读范围内的已发布公告 |
| 财务 | admin / reviewer / accountant / member | 管理员管理类别与台账；指定审核人审核；记账人登记/冲销；申请人管理自己的申请 |

| 任务中心 | admin / member | 管理员管理全部日常任务；成员访问自己创建、负责或验收的任务；只有指定验收人可验收 |

同属 MySQL 实例时，六个数据库账户依然互相无权限。没有跨库 JOIN、外键或事务。跨模块读写通过版本化 API；现阶段只有报销可选关联项目，财务通过项目 API 按申请人的项目权限取 ID/编码/名称，并保存名称快照。后续项目变更不改动已有财务记录。项目服务不可用时，无项目关联的报销仍可处理。

## 文件边界

项目文件键以 `projects/` 开头、公共资料 `library/`、公告附件 `notices/`、财务凭证 `finance/`、日常任务附件 `task-center/`。文件元数据分别存所属数据库，只有所属模块生成内容响应，传入另一模块的文件 ID 无法读取。

生产应为各模块配置仅允许本前缀（或独立 Bucket）的 OSS RAM 凭据。公共代码只处理二进制存储、预览转换和流式返回，不决定业务权限。下载/预览均由模块鉴权后返回；文本及图像/PDF使用受限内容类型和 CSP，其他文件下载。撤回公告、回收资料或无权报销均不能通过旧链接读取。

## 业务事务

- 项目更新锁定项目行，保留原模板固定版本与严格任务验收规则。公共资料 API、账户管理 API 已从项目服务删除。
- 资料写入以目录行锁串行化，同名文件不会并发重建；版本写入序号唯一。移动同时按固定顺序锁定源与目标目录，验证两侧维护权限。
- 公告草稿可编辑，发布时保存不可变快照及递增版本；阅读回执主键包含公告版本，重复阅读不重复计数。当前版本变更必须撤回再发布。
- 报销提交保存审核快照，金额、明细和凭证在提交后不可编辑。审核者必须是指定且仍有效的另一人。申请人可撤回待审单后更换审核人。
- 记账与冲销锁定报销行，`UNIQUE(expense_id,kind)` 防重复操作。台账与处理历史在数据库触发器层禁止更新/删除。以负数新记录冲销原记录，原记录保持可追溯。
- 日常任务存入独立任务库，不引用项目或项目任务。修改、执行、验收与附件操作锁定任务行并检查 revision，拒绝过期页面覆盖；提交验收保存快照并冻结内容，退回或撤回后可修改。历史由数据库触发器禁止更新/删除。
- 日常任务负责人和验收人必须不同且有有效模块授权。人员失效后未结束任务标记需要移交；管理员移交待验收任务时，任务回到进行中并要求重新提交。管理员不能代替指定验收人完成验收。
- 金额入参为十进制字符串，服务端用 BigInt 按分累计，再存入 DECIMAL；不使用浮点运算生成台账。
- OSS 写成功但数据库失败时清理本次新对象。历史发布/审核引用的对象保留，不能按“当前元数据没有引用”直接批量删除旧对象。

## 接口契约

| 服务 | 路径及主要资源 |
|---|---|
| 平台 | `/api/platform/v1/auth/*`、`bootstrap`、`directory`、`admin/users` |
| 项目 | `/api/project/v1/workspace`、`templates`、`projects`、`tasks`、`files`、`references` |
| 资料 | `/api/library/v1/bootstrap`、`folders`、`files`、`files/:id/content` |
| 公告 | `/api/notices/v1/bootstrap`、`notices`、`publish`、`withdraw`、`read`、`attachments` |
| 财务 | `/api/finance/v1/bootstrap`、`categories`、`expenses`、`submit`、`review`、`post`、`reverse`、`receipts`、`ledger` |

| 任务中心 | `/api/task-center/v1/bootstrap`、`summary`、`tasks`、`tasks/:id/action`、`tasks/:id/transfer`、`checklist`、`attachments`、`comments` |

后端内部 `/health` 单独检查自己的 MySQL 连接，不依赖其他业务应用。外部未知路由返回 404；业务模块停机时网关返回该模块 503，不影响其他转发。

版本策略：各模块镜像分别带版本标签，前端资源单独构建和原子切换。`v1` 增加兼容字段无需联动发布；破坏性 API 变化新增 `v2`，仅协调消费此接口的模块。各模块自己的 schema 由所属模块初始化/升级命令执行，禁止其他模块修改。当前初始化只包含新结构，不提供旧单体数据迁移或兼容接口。

## 扩展方式

新增模块时建立独立 apps 目录、schema、数据库账号及后端服务；注册模块标识和角色到平台目录，在网关挂载新命名空间，生成前端独立产物。既有业务模块无需导入新模块。需要共享业务信息时先明确数据归属，再增加 API 契约，避免复制可变业务表。现阶段没有跨服务写事务，不引入消息队列或分布式事务框架。
