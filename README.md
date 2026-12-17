# 协同办公系统

**面向多个团队的开源协同办公平台：账号、团队、权限和应用市场由平台提供，项目、资料、公告、财务、任务、用印、反馈等业务应用从市场按团队安装、各自隔离。**

[![CI](https://github.com/guoluyang-team/xietong-oa/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/guoluyang-team/xietong-oa/actions/workflows/ci.yml?query=branch%3Amain)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 24](https://img.shields.io/badge/node-24-339933?logo=node.js&logoColor=white)](Dockerfile)

React 19 · TypeScript · Express 5 · MySQL 9.7 · Vite。界面只维护 **1920 × 1080 电脑端**。

> 项目处于开发阶段，尚未部署到生产环境。当前验收范围与边界见 [当前验收记录](docs/current-verification.md)。

## 目录

- [功能](#功能)
- [快速开始](#快速开始)
- [常用命令](#常用命令)
- [架构与文档](#架构与文档)
- [参与贡献](#参与贡献)
- [安全](#安全)
- [许可证](#许可证)

## 功能

### 平台

- **账号与团队**：账号独立于团队，一个账号可加入多个团队；团队数据、应用安装版本和岗位各自隔离。团队可改名、不可删除，所有权转交须接任者确认。
- **应用市场**：公开市场与团队私有空间使用同一套签名、自动检查、审核、安装和更新流程，“官方”只是发布者标识。新团队默认不安装任何业务应用；每个安装有独立的数据库、文件、沙箱和版本。
- **团队管理**：所有者与管理员管理成员、邀请和应用授权；每位成员每个应用只有一个岗位，团队角色不自动拥有业务数据权限。
- **办公首页**：八列应用工作台，支持搜索、个人分组、拖动排序和折叠，布局按账号与团队分别保存；首页不读取任何业务数据。
- **独立运维工作台**：运维账号与普通账号互斥，不能加入团队或开展业务；提供运行监控、账号管理、团队只读概览和已审核的产品客服入口。
- **应用开发工具包（SDK）**：第三方在自己的目录创建、构建、签名应用，上传团队私有空间即可检查和安装，不需要平台源码。

### 七个项目方业务应用

| 应用 | 内容 | 岗位 |
| --- | --- | --- |
| 项目管理 | 项目、任务、资料与团队协作 | 项目管理员、项目管理者、项目成员 |
| 资料中心 | 公共资料目录、文件版本与查阅/维护授权 | 资料管理员、资料使用者 |
| 通知公告 | 团队公告、通知发布与阅读记录 | 公告管理员、公告发布人、公告读者 |
| 智慧财务 | 垫付报销（六状态审核）、对公支付（付款、补发票、冲账）与支出台账 | 审核与管理人员、财务人员、申请人 |
| 任务中心 | 日常任务、工作分配与验收 | 任务管理员、任务成员 |
| 印鉴申请 | 采购合同、销售合同与其他材料的用印申请，五个状态 | 审核人、行政人员、申请人 |
| 意见反馈 | 改进建议、异常反馈、附件与沟通记录，四个状态 | 反馈运维、使用者 |

各应用自己保存数据、文件和流程，不跨应用读写、同步、自动生成任务或归档。“项目名称”是各单据独立填写的选填文本。

## 快速开始

需要 Node.js 24、npm 和 MySQL。Apple Silicon Mac 可以用仓库脚本准备本地 MySQL；其他系统请配置外部开发 MySQL（见 [贡献指南](CONTRIBUTING.md#本地开发环境)）。

```sh
git clone https://github.com/guoluyang-team/xietong-oa.git
cd xietong-oa
npm ci
# Apple Silicon Mac 首次准备 MySQL：
sh scripts/setup-mysql.sh
npm run build
npm run dev
```

打开 http://localhost:5173 。

- 本地只监听回环地址：网关 5173、平台 3002、应用隔离入口 3010、MySQL 3307。业务应用由执行器按安装启动独立沙箱，没有固定公开端口。
- 第一次运行 `npm run dev` 会从 `.env.example` 复制出 `.env`，并生成平台数据库账号、`OA_MONITOR_KEY` 和 `OA_APP_WORKER_KEY`。`.env` 保存私有开发配置，**不要提交**。
- `SEED_DEMO=true` 时，演示脚本通过正常的市场流程发布、审核、安装七个项目方应用，再写入虚构示例数据。普通新建团队仍然没有业务应用。
- 平台和团队前端使用构建产物；修改业务应用源码后，需要构建并发布新版本，再由目标团队更新，已安装的版本不会被源码修改覆盖。

### 示例账号

以下账号和数据都是虚构的，只用于本地开发：

| 账号 | 默认开发密码 | 身份 |
| --- | --- | --- |
| `admin@projectflow.local` | `ProjectFlow2026!` | 普通账号，演示团队所有者 |
| `member1@projectflow.local` 至 `member5@projectflow.local` | `ProjectFlow2026!` | 不同岗位的普通成员 |
| `ops@projectflow.local` | `ProjectFlowOps2026!` | 独立系统运维，不可加入团队 |

实际密码由 `.env` 的 `DEMO_PASSWORD`、`DEMO_OPS_PASSWORD` 决定。生产环境不能使用开发初始化或默认密码。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 启动本地开发环境（平台、网关、应用执行器；使用 `setup-mysql.sh` 准备的 MySQL 时会自动启动它） |
| `npm run build` | 类型检查，构建核心、全部应用前端和 SDK |
| `npm run build:app -- finance` | 只构建一个应用 |
| `npm test` | 运行 `tests/` 下全部测试（需要 MySQL，见 [贡献指南](CONTRIBUTING.md#运行测试)） |
| `npm run verify:artifacts` | 检查独立构建不修改其他产物、网关路由边界 |
| `npm run verify:releases` | 在工程目录外验证核心包、七个签名应用与外部 SDK 安装 |
| `npm run verify:browser-fixture` | 启动独立的真实浏览器验收站点，结束时清理 |
| `npm run release:core -- platform` | 打包一个核心服务（platform、gateway、team、app-worker） |

样例重建必须指定团队与应用，例如 `OA_SEED_TEAM_ID=<团队UUID> npm run db:reset-demo -- projectflow.finance`。只清空并重建这一个安装，不影响其他团队或应用。

## 架构与文档

```text
浏览器 ──▶ 网关 :5173 ──▶ 平台 :3002（账号、团队、授权、应用市场、运维）
                 │
                 └──▶ 应用隔离入口 :3010 ──▶ 应用执行器 ──▶ 每个安装一个沙箱
                                                        （独立数据库、文件、版本）
```

- [系统架构](docs/architecture.md)
- [应用市场与安装架构](docs/application-marketplace-design.md)
- [应用开发标准](docs/app-development-standard.md)
- [团队与账号规则](docs/team-tenancy-design.md)
- [运维工作台](docs/operations-design.md)
- [UI 规范](docs/ui-design-system.md)
- [部署与备份](docs/deployment.md)
- [当前验收记录](docs/current-verification.md)

发布包和核心包输出到 `dist/`，测试日志和临时数据库配置位于 `.runtime/`，二者都不提交。

## 参与贡献

欢迎提 Issue 和 PR。开始之前请阅读 [贡献指南](CONTRIBUTING.md)（本地环境、测试、分支与提交规范、PR 检查清单）和 [行为准则](CODE_OF_CONDUCT.md)。每个 PR 都会自动运行类型检查、构建和测试。使用问题和想法请到 [Discussions](https://github.com/guoluyang-team/xietong-oa/discussions) 交流。

## 安全

发现安全漏洞请**不要公开提 Issue**，按 [安全策略](SECURITY.md) 通过 GitHub 私密漏洞报告联系维护者。

## 许可证

[MIT](LICENSE)
