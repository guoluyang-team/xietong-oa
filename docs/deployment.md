# 部署与独立升级

## 准备

Node.js 24、MySQL 8.4+、私有阿里云 OSS、HTTPS 入口。`compose.yaml` 定义网关、平台、五个业务后端及 MySQL；业务服务不向主机开放端口，只有网关绑定本机 3001，MySQL 在独立内部网络。外部 Nginx 示例见 `nginx.conf.example`。

在 `.env` 中设置：

- `APP_ORIGIN=https://公司的域名`、`COOKIE_SECURE=true`、`STORAGE_DRIVER=oss`、`SEED_DEMO=false`。
- 六组 `OA_PLATFORM_DB_NAME/USER/PASSWORD`，以及 PROJECT / LIBRARY / NOTICES / FINANCE / TASK_CENTER 对应组，密码各不相同且至少 20 位。
- 五组 `OA_PROJECT_SERVICE_KEY`、`OA_LIBRARY_SERVICE_KEY`、`OA_NOTICES_SERVICE_KEY`、`OA_FINANCE_SERVICE_KEY`、`OA_TASK_CENTER_SERVICE_KEY`，各使用至少 32 字节随机值。
- `MYSQL_ROOT_PASSWORD` 仅供数据库首次初始化，常驻应用不接收该变量。
- OSS 的 region、bucket、访问密钥。生产推荐 `OA_PROJECT_OSS_*` 等模块专用凭据，并限制对应对象前缀；通用 OSS 凭据只适合受控的小规模初始部署。

部署脚本 `npm run deploy:env` 将所需配置拆成 `deploy/env/<模块>.env`，仅平台包含五个身份服务密钥，各业务服务只有自己的数据库凭据和身份密钥，网关没有数据库凭据。文件权限为 600，已被 Git/Docker 构建忽略。缺失或不足 32 字符的身份密钥会在写入前被拒绝。容器内 LibreOffice 默认为 `/usr/bin/libreoffice`；如需覆盖，使用 `OA_DEPLOY_LIBREOFFICE_BIN`，避免沿用 macOS 开发路径。

## 首次部署

```sh
npm ci
npm run build
npm run deploy:env
for module in platform project library notices finance task-center; do
  npm run web:publish -- "$module" 1.0.0
done

docker compose up -d mysql
# 等 MySQL 健康后，用一次性管理容器初始化六个独立库和各自 schema：
docker compose --profile tools run --rm db-init
docker compose build gateway platform project library notices finance task-center
```

在 `deploy/env/platform.env` 临时填入 `ADMIN_EMAIL`、`ADMIN_NAME`、`ADMIN_PASSWORD`（至少 12 位），执行：

```sh
docker compose run --rm platform node --import tsx apps/platform/server/bootstrap.ts
# 随后删除该环境文件中的 ADMIN_PASSWORD 等初始化变量。
docker compose up -d gateway platform project library notices finance task-center
```

初始化只允许空账号库，不会重置已有账号。通过 Nginx HTTPS 入口访问平台后添加成员并分配应用角色。电脑浏览器通过同域 HTTPS 共用会话，Cookie 使用 HttpOnly、Secure 和 SameSite=Lax；写入接口只允许 `APP_ORIGIN` 来源。

## 只升级财务

```sh
# 在发布构建环境运行类型检查、全量回归，再生成财务前端：
npm test
npm run build
npm run build:module -- finance
npm run web:publish -- finance 1.1.0

# 设置 FINANCE_VERSION=1.1.0，其他 *_VERSION 保持当前版本。
docker compose build finance
# 仅执行财务所属的结构初始化/升级脚本：
docker compose run --rm finance node --import tsx scripts/oa-database.ts finance
docker compose up -d --no-deps finance
```

`web:publish` 把新资源复制到 `deploy/web/.releases/finance-1.1.0`，然后原子切换 `deploy/web/finance` 符号链接。网关只读挂载 `deploy/web`，无需重启网关、平台、项目、资料或公告。旧资源目录保留，新发布目录也保留此前的哈希资源，已打开页面仍能延迟加载旧资源。可按相同方式切回旧符号链接；后端通过原镜像标签回滚。数据库破坏性变更不能仅靠旧镜像回滚，应使用所属模块的兼容式扩展/收缩升级方案及备份。

网关镜像中的前端可作为构建制品备份；compose 默认采用上述独立前端挂载目录。共用依赖由每个镜像固定，构建新模块不会更改已经运行的其他镜像。

### 从旧财务流程升级到六状态

本次同时修改平台中的财务角色声明、首页待办和财务流程，首次升级须协调发布平台与财务。先备份平台库、财务库及对象存储，在维护窗口停止平台/财务业务写入，使用新版本镜像按顺序迁移：

```sh
docker compose run --rm platform node --import tsx scripts/oa-database.ts platform
docker compose run --rm finance node --import tsx scripts/oa-database.ts finance
```

本地对应命令为 `npm run db:migrate -- platform`、`npm run db:migrate -- finance`。随后发布平台和财务前端，并重启这两个后端；其他业务模块不需要数据库变更。平台迁移将旧 `reviewer` 角色转为 `admin`，显示名为“审核与管理人员”；`accountant` 仍为财务，不能审核。

财务迁移可重复执行，保留台账、处理历史和对象键。旧 `rejected`、`cancelled` 转为草稿；旧 `reversed` 转为带“历史冲销记录”提示的归档单，确认时间保持空值；旧 `posted` 进入待确认到账但不虚构付款。财务需通过“核对历史付款”补录实际付款信息，申请人才能确认归档，该步骤不新增台账。旧状态存入 `legacy_status`，便于核对。由于会收缩状态枚举，回滚旧流程必须联合恢复数据库备份，不能只切换旧镜像。

### 申请角色限制、共享审核与分项凭证升级

本次发布平台与财务前端，并更新财务后端；迁移前同时备份财务库与对象存储，暂停财务写入，再执行 `npm run db:migrate -- finance`（容器使用前述对应命令）。迁移可重复执行。

`reviewer_id` 改为可空，仅保留旧数据兼容；新申请不写入指定审核人，实际审核人保存在 `reviewed_by`。新凭证写入 `expense_item_id`，并建立凭证到同单明细的复合外键。只有一项明细的旧凭证自动关联；存在多项且归属不明确时保留原文件及待归类记录，由申请人在草稿中选择对应明细后再提交。不得直接删除这些旧文件。后台权限同时禁止审核、财务角色新建及提交申请。

## 任务中心的首次接入与独立升级

现有 OA 接入任务中心时，新增 `OA_TASK_CENTER_DB_NAME/USER/PASSWORD` 和 `OA_TASK_CENTER_SERVICE_KEY`，配置 `OA_TASK_CENTER_OSS_*` 对应的私有 `task-center/` 前缀权限。初始化独立任务库，发布平台与网关的新模块注册，再启动任务中心；既有业务数据库无需迁移。现有平台管理员通过“成员与权限”授予任务中心管理员和成员角色，生产环境不会自动为已有账号授予新模块权限。

```sh
npm run build:module -- task-center
npm run web:publish -- task-center 1.1.0
# 设置 TASK_CENTER_VERSION=1.1.0
docker compose build task-center
docker compose run --rm task-center node --import tsx scripts/oa-database.ts task-center
docker compose up -d --no-deps task-center
```

任务中心 API 端口 3007，开发前端 5178；网页从 `/task-center/` 进入，接口为 `/api/task-center/v1`。凭据变量使用下划线 `TASK_CENTER`，目录、模块标识及容器名使用连字符 `task-center`。

## 运维

- 使用各服务内部 `/health` 检查其数据库连接，监控网关 5xx、身份服务可用性、数据库容量与 OSS 失败。认证服务是全平台共同依赖，应优先保障其可用性。
- MySQL 与 OSS 必须同时备份；财务历史和公告发布快照可能引用旧对象，不应未经业务核对删除。
- OSS 不开放公共读，前端不保存云密钥。上传限制 50 MB，入口 `client_max_body_size` 至少 52 MB。
- 账号停用不删除业务记录。未完成项目工作由项目管理员移交；日常任务负责人或验收人失效时，在任务中心“需要移交”办理，待验收任务会回到进行中；报销待审核单由任一有效审核人接续处理，无须移交。
- 本地 S3 模拟器只用于开发与测试，生产入口启动会拒绝使用它。

本机目前未安装 Docker，容器镜像构建和真实 OSS 联通需在部署环境验证；本轮已验证独立进程、独立数据库账号、API 网关与各前端构建产物。
