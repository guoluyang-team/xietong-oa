import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import {
  appManifestSchema,
  signPackage,
  verifyPackage,
} from "../packages/server/app-package.ts";
import type { AppPackage } from "../packages/contracts/apps.ts";
import {
  captureRuntimeSocket,
  mysqlClientGuard,
  runtimeSocketPath,
  socketRequest,
} from "../packages/app-worker/runtime.ts";
import { runWorkerLoop } from "../packages/app-worker/worker.ts";
import { telemetrySchema } from "../packages/server/telemetry-schema.ts";

const keys = generateKeyPairSync("ed25519"),
  privateKey = keys.privateKey
    .export({ type: "pkcs8", format: "pem" })
    .toString(),
  publicKey = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
const manifest = appManifestSchema.parse({
  contract: 1,
  id: "sample.notes",
  version: "1.0.0",
  name: "记事",
  description: "测试应用",
  category: "协作",
  icon: "File",
  color: "#123456",
  roles: {
    member: { name: "成员", description: "创建记录", permissions: ["write"] },
  },
  default_role: "member",
  runtime: { api_key: "notes", entry: "server.cjs", node: 24 },
  web: { entry: "web/index.html" },
  database: { schema: "schema.sql", migrations: [] },
  capabilities: [],
  extensions: [],
  departure: [],
  release_notes: "初始版本",
  support_until: "2030-01-01",
});
function packageWith(extra: Record<string, string>): AppPackage {
  return signPackage(
    {
      format: "oa-app/1",
      manifest,
      files: {
        "server.cjs": Buffer.from("exports.app={}").toString("base64"),
        "web/index.html": Buffer.from("<!doctype html>").toString("base64"),
        "schema.sql": Buffer.from("CREATE TABLE n(id INT)").toString("base64"),
        ...extra,
      },
      key_id: randomUUID(),
    },
    privateKey,
  );
}

test("应用包：拒绝文件与目录同名或仅大小写不同的文件", () => {
  const x = Buffer.from("x").toString("base64");
  for (const extra of <Record<string, string>[]>[
    { "web/a": x, "web/a/b.js": x },
    { "web/a/b.js": x, "web/a": x },
    { "web/index.html/x.js": x },
    { "assets/A.js": x, "assets/a.js": x },
    { "web/A": x, "web/a/b.js": x },
  ])
    assert.throws(
      () => verifyPackage(packageWith(extra), publicKey),
      /同名|大小写/,
      JSON.stringify(Object.keys(extra)),
    );
  // Sibling names sharing a prefix are still allowed.
  verifyPackage(
    packageWith({ "web/a.js": x, "web/a/b.js": x, "web/ab/c.js": x }),
    publicKey,
  );
});

async function listen(
  socketPath: string,
  handler: http.RequestListener,
): Promise<http.Server> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return server;
}
async function tempDirectory() {
  // Short path: unix socket paths are limited to about 100 bytes on macOS.
  return mkdtemp(
    path.join(process.platform === "darwin" ? "/private/tmp" : "/tmp", "oaw-"),
  );
}

test("运行检查请求：限制响应大小和总时长，不能被无尽或缓慢的响应拖住", async () => {
  const dir = await tempDirectory();
  const sockets: http.Server[] = [];
  try {
    const endless = path.join(dir, "endless.sock"),
      slow = path.join(dir, "slow.sock"),
      normal = path.join(dir, "normal.sock");
    sockets.push(
      await listen(endless, (_req, res) => {
        res.writeHead(200);
        const chunk = Buffer.alloc(64 * 1024, 120);
        const timer = setInterval(() => res.write(chunk), 1);
        res.on("close", () => clearInterval(timer));
      }),
      await listen(slow, (_req, res) => {
        res.writeHead(200);
        // One byte every 200 ms: an idle timeout would never fire.
        const timer = setInterval(() => res.write("x"), 200);
        res.on("close", () => clearInterval(timer));
      }),
      await listen(normal, (_req, res) => res.end('{"ok":true}')),
    );
    await assert.rejects(
      socketRequest(endless, "/health", "GET", {}, { maxBytes: 4096 }),
      /大小限制/,
    );
    const started = Date.now();
    await assert.rejects(
      socketRequest(slow, "/health", "GET", {}, { timeout: 1000 }),
      /超时/,
    );
    assert.ok(Date.now() - started < 3000, "总时长限制未生效");
    const ok = await socketRequest(normal, "/health");
    assert.equal(ok.status, 200);
    assert.equal(ok.body.toString(), '{"ok":true}');
  } finally {
    for (const s of sockets) {
      s.closeAllConnections();
      s.close();
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test("运行入口：只接受应用自己创建的 socket，拒绝符号链接与其他 socket 的硬链接", async () => {
  const dir = await tempDirectory();
  const servers: net.Server[] = [];
  const r = { sockets: path.join(dir, "s", randomUUID()) };
  try {
    await mkdir(r.sockets, { recursive: true });
    const outside = path.join(dir, "outside.sock");
    servers.push(net.createServer().listen(outside));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // A symlink named runtime.sock pointing at another socket on the host.
    await symlink(outside, path.join(r.sockets, "runtime.sock"));
    await assert.rejects(captureRuntimeSocket(r), /socket/);
    await rm(path.join(r.sockets, "runtime.sock"));
    // A hard link to another socket (link count 2).
    const { link } = await import("node:fs/promises");
    await link(outside, path.join(r.sockets, "runtime.sock"));
    await assert.rejects(captureRuntimeSocket(r), /socket/);
    await rm(path.join(r.sockets, "runtime.sock"));
    // A real socket bound by the application is accepted and linked into a
    // directory outside the sandbox mount.
    const own = await listen(path.join(r.sockets, "runtime.sock"), (_q, s) =>
      s.end('{"ok":true}'),
    );
    servers.push(own);
    const trusted = await captureRuntimeSocket(r);
    assert.equal(trusted, runtimeSocketPath(r));
    assert.ok(!trusted.startsWith(r.sockets + path.sep));
    assert.ok((await lstat(trusted)).isSocket());
    // Replacing the sandbox-side name afterwards does not redirect the worker.
    await rm(path.join(r.sockets, "runtime.sock"));
    await symlink(outside, path.join(r.sockets, "runtime.sock"));
    assert.equal(
      (await socketRequest(trusted, "/health")).body.toString(),
      '{"ok":true}',
    );
  } finally {
    for (const s of servers) s.close();
    await rm(dir, { recursive: true, force: true });
  }
});

function handshake(user: string, flags = 0x200 | 0x8000 | 0x80000) {
  const payload = Buffer.concat([
    Buffer.from([
      flags & 0xff,
      (flags >> 8) & 0xff,
      (flags >> 16) & 0xff,
      (flags >> 24) & 0xff,
    ]),
    Buffer.from([0, 0, 0, 1, 45]),
    Buffer.alloc(23),
    Buffer.from(user + "\0"),
    Buffer.from([0]),
  ]);
  const header = Buffer.from([
    payload.length & 0xff,
    (payload.length >> 8) & 0xff,
    payload.length >> 16,
    1,
  ]);
  return Buffer.concat([header, payload]);
}
const packet = (sequence: number, payload: Buffer) =>
  Buffer.concat([
    Buffer.from([payload.length & 0xff, payload.length >> 8, 0, sequence]),
    payload,
  ]);

test("数据库代理：只允许本安装账号登录，不能切换账号", () => {
  const ok = mysqlClientGuard("app_1");
  const login = handshake("app_1");
  // The login packet may arrive split across reads.
  assert.equal(ok(login.subarray(0, 10)).length, 0);
  assert.deepEqual(ok(login.subarray(10)), login);
  const query = packet(0, Buffer.from("\x03SELECT 1", "latin1"));
  assert.deepEqual(ok(query), query);
  assert.throws(() => ok(packet(0, Buffer.from([0x11, 0x72, 0x6f]))), /切换/);

  assert.throws(() => mysqlClientGuard("app_1")(handshake("root")), /账号/);
  assert.throws(
    () => mysqlClientGuard("app_1")(handshake("app_1", 0x200 | 0x800)),
    /账号/,
  );
  // Continuation data inside a large packet is not mistaken for a command.
  const guard = mysqlClientGuard("app_1");
  guard(handshake("app_1"));
  const big = Buffer.alloc(300, 0x11);
  big[0] = 0x03;
  assert.doesNotThrow(() => guard(packet(0, big)));
});

test("执行器主循环：单轮失败记录日志并退避重试，不退出", async () => {
  let calls = 0;
  const waits: number[] = [];
  const errors: string[] = [];
  const original = console.error;
  console.error = (message: string) => errors.push(String(message));
  try {
    await runWorkerLoop(
      async () => {
        calls++;
        if (calls <= 3) throw Error("资源目录损坏");
        return false;
      },
      () => calls >= 5,
      async (ms) => {
        waits.push(ms);
      },
    );
  } finally {
    console.error = original;
  }
  assert.equal(calls, 5);
  assert.deepEqual(waits, [1000, 2000, 4000, 1000, 1000]);
  assert.equal(errors.length, 3);
  assert.match(errors[0], /资源目录损坏/);
});

test("应用监控数据：使用与平台监控相同的结构校验", async () => {
  const valid = {
    contract_version: 1,
    module: "notes",
    version: "1.0.0",
    database: "healthy",
    storage: "not_applicable",
    metrics: {
      window_seconds: 60,
      requests: 1,
      server_errors: 0,
      client_errors: 0,
      error_rate: 0,
      mean_ms: 1,
      p95_upper_ms: 25,
      uptime_seconds: 1,
      memory_mb: 1,
    },
  };
  assert.ok(telemetrySchema.safeParse(valid).success);
  for (const bad of [
    { ...valid, metrics: { ...valid.metrics, html: "<script>" } },
    { ...valid, metrics: { ...valid.metrics, requests: -1 } },
    { ...valid, extra: "x".repeat(1000) },
  ])
    assert.equal(telemetrySchema.safeParse(bad).success, false);
  const monitor = await readFile(
    "apps/platform/server/operations/monitor.ts",
    "utf8",
  );
  assert.match(monitor, /telemetry-schema\.ts/);
});

test("Office 预览：执行器、部署脚本、示例配置和文档使用同一个镜像变量名", async () => {
  const files = [
    "packages/app-worker/preview.ts",
    "scripts/oa-deploy-env.ts",
    ".env.example",
    "Dockerfile",
    "docs/deployment.md",
  ];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    assert.match(text, /OA_APP_PREVIEW_IMAGE/, file);
    assert.doesNotMatch(text, /OA_APP_CONVERTER_IMAGE/, file);
  }
});
