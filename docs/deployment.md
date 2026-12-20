# 部署与发布

核心发布包包括 platform、gateway、team、app-worker；业务应用使用应用市场签名包。不要再部署七个固定业务服务或为网关手写其路由。开发和生产使用同一市场协议，沙箱驱动因操作系统不同。

## 本地开发

`npm run build && npm run dev` 启动构建后的核心页面和应用执行器。本地仅监听回环地址；MySQL 3307、平台 3002、网关 5173、应用隔离入口 3010。macOS 必须存在 sandbox-exec；不允许以普通无隔离子进程替代。业务应用版本在安装时固定，源码修改必须发布新版本或在明确授权的本地样例环境重新构建数据。

邮件使用 `OA_MAIL_MODE=file` 与权限为私有的 `.runtime/mail-outbox`，不会发送真实邮件。Office 预览需要配置可用的 LibreOffice。新建团队不装任何业务应用；`SEED_DEMO` 只控制演示初始化。

## Linux 生产前提

1. MySQL、Docker 与 gVisor `runsc` 可用。执行器主机是可信管理边界；应用容器绝不能取得 Docker socket 或执行器管理凭据。
2. 平台域名与应用域名使用不同的注册域名。例如 `work.example.com` 和 `*.apps-example.net`。两者均使用 HTTPS，应用需通配符 DNS 与证书。
3. 固定 Node 24 运行镜像摘要 `OA_APP_NODE_IMAGE` 和预览镜像摘要 `OA_APP_PREVIEW_IMAGE`。Dockerfile 的 preview target 提供 LibreOffice 镜像构建示例。
4. 为 `/var/lib/oa/market`、`/var/lib/oa/applications`、`/var/lib/oa/sockets` 配置私有持久目录。平台容器 node 用户需要 market 目录写权。执行器和宿主看到的路径须完全一致，因执行器创建的应用容器由宿主 Docker 挂载这些绝对路径。
5. 只把网关和应用边缘入口经 TLS 反向代理开放。平台 3002、MySQL 3307、执行器入口 3010 不直接暴露公网。参照 `nginx.conf.example` 配置两套域名。
6. 配置 SMTP_HOST/FROM 及所需认证信息、至少 32 字符的 OA_APP_WORKER_KEY/OA_MONITOR_KEY、Secure Cookie。平台 DB 账号与执行器资源管理账号分离。只有执行器拥有创建/销毁安装库和用户的管理能力。

当前 compose 是单机 Linux host network 执行器部署方案。执行器连接本机映射的 MySQL 3307 和平台 3002；运行容器 `network=none`，仅通过自己挂载的 Unix sockets 使用受限代理。数据库代理只允许本安装的数据库账号登录。应用启动后，执行器确认 `runtime.sock` 是应用自己创建的 socket，再把它硬链接到 sockets 目录下不挂载给应用的 `.worker/` 子目录；健康检查和应用入口只连接这个副本，因此 sockets 目录必须在同一文件系统上。gVisor 的 Unix socket 挂载（含硬链接）、数据库协议、资源限制和 Office 转换须在实际目标机器验收，不能以 compose 文件存在代替验收。

## 发布核心

```sh
npm run build
npm run release:core -- platform
npm run release:core -- gateway
npm run release:core -- team
npm run release:core -- app-worker
npm run deploy:env
```

`deploy:env` 生成权限 0600 的三个独立服务配置。SMTP 只进入平台，数据库管理凭据只进入执行器；网关没有数据库凭据。将所需秘密写入未提交的环境文件或部署秘密管理系统。`dist/releases/<组件>/` 可在工程目录之外 `npm ci --omit=dev` 后运行，team 仅静态产物。

```sh
# 在部署环境设置各核心 *_VERSION、MySQL 与平台独立凭据后：
docker compose --profile tools run --rm db-init
# ADMIN_EMAIL/ADMIN_NAME/ADMIN_PASSWORD 仅用于首次独立运维账号初始化：
docker compose run --rm platform npm run bootstrap
# 随后移除初始化密码配置。
docker compose up -d platform gateway app-worker
```

平台与团队的前端产物发布到网关使用的 `deploy/web`。`npm run web:publish -- platform`、`-- team` 只接受核心前端。业务前端随 `.oa-app` 安装，不发布进核心网关目录。

## 发布业务应用

开发者通过 SDK 构建签名包，上传本团队私有空间。私用需自动校验通过；公开需独立运维审核。项目方七个应用遵循相同流程。每个团队选择安装或更新，无须重启核心服务或其他应用。

后端必须返回与声明一致的健康版本。数据库结构必须支持空初始化；每个更新路径必须声明迁移 SQL。数据迁移只修改本安装的新副本，失败恢复原运行。不要对已经接受业务写入的版本执行旧快照回滚。

## 备份与本地样例重建

`ops:backup` 仅面向本地开发。先停止平台与执行器，确保没有进行中的生命周期任务，再执行：

```sh
npm run ops:backup
npm run ops:verify-backup -- /absolute/path/to/snapshot
```

快照包含源码、私有环境文件、平台库、当前安装库、签名发布物及安装目录/文件。校验先验证哈希，再导入临时数据库比对各表记录数量，并实际解包文件；验证结束删除临时库，原库不变。它不应在业务写入时充当在线一致性备份。生产采用协调的数据库与持久盘快照，备份加密、异地副本及灾难恢复演练由运维部署配置。

`OA_SEED_TEAM_ID=<团队UUID> npm run db:reset-demo -- <命名空间.应用ID> [其他应用ID]` 通过与页面相同的清空、重新初始化流程处理指定安装，然后写入新样例。不得用于生产，不删除团队和全局账号，不恢复已撤销岗位，不修改其他团队。外部应用没有本项目专有的样例生成器。

## 运行验收

`npm test`、`verify:artifacts`、`verify:releases` 在隔离测试资源执行；发布验收会在工程外安装生产依赖、启动核心、安装七个签名应用，再使用独立 npm SDK 工程上传和运行未知应用。`verify:browser-fixture` 提供使用真实服务的临时站点，手动或通过浏览器工具验收并退出清理。

本地自动化覆盖恢复、迁移失败、签名、撤权、攻击边界、业务流程及文件读写。生产 Linux Docker/gVisor、TLS、SMTP 真实投递、持久盘容量、故障切换仍需目标环境测试；当前结果见 `current-verification.md`。
