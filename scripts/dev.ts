import { envName } from "../packages/contracts/modules.ts";
import "dotenv/config";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  openSync,
} from "node:fs";
import path from "node:path";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import dotenv from "dotenv";
// @ts-expect-error development-only object-store emulator has no declarations
import S3rver from "s3rver";
const root = process.cwd(),
  runtime = path.join(root, ".runtime");
mkdirSync(runtime, { recursive: true });
if (!existsSync(".env")) writeFileSync(".env", readFileSync(".env.example"));
dotenv.config({ override: true, quiet: true });
const children: ChildProcess[] = [];
let objectServer: any;
async function cleanup() {
  for (const child of children) child.kill("SIGTERM");
  if (objectServer) await objectServer.close().catch(() => {});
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
if (process.env.STORAGE_DRIVER === "s3") {
  const dir = path.join(runtime, "objects");
  mkdirSync(dir, { recursive: true });
  objectServer = new S3rver({
    port: 4569,
    address: "127.0.0.1",
    silent: true,
    directory: dir,
  });
  await objectServer.run();
}

const { provision, migrate, services } = await import("./oa-database.ts");
await provision();
for (const service of services) await migrate(service);
const { initStorage } = await import("../packages/server/storage.ts");
await initStorage();
const { seed } = await import("./oa-seed.ts");
if (process.env.SEED_DEMO === "true") await seed();
function serviceEnv(name: string) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DOTENV_CONFIG_PATH: "/dev/null",
  };
  for (const key of Object.keys(env))
    if (
      key.startsWith("OA_") &&
      (key.includes("_DB_") || key.endsWith("_SERVICE_KEY")) &&
      !key.startsWith("OA_" + envName(name) + "_") &&
      !(name === "platform" && key.endsWith("_SERVICE_KEY"))
    )
      delete env[key];
  delete env.MYSQL_ROOT_PASSWORD;
  delete env.MYSQL_PASSWORD;
  delete env.MYSQL_USER;
  delete env.MYSQL_DATABASE;
  delete env.DEMO_PASSWORD;
  return env;
}
for (const [i, name] of services.entries()) {
  const child = spawn(
    process.execPath,
    ["--watch", "--import", "tsx", `apps/${name}/server/index.ts`],
    { stdio: "inherit", env: { ...serviceEnv(name), PORT: String(3002 + i) } },
  );
  children.push(child);
  const web = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "--config", "vite.config.ts"],
    { stdio: "inherit", env: { ...serviceEnv("web"), OA_MODULE: name } },
  );
  children.push(web);
}
children.push(
  spawn(
    process.execPath,
    ["--watch", "--import", "tsx", "apps/gateway/index.ts"],
    { stdio: "inherit", env: { ...serviceEnv("gateway"), PORT: "3001" } },
  ),
);
for (const child of children)
  child.on("exit", (code) => {
    if (code) void cleanup().finally(() => process.exit(code));
  });
console.log("协同办公系统开发环境：http://localhost:5173");
