# 协同办公系统

面向多个团队的应用平台。账号独立于团队；团队数据、应用安装版本和岗位各自隔离。平台提供账号、团队、权限、应用市场和独立运维工作台；业务应用全部从市场安装。公开市场与团队私有空间使用相同发布标准，“官方”仅为发布者标识。只维护 **1920 × 1080 电脑端**。

## 本地开发

```sh
npm ci
# Apple Silicon Mac 首次准备 MySQL：
sh scripts/setup-mysql.sh
npm run build
npm run dev
```

地址：`http://localhost:5173`。核心包括平台 3002、网关 5173、应用隔离入口 3010；本地 MySQL 3307。执行器按安装启动独立沙箱，业务应用没有固定公开端口。平台和团队前端使用构建产物；修改业务源码后构建并发布新版本，再由目标团队更新，已安装版本不会被源码编辑覆盖。

`.env` 保存私有开发配置，不提交。`SEED_DEMO=true` 时，演示脚本通过正常市场流程发布、审核、安装七个项目方应用，再写入虚构实例数据。普通新建团队仍然没有业务应用。

| 账号 | 默认开发密码 | 身份 |
| --- | --- | --- |
| `admin@projectflow.local` | `ProjectFlow2026!` | 普通账号，演示团队所有者 |
| `member1@projectflow.local` 至 `member5@projectflow.local` | `ProjectFlow2026!` | 不同岗位的普通成员 |
| `ops@projectflow.local` | `ProjectFlowOps2026!` | 独立系统运维，不可加入团队 |

实际密码由 `.env` 的 `DEMO_PASSWORD`、`DEMO_OPS_PASSWORD` 决定。生产不能使用开发初始化或默认密码。

## 使用方式

首页 → 应用市场，或从应用切换菜单直接进入。默认浏览公开市场，所有者与管理员还可查看已安装和团队私有空间，执行安装、更新、检查数据、独立清空和卸载。普通成员仅可浏览公开市场。成员岗位统一在团队管理 → 应用授权中设置，市场链接到同一授权页面。每位成员每个应用只有一个岗位，团队角色不自动拥有业务数据权限。

首页为八列紧凑应用工作台，支持名称与说明搜索、一级个人分组及折叠。通过“调整布局”新建、重命名或删除分组，拖动应用跨组移动、拖动标题调整分组顺序；也可使用整理窗口与上下移按钮。保存、取消及恢复默认集中在工具栏，布局按账号与团队分别保存；应用切换菜单使用同一分组顺序。删除分组仅将入口移回未分组，不卸载应用。新授权应用进入未分组，撤销权限或卸载后移除；两个页面同时保存会提示冲突。

团队可改名，不可删除；所有权转交须接任者确认。团队管理员不能管理全平台账号。运维只使用获授运维应用，不能开展团队业务；已审核的客服扩展只开放对应安装的反馈与附件。

任何记录、配置、回收站、历史或文件都会阻止卸载。清空须独立确认，之后应用暂停；卸载才撤销旧授权并回收资源。重装不恢复旧数据。团队自行选择版本；一个团队的更新不会影响另一个团队。

七个项目方应用为项目管理、资料中心、通知公告、智慧财务、任务中心、印鉴申请、意见反馈。它们各自保存数据、文件和流程，不跨应用读写、同步、自动生成任务或归档。“项目名称”为各单据独立的选填文本。财务及印鉴各岗位均可提交本人申请，并按岗位处理本人单据。

## 开发与验证

```sh
npm test                       # 独立数据库、真实沙箱和接口回归
npm run build                  # 核心、应用前端和 SDK
npm run verify:artifacts        # 独立构建不修改其他产物、网关路由边界
npm run verify:releases         # 工程外核心运行、七个签名应用与外部 SDK 安装
npm run verify:browser-fixture  # 独立真实浏览器验收站点；结束时清理
npm run build:app -- finance    # 独立构建一个应用
npm run release:core -- platform
```

第三方开发者下载 SDK，在自己的目录创建、构建并签名应用，上传团队私有空间即可检查和安装，无需平台源码。详见 [开发标准](docs/app-development-standard.md)。发布包和核心包位于 `dist/`，测试日志和临时数据库配置位于 `.runtime/`，可读验收证据位于 `outputs/application-marketplace/`。

样例重建必须明确团队与应用：`OA_SEED_TEAM_ID=<团队UUID> npm run db:reset-demo -- projectflow.finance`。只清空和重建这个安装，不恢复已撤销的账号或岗位，不改变其他团队或应用。正常新应用初始化不生成样例。

- [市场与安装架构](docs/application-marketplace-design.md)
- [系统架构](docs/architecture.md)
- [团队规则](docs/team-tenancy-design.md)
- [UI 规范](docs/ui-design-system.md)
- [部署与备份](docs/deployment.md)
- [运维工作台](docs/operations-design.md)
- [当前验收记录](docs/current-verification.md)
