import dotenv from "dotenv";
import "dotenv/config";
import mysql from "mysql2/promise";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
const root = process.cwd(),
  runtime = path.join(root, ".runtime");
mkdirSync(runtime, { recursive: true });
if (!existsSync(".env")) writeFileSync(".env", readFileSync(".env.example"));
dotenv.config({ override: true, quiet: true });
const children: ChildProcess[] = [];
async function cleanup() {
  for (const child of children) child.kill("SIGTERM");
}
process.on("SIGINT", () => void cleanup().finally(() => process.exit()));
process.on("SIGTERM", () => void cleanup().finally(() => process.exit()));
const mysqlDir = readdirSync(runtime).find(
  (n) =>
    n.startsWith("mysql-") && existsSync(path.join(runtime, n, "bin/mysqld")),
);
const sqlHost = process.env.MYSQL_HOST || "127.0.0.1";
const sqlPort = Number(process.env.MYSQL_PORT || 3307);
let available = false;
try {
  const c = await mysql.createConnection(
    process.env.MYSQL_ROOT_PASSWORD
      ? {
          host: sqlHost,
          port: sqlPort,
          user: "root",
          password: process.env.MYSQL_ROOT_PASSWORD,
        }
      : {
          socketPath:
            "/tmp/projectflow-" +
            createHash("sha256").update(root).digest("hex").slice(0, 10) +
            ".sock",
          user: "root",
          password: readFileSync(
            path.join(runtime, "mysql-root-secret"),
            "utf8",
          ),
        },
  );
  await c.end();
  available = true;
} catch {}
if (!available) {
  if (!mysqlDir || sqlHost !== "127.0.0.1")
    throw new Error(
      "MySQL 未就绪。请运行 scripts/setup-mysql.sh（Apple Silicon Mac），或配置外部 MySQL 和 MYSQL_ROOT_PASSWORD。",
    );
  const basedir = path.join(runtime, mysqlDir),
    datadir = path.join(runtime, "mysql-data");
  const socket = path.join(
    "/tmp",
    "projectflow-" +
      createHash("sha256").update(root).digest("hex").slice(0, 10) +
      ".sock",
  );
  const secretFile = path.join(runtime, "mysql-root-secret");
  if (!existsSync(secretFile))
    writeFileSync(secretFile, randomBytes(24).toString("hex"), { mode: 0o600 });
  const rootPassword = readFileSync(secretFile, "utf8");
  const initialized = existsSync(path.join(datadir, "mysql"));
  if (!initialized) {
    console.log("Initializing isolated MySQL data directory…");
    mkdirSync(datadir, { recursive: true });
    execFileSync(
      path.join(basedir, "bin/mysqld"),
      [
        "--no-defaults",
        "--initialize-insecure",
        "--basedir=" + basedir,
        "--datadir=" + datadir,
      ],
      { stdio: "inherit" },
    );
  }
  const log = openSync(path.join(runtime, "mysql.log"), "a");
  const dbProcess = spawn(
    path.join(basedir, "bin/mysqld"),
    [
      "--no-defaults",
      "--basedir=" + basedir,
      "--datadir=" + datadir,
      "--port=" + sqlPort,
      "--bind-address=127.0.0.1",
      "--socket=" + socket,
      "--mysqlx=OFF",
      "--skip-log-bin",
      "--default-time-zone=+08:00",
    ],
    { stdio: ["ignore", log, log] },
  );
  children.push(dbProcess);
  let rootConnection: mysql.Connection | undefined;
  for (let n = 0; n < 60; n++) {
    try {
      rootConnection = await mysql.createConnection({
        socketPath: socket,
        user: "root",
        password: initialized ? rootPassword : undefined,
      });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (!rootConnection)
    throw new Error("MySQL 启动失败，请查看 .runtime/mysql.log");
  if (!initialized)
    await rootConnection.query(
      "ALTER USER 'root'@'localhost' IDENTIFIED BY ?",
      [rootPassword],
    );
  await rootConnection.end();
}

const { provision, migrate } = await import("./oa-database.ts");
await provision();
await migrate("platform");
process.env.APP_ORIGIN ||= "http://localhost:5173";
process.env.OA_PLATFORM_URL ||= "http://127.0.0.1:3002";
process.env.OA_GATEWAY_URL = process.env.APP_ORIGIN;
process.env.OA_APP_EDGE_PORT ||= "3010";
process.env.OA_APP_RUNTIME_DRIVER ||=
  process.platform === "darwin" ? "seatbelt" : "docker";
process.env.SERVE_WEB = "true";
function launch(script: string, port?: string) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DOTENV_CONFIG_PATH: "/dev/null",
    ...(port ? { PORT: port } : {}),
  };
  if (script !== "scripts/oa-app-worker.ts") {
    delete env.MYSQL_ROOT_PASSWORD;
    delete env.OA_APP_DB_ADMIN_PASSWORD;
  }
  const child = spawn(process.execPath, ["--import", "tsx", script], {
    stdio: "inherit",
    env,
  });
  children.push(child);
  child.once("exit", (code) => {
    if (code) void cleanup().finally(() => process.exit(code));
  });
  return child;
}
launch("apps/platform/server/index.ts", "3002");
launch(
  "apps/gateway/index.ts",
  String(new URL(process.env.APP_ORIGIN).port || "5173"),
);
async function healthy(url: string) {
  for (let n = 0; n < 60; n++) {
    try {
      if ((await fetch(url + "/health")).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw Error("服务未启动：" + url);
}
await healthy(process.env.OA_PLATFORM_URL);
launch("scripts/oa-app-worker.ts");
if (process.env.SEED_DEMO === "true") {
  const { seedMarketplaceDemo } = await import("./oa-market-demo.ts");
  await seedMarketplaceDemo();
}
console.log(
  "协同办公开发环境：" +
    process.env.APP_ORIGIN +
    "；应用通过市场发布与安装，修改源码后发布新版本。",
);
