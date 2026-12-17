import "dotenv/config";
import mysql from "mysql2/promise";
import bcrypt from "bcryptjs";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import {
  administrativeDatabase,
  destroyResource,
  resourceRead,
} from "../packages/app-worker/resources.ts";
import { stopRuntime } from "../packages/app-worker/runtime.ts";
import { AppWorker } from "../packages/app-worker/worker.ts";
import { createAppEdge } from "../packages/app-worker/edge.ts";
import { createServer } from "node:net";

export async function marketplaceEnvironment() {
  const root = await administrativeDatabase(),
    name = "market_test_" + randomBytes(6).toString("hex"),
    password = randomBytes(24).toString("hex");
  const output = path.resolve(".runtime", name);
  await mkdir(output, { recursive: true, mode: 0o700 });
  Object.assign(process.env, {
    NODE_ENV: "test",
    OA_PLATFORM_DB_NAME: name,
    OA_PLATFORM_DB_USER: name,
    OA_PLATFORM_DB_PASSWORD: password,
    OA_APP_WORKER_KEY: randomBytes(32).toString("hex"),
    OA_MARKET_ROOT: path.join(output, "market"),
    OA_APP_WORKER_ROOT: path.join(output, "worker"),
    OA_MONITOR_ENABLED: "false",
    OA_MAIL_MODE: "file",
    OA_MAIL_OUTBOX: path.join(output, "outbox"),
    OA_APP_RUNTIME_DRIVER: "seatbelt",
    COOKIE_SECURE: "false",
    DEMO_OPS_PASSWORD: "MarketOpsTest2026!",
  });
  await root.query(
    "CREATE DATABASE " +
      mysql.escapeId(name) +
      " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
  );
  await root.query("CREATE USER ?@'localhost' IDENTIFIED BY ?", [
    name,
    password,
  ]);
  await root.query(
    "GRANT ALL ON " + mysql.escapeId(name) + ".* TO ?@'localhost'",
    [name],
  );
  const { migrate } = await import("../scripts/oa-database.ts");
  await migrate("platform");
  const db = await import("../apps/platform/server/db.ts");
  const users = [
    {
      id: randomUUID(),
      email: "owner@test.local",
      name: "应用开发者",
      type: "user",
    },
    {
      id: randomUUID(),
      email: "other@test.local",
      name: "另一个团队",
      type: "user",
    },
    {
      id: randomUUID(),
      email: "operator@test.local",
      name: "应用市场运维",
      type: "operator",
    },
  ];
  const passwordHash = await bcrypt.hash("MarketTest2026!", 4);
  for (const u of users)
    await db.run(
      "INSERT INTO users(id,name,email,password_hash,account_type,email_verified_at) VALUES(?,?,?,?,?,NOW())",
      [u.id, u.name, u.email, passwordHash, u.type],
    );
  for (const c of [
    "operations:marketplace",
    "account_admin",
    "operations:monitor",
    "operations:teams",
  ])
    await db.run(
      "INSERT INTO platform_grants(user_id,capability) VALUES(?,?)",
      [users[2].id, c],
    );
  const reservation = createServer();
  await new Promise<void>((r) => reservation.listen(0, "127.0.0.1", r));
  const gatewayPort = (reservation.address() as any).port;
  await new Promise<void>((r) => reservation.close(() => r()));
  process.env.APP_ORIGIN = "http://localhost:" + gatewayPort;
  process.env.SERVE_WEB = "true";
  const platform = await import("../apps/platform/server/index.ts"),
    server = platform.app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = "http://127.0.0.1:" + (server.address() as any).port;
  process.env.OA_PLATFORM_URL = base;
  process.env.OA_GATEWAY_URL = process.env.APP_ORIGIN;
  const edge = createAppEdge();
  await new Promise<void>((r) => edge.server.listen(0, "127.0.0.1", r));
  process.env.OA_APP_EDGE_PORT = String((edge.server.address() as any).port);
  const { app } = await import("../apps/gateway/index.ts");
  const gateway = app.listen(gatewayPort, "127.0.0.1");
  await new Promise<void>((r) => gateway.once("listening", r));
  let worker = new AppWorker();
  await worker.acquire();
  async function call(
    cookie: string,
    route: string,
    body?: any,
    method = body === undefined ? "GET" : "POST",
    headers: Record<string, string> = {},
  ) {
    const response = await fetch(base + "/api/platform/v1" + route, {
      method,
      headers: {
        Cookie: cookie,
        ...(body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
        ...headers,
      },
      body:
        body === undefined
          ? undefined
          : body instanceof FormData
            ? body
            : JSON.stringify(body),
    });
    const text = await response.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, data, headers: response.headers };
  }
  const cookies: string[] = [];
  for (const u of users) {
    const result = await call("", "/auth/login", {
      email: u.email,
      password: "MarketTest2026!",
    });
    if (result.status !== 200) throw Error(JSON.stringify(result.data));
    cookies.push(result.headers.get("set-cookie")!.split(";")[0]);
  }
  const teams: string[] = [];
  for (let j = 0; j < 2; j++) {
    const created = await call(cookies[j], "/teams", {
      name: j ? "山川设计团队" : "星河开发团队",
      request_key: randomUUID(),
    });
    if (![200, 201].includes(created.status))
      throw Error(JSON.stringify(created.data));
    teams.push(created.data.id);
  }
  async function drain() {
    for (let n = 0; n < 100; n++) {
      if (!(await worker.tick())) return;
    }
    throw Error("执行器未在限定轮次内空闲");
  }
  async function close() {
    const resources = path.join(process.env.OA_APP_WORKER_ROOT!, "resources");
    try {
      for (const e of await readdir(resources)) {
        const r = await resourceRead(e);
        await stopRuntime(r);
        await destroyResource(r);
      }
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
    }
    await edge.close();
    await worker.close();
    server.closeAllConnections();
    gateway.closeAllConnections();
    await Promise.all([
      new Promise<void>((r) => server.close(() => r())),
      new Promise<void>((r) => gateway.close(() => r())),
    ]);
    await db.pool.end();
    await root.query("DROP DATABASE " + mysql.escapeId(name));
    await root.query("DROP USER ?@'localhost'", [name]);
    await root.end();
    await rm(output, { recursive: true, force: true });
  }
  return {
    base,
    web: process.env.APP_ORIGIN!,
    output,
    db,
    users,
    cookies,
    teams,
    get worker() {
      return worker;
    },
    restartWorker: async () => {
      await worker.close();
      worker = new AppWorker();
      await worker.acquire();
      await worker.reconcile();
    },
    call,
    drain,
    close,
  };
}
