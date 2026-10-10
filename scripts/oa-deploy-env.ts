import { envName } from "../packages/contracts/modules.ts";
import "dotenv/config";
import { mkdir, writeFile, chmod } from "node:fs/promises";
import path from "node:path";
if (
  !process.env.APP_ORIGIN?.startsWith("https://") ||
  process.env.STORAGE_DRIVER !== "oss" ||
  process.env.COOKIE_SECURE !== "true"
)
  throw new Error("生产配置必须使用 HTTPS、OSS 和 Secure Cookie");
const names = [
  "platform",
  "project",
  "library",
  "notices",
  "finance",
  "task-center",
];
const root = path.resolve(process.env.OA_DEPLOY_ENV_ROOT || "deploy/env");
const files: Record<string, string> = {};
const globalKeys = [
  "APP_ORIGIN",
  "STORAGE_DRIVER",
  "OSS_REGION",
  "OSS_BUCKET",
  "COOKIE_SECURE",
  "NATIVE_ORIGINS",
];
const urls = Object.fromEntries(
  names.map((name, i) => [
    "OA_" + envName(name) + "_URL",
    `http://${name}:${3002 + i}`,
  ]),
);
for (const [i, name] of ["gateway", ...names].entries()) {
  const env: Record<string, string> = {
    NODE_ENV: "production",
    HOST: "0.0.0.0",
    PORT: String(3001 + i),
    OA_MODULE: name,
    COOKIE_SECURE: "true",
    SEED_DEMO: "false",
    MYSQL_HOST: process.env.OA_DEPLOY_MYSQL_HOST || "mysql",
    MYSQL_PORT: process.env.OA_DEPLOY_MYSQL_PORT || "3306",
    STORAGE_DRIVER: "oss",
    LIBREOFFICE_BIN:
      process.env.OA_DEPLOY_LIBREOFFICE_BIN || "/usr/bin/libreoffice",
    ...urls,
  };
  for (const key of globalKeys)
    if (process.env[key]) env[key] = process.env[key]!;
  if (name !== "gateway")
    for (const suffix of ["DB_NAME", "DB_USER", "DB_PASSWORD"]) {
      const key = "OA_" + envName(name) + "_" + suffix;
      if (!process.env[key]) throw new Error("缺少 " + key);
      env[key] = process.env[key]!;
    }
  for (const module of name === "platform"
    ? names.slice(1)
    : names.includes(name)
      ? [name]
      : []) {
    const key = "OA_" + envName(module) + "_SERVICE_KEY";
    if (!process.env[key] || process.env[key]!.length < 32)
      throw new Error("缺少至少 32 字符的 " + key);
    env[key] = process.env[key]!;
  }
  if (!["platform", "gateway"].includes(name))
    for (const key of [
      "OSS_REGION",
      "OSS_BUCKET",
      "OSS_ACCESS_KEY_ID",
      "OSS_ACCESS_KEY_SECRET",
    ]) {
      const value =
        process.env["OA_" + envName(name) + "_" + key] || process.env[key];
      if (!value) throw new Error("缺少 " + name + " 的 " + key);
      env[key] = value;
    }
  if (name === "gateway") {
    env.SERVE_WEB = "true";
    for (const key of Object.keys(env))
      if (key.startsWith("MYSQL_") || key.startsWith("OSS_")) delete env[key];
  }
  const content =
    Object.entries(env)
      .map(([key, value]) => {
        if (/[\r\n]/.test(value)) throw new Error("环境变量不允许换行");
        return `${key}='${value.replace(/'/g, "\\'")}'`;
      })
      .join("\n") + "\n";
  files[name] = content;
}
await mkdir(root, { recursive: true, mode: 0o700 });
await chmod(root, 0o700);
for (const [name, content] of Object.entries(files)) {
  const file = path.join(root, name + ".env");
  await writeFile(file, content, { mode: 0o600 });
  await chmod(file, 0o600);
}
console.log("已生成各服务独立环境文件：" + root);
