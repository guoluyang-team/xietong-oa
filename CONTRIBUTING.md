# 贡献指南

感谢你愿意为协同办公系统出力！这份指南说明怎样在本地把项目跑起来、怎样提 Issue 和 PR，以及合并前要满足哪些要求。

参与本项目即表示你同意遵守[行为准则](CODE_OF_CONDUCT.md)。发现安全漏洞请按[安全策略](SECURITY.md)私下报告，**不要公开提 Issue**。只是想提问或讨论，请到 [Discussions](https://github.com/guoluyang-team/xietong-oa/discussions)。

Issue、PR 和提交说明请使用中文，代码、命令和标识符保持原样即可。

## 本地开发环境

需要准备：

- Node.js 24（与 `Dockerfile` 使用的版本一致）和 npm
- Git
- MySQL：Apple Silicon Mac 可以用仓库脚本下载本地 MySQL；其他系统请准备一个**开发用**的 MySQL 服务器

```sh
git clone https://github.com/guoluyang-team/xietong-oa.git
cd xietong-oa
npm ci
# Apple Silicon Mac 首次准备本地 MySQL：
sh scripts/setup-mysql.sh
npm run dev
```

打开 http://localhost:5173 ，用 README 里的示例账号登录。

- 第一次运行 `npm run dev` 时会从 `.env.example` 复制出 `.env`，并为每个模块生成独立的数据库账号和服务密钥。`.env` 已被 Git 忽略，**不要提交它**。
- 使用外部开发 MySQL 时，在 `.env` 中设置 `MYSQL_HOST`、`MYSQL_PORT` 和 `MYSQL_ROOT_PASSWORD`。
- 开发环境会启动 MySQL（3307）、本地对象存储模拟器（4569）、API 网关（3001）以及各模块的后端和前端，端口说明见 [README](README.md)。

### 常用命令

| 命令 | 作用 |
|---|---|
| `npm run dev` | 启动完整开发环境 |
| `npm test` | 运行集成测试，使用独立的测试数据库和 Bucket |
| `npx tsc --noEmit` | TypeScript 类型检查 |
| `npm run build` | 类型检查并构建全部前端 |
| `npm run build:module -- finance` | 只构建一个模块的前端（把 `finance` 换成其他模块名） |
| `npm run format` | 用 Prettier 格式化 `apps`、`packages` 和 `scripts/oa-*.ts` |
| `npm run db:seed` | 重新写入示例数据（仅限非生产环境，可重复执行） |

`npm test` 需要本地 MySQL 和对象存储模拟器正在运行。最简单的做法是另开一个终端保持 `npm run dev` 运行；使用外部 MySQL 时，额外设置 `TEST_MYSQL_ROOT_PASSWORD`。

## 工作流程：Issue → 分支 → PR

1. **先开 Issue**：用 Issue 模板描述问题或需求，等维护者确认方向后再动手，避免白做。修错别字这类很小的改动可以直接提 PR。
2. **建分支**：从最新的 `main` 拉一个新分支。外部贡献者请先 Fork 本仓库，在自己的 Fork 里建分支。不要直接往 `main` 提交。
3. **提交代码**：提交说明遵循下面的 Conventional Commits 规范。
4. **开 PR**：按 PR 模板填写，在描述里写 `Closes #Issue编号`，合并后 GitHub 会自动关闭对应 Issue。
5. **Review**：维护者会收到自动的 Review 请求。根据意见修改时，直接在同一分支上继续提交即可。
6. **合并**：本仓库只允许 **Squash merge**，一个 PR 合并后在 `main` 上只留下一个提交。本仓库内的分支在合并后会自动删除，Fork 里的分支需要你自己删除。

### 分支命名

格式为 `<类型>/<简短英文描述>`，单词之间用连字符，也可以带上 Issue 编号：

| 前缀 | 用途 | 例子 |
|---|---|---|
| `feat/` | 新功能 | `feat/finance-ledger-filter` |
| `fix/` | 修复问题 | `fix/42-notice-read-count` |
| `docs/` | 只改文档 | `docs/deployment-oss` |
| `chore/` | 依赖、构建、CI、配置等杂项 | `chore/dependabot-config` |

### 提交说明：Conventional Commits

格式：

```text
<类型>(<可选范围>): <中文描述>
```

| 类型 | 用途 |
|---|---|
| `feat` | 新功能 |
| `fix` | 修复问题 |
| `docs` | 只改文档 |
| `refactor` | 不改变行为的代码重构 |
| `test` | 新增或修改测试 |
| `chore` | 依赖、构建、配置等杂项 |
| `ci` | 持续集成配置 |

范围（scope）通常写模块名，例如 `platform`、`project`、`library`、`notices`、`finance`、`task-center`、`gateway`。例子：

```text
feat(finance): 费用台账支持按项目筛选
fix(notices): 修复撤回后已读统计未重置
docs: 补充 OSS 部署说明
chore(deps): 升级 vite
```

有不兼容的改动时，在类型后加 `!`（如 `feat(platform)!: 调整会话接口`），并在提交正文中写明 `BREAKING CHANGE: 具体说明`。

Squash merge 时，`main` 上的提交说明默认取 **PR 标题**（PR 里只有一个提交时取这个提交的标题），所以 PR 标题和每条提交说明都要符合这个格式。

## PR 检查清单

提交 PR 前请逐项确认：

- [ ] 关联了 Issue（`Closes #编号`），或说明了为什么不需要
- [ ] `npm test` 通过
- [ ] `npx tsc --noEmit` 通过
- [ ] 已运行 `npm run format`
- [ ] 界面改动附上 1920×1080 桌面截图
- [ ] 没有提交密码、密钥、Token 或真实个人信息，示例数据都是虚构的
- [ ] 相关文档（README、`docs/`）已同步更新，或本次不需要
- [ ] 一个 PR 只做一件事；无关的改动请拆成单独的 PR

## 密钥与个人信息

本仓库是公开仓库，推送上来的内容任何人都能看到，删除提交也无法从历史中彻底抹掉。

- **不要提交任何密钥**：`.env`、`.runtime/`、`deploy/env/` 已被 Git 忽略，不要强行添加；数据库密码、OSS AccessKey、服务密钥、Token、证书都不能写进代码、测试、文档或截图。
- **不要提交真实个人信息**：姓名、手机号、身份证号、邮箱、住址、银行卡号、真实公司和真实报销凭证都不行。
- **示例数据必须是虚构的**：示例人员沿用 README 里的虚构姓名；邮箱使用 `@projectflow.local`、`@example.com` 这类不会真实送达的域名；金额、凭证、附件也要是编造的。
- **截图和日志**：截图前用示例账号登录；贴日志前删掉 Cookie、密码、密钥和个人信息。
- **如果不小心提交了密钥**：立即在对应服务里作废并更换这个密钥，再通过[私密漏洞报告](https://github.com/guoluyang-team/xietong-oa/security/advisories/new)告知维护者。只删除提交是不够的。

## 界面验收标准

界面只以 **1920×1080 桌面浏览器** 为验收标准。PR 里的界面截图请在这个尺寸下截取；其他尺寸下的显示效果目前不作为验收依据。

截取方法（以 Chrome 为例）：打开开发者工具 → 切换设备工具栏 → 尺寸选「Responsive」并填入 1920 × 1080 → 在右上角菜单中选择「Capture screenshot」。
