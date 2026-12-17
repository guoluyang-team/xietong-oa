import "dotenv/config";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { appOrigin } from "../packages/server/app-origin.ts";
process.env.NODE_ENV = "production";
appOrigin("", 0, true);
if (process.env.COOKIE_SECURE !== "true")
  throw Error("生产环境必须启用 Secure Cookie");
for (const key of ["OA_APP_WORKER_KEY", "OA_MONITOR_KEY"])
  if ((process.env[key] || "").length < 32) throw Error(key + " 须至少32字符");
const target = process.argv[2],
  names = ["gateway", "platform", "app-worker"];
if (target && !names.includes(target))
  throw Error("仅发布平台、网关和应用执行器；业务应用通过市场安装");
const root = path.resolve(process.env.OA_DEPLOY_ENV_ROOT || "deploy/env");
const shared = [
    "APP_ORIGIN",
    "OA_APPS_DOMAIN",
    "OA_APPS_SCHEME",
    "OA_APP_PUBLIC_PORT",
    "OA_MONITOR_KEY",
  ],
  database = [
    "OA_PLATFORM_DB_NAME",
    "OA_PLATFORM_DB_USER",
    "OA_PLATFORM_DB_PASSWORD",
  ];
const files: Record<string, string> = {};
for (const name of target ? [target] : names) {
  const env: Record<string, string> = {
    NODE_ENV: "production",
    HOST: "0.0.0.0",
    OA_MODULE: name,
    COOKIE_SECURE: "true",
    SEED_DEMO: "false",
    PORT: name === "platform" ? "3002" : "3001",
    OA_PLATFORM_URL:
      name === "app-worker" ? "http://127.0.0.1:3002" : "http://platform:3002",
  };
  for (const key of shared) if (process.env[key]) env[key] = process.env[key]!;
  if (name !== "gateway") {
    Object.assign(env, {
      MYSQL_HOST: name === "app-worker" ? "127.0.0.1" : "mysql",
      MYSQL_PORT: name === "app-worker" ? "3307" : "3306",
      OA_MARKET_ROOT: process.env.OA_MARKET_ROOT || "/var/lib/oa/market",
      OA_APP_WORKER_KEY: process.env.OA_APP_WORKER_KEY!,
    });
    for (const key of database) {
      if (!process.env[key]) throw Error("缺少 " + key);
      env[key] = process.env[key]!;
    }
  }
  if (name === "platform") {
    env.OA_GATEWAY_URL = "http://gateway:3001";
    env.OA_MAIL_MODE = "smtp";
    for (const key of ["SMTP_HOST", "SMTP_FROM"])
      if (!process.env[key]) throw Error("缺少 " + key);
    for (const key of [
      "SMTP_HOST",
      "SMTP_PORT",
      "SMTP_SECURE",
      "SMTP_FROM",
      "SMTP_USER",
      "SMTP_PASSWORD",
      "OA_MONITOR_ENABLED",
      "OA_MONITOR_INTERVAL_MS",
    ])
      if (process.env[key]) env[key] = process.env[key]!;
  }
  if (name === "app-worker") {
    Object.assign(env, {
      OA_APP_RUNTIME_DRIVER: "docker",
      OA_APP_SANDBOX_RUNTIME: "runsc",
      OA_APP_EDGE_PORT: "3010",
      OA_APP_WORKER_ROOT:
        process.env.OA_APP_WORKER_ROOT || "/var/lib/oa/applications",
      OA_APP_SOCKET_ROOT:
        process.env.OA_APP_SOCKET_ROOT || "/var/lib/oa/sockets",
    });
    for (const key of [
      "OA_APP_DB_ADMIN_USER",
      "OA_APP_DB_ADMIN_PASSWORD",
      "OA_APP_NODE_IMAGE",
      "OA_APP_PREVIEW_IMAGE",
    ]) {
      if (!process.env[key]) throw Error("缺少 " + key);
      env[key] = process.env[key]!;
    }
  }
  if (name === "gateway") env.SERVE_WEB = "true";
  files[name] =
    Object.entries(env)
      .map(([key, value]) => {
        if (/[\r\n]/.test(value)) throw Error("配置不能含换行");
        return `${key}='${value.replace(/'/g, "\\'")}'`;
      })
      .join("\n") + "\n";
}
await mkdir(root, { recursive: true, mode: 0o700 });
await chmod(root, 0o700);
for (const [name, content] of Object.entries(files)) {
  const file = path.join(root, name + ".env");
  await writeFile(file, content, { mode: 0o600 });
  await chmod(file, 0o600);
}
console.log("已生成独立核心服务配置：" + root);
