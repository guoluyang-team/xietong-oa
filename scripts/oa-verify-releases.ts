import "dotenv/config";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { marketplaceEnvironment } from "../tests/marketplace-environment.ts";
import {
  repositoryMarket,
  installationFetch,
} from "../tests/marketplace-apps.ts";
import { moduleIds } from "../packages/server/module-registry.ts";
import { fileHashes } from "./oa-release-lib.ts";
const workspace = process.cwd(),
  temp = await mkdtemp(path.join(tmpdir(), "oa-market-releases-"));
const baseEnv: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  DOTENV_CONFIG_PATH: "/dev/null",
};
const children: ChildProcess[] = [],
  logs = new Map<ChildProcess, string>();
let env: Awaited<ReturnType<typeof marketplaceEnvironment>> | undefined,
  market: Awaited<ReturnType<typeof repositoryMarket>> | undefined;
function command(
  bin: string,
  args: string[],
  cwd: string,
  extra: NodeJS.ProcessEnv = {},
) {
  const r = spawnSync(bin, args, {
    cwd,
    env: { ...baseEnv, ...extra },
    encoding: "utf8",
    timeout: 180000,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(r.status, 0, r.error?.message || r.stderr || r.stdout);
  return r.stdout;
}
async function freePort() {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const p = (s.address() as any).port;
  await new Promise<void>((r) => s.close(() => r()));
  return p;
}
async function buildCore(name: string) {
  const source = path.join(temp, "source", name);
  await mkdir(source, { recursive: true });
  for (const entry of [
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "vite.config.ts",
    "packages",
    "shared",
    "public",
    "dist/sdk",
  ])
    await cp(path.join(workspace, entry), path.join(source, entry), {
      recursive: true,
    });
  await mkdir(path.join(source, "apps"));
  if (name !== "app-worker")
    await cp(
      path.join(workspace, "apps", name),
      path.join(source, "apps", name),
      { recursive: true },
    );
  await mkdir(path.join(source, "scripts"));
  for (const entry of [
    "oa-build.ts",
    "oa-release-lib.ts",
    "oa-package.ts",
    "oa-start.ts",
    "oa-database.ts",
    "oa-operator.ts",
    "oa-app-worker.ts",
  ])
    await cp(
      path.join(workspace, "scripts", entry),
      path.join(source, "scripts", entry),
    );
  await symlink(
    path.join(workspace, "node_modules"),
    path.join(source, "node_modules"),
  );
  command(
    process.execPath,
    ["--import", "tsx", "scripts/oa-package.ts", name],
    source,
  );
  const output = path.join(source, "dist/releases", name),
    metadata = JSON.parse(
      await readFile(path.join(output, "release.json"), "utf8"),
    ),
    hashes = await fileHashes(output);
  delete hashes["release.json"];
  assert.deepEqual(hashes, metadata.files);
  assert(
    !Object.keys(hashes).some(
      (file) =>
        file === "packages/server/module-registry.ts" ||
        file.startsWith("packages/contracts/manifests/"),
    ),
    "核心发布包不能携带项目业务应用的构建目录",
  );
  const apps = await readdir(path.join(output, "apps")).catch((e: any) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  assert.deepEqual(apps, name === "app-worker" ? [] : [name]);
  const runtime = path.join(temp, "runtime", name);
  await cp(output, runtime, { recursive: true });
  await rm(path.join(workspace, "dist/releases", name), {
    recursive: true,
    force: true,
  });
  await cp(output, path.join(workspace, "dist/releases", name), {
    recursive: true,
  });
  console.log(
    `Isolated core source build and checksums OK: ${name}@${metadata.version}`,
  );
  return runtime;
}
async function start(
  name: string,
  directory: string,
  settings: NodeJS.ProcessEnv,
) {
  const expectedVersion = JSON.parse(
    await readFile(path.join(directory, "release.json"), "utf8"),
  ).version;
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "scripts/oa-start.ts", name],
    {
      cwd: directory,
      env: { ...baseEnv, ...settings },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  children.push(child);
  logs.set(child, "");
  child.stdout!.on("data", (b) => logs.set(child, logs.get(child) + b));
  child.stderr!.on("data", (b) => logs.set(child, logs.get(child) + b));
  for (let n = 0; n < 150; n++) {
    if (child.exitCode !== null) throw Error(name + ": " + logs.get(child));
    if (name === "app-worker") {
      if (logs.get(child)?.includes("隔离入口已启动")) return child;
    } else {
      try {
        const r = await fetch(`http://127.0.0.1:${settings.PORT}/health`);
        if (r.ok) {
          assert.equal((await r.json()).version, expectedVersion);
          return child;
        }
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(name + "启动超时：" + logs.get(child));
}
try {
  const roots: Record<string, string> = {};
  for (const name of ["platform", "gateway", "team", "app-worker"])
    roots[name] = await buildCore(name);
  const deps = path.join(temp, "dependencies");
  await mkdir(deps);
  for (const f of ["package.json", "package-lock.json"])
    await cp(path.join(roots.platform, f), path.join(deps, f));
  command("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund"], deps);
  assert(
    !(await readdir(path.join(deps, "node_modules"))).includes("typescript"),
  );
  for (const name of ["platform", "gateway", "app-worker"])
    await symlink(
      path.join(deps, "node_modules"),
      path.join(roots[name], "node_modules"),
    );
  console.log(
    "Core runtime dependencies installed outside workspace without dev dependencies",
  );
  env = await marketplaceEnvironment();
  await env.worker.close();
  const platformPort = await freePort(),
    gatewayPort = await freePort(),
    edgePort = await freePort(),
    origin = `http://localhost:${gatewayPort}`,
    platform = `http://127.0.0.1:${platformPort}`;
  const settings: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    HOST: "127.0.0.1",
    APP_ORIGIN: origin,
    COOKIE_SECURE: "false",
    SERVE_WEB: "true",
    OA_PLATFORM_URL: platform,
    OA_GATEWAY_URL: origin,
    OA_APP_EDGE_PORT: String(edgePort),
    OA_MONITOR_ENABLED: "false",
    OA_MAIL_MODE: "file",
    OA_APP_RUNTIME_DRIVER: "seatbelt",
  };
  for (const key of [
    "MYSQL_HOST",
    "MYSQL_PORT",
    "OA_PLATFORM_DB_NAME",
    "OA_PLATFORM_DB_USER",
    "OA_PLATFORM_DB_PASSWORD",
    "OA_APP_WORKER_KEY",
    "OA_MARKET_ROOT",
    "OA_APP_WORKER_ROOT",
    "OA_MAIL_OUTBOX",
  ])
    settings[key] = process.env[key];
  await start("platform", roots.platform, {
    ...settings,
    PORT: String(platformPort),
  });
  const webRoot = path.join(temp, "web");
  await mkdir(webRoot);
  for (const n of ["platform", "team"])
    await cp(path.join(roots[n], "dist/web", n), path.join(webRoot, n), {
      recursive: true,
    });
  const gateway = await start("gateway", roots.gateway, {
    ...settings,
    PORT: String(gatewayPort),
    OA_WEB_ROOT: webRoot,
  });
  const worker = await start("app-worker", roots["app-worker"], {
    ...settings,
    OA_APP_DB_ADMIN_PASSWORD: await readFile(
      path.join(workspace, ".runtime/mysql-root-secret"),
      "utf8",
    ),
  });
  env.call = async (
    cookie,
    route,
    body,
    method = body === undefined ? "GET" : "POST",
    headers = {},
  ) => {
    const r = await fetch(platform + "/api/platform/v1" + route, {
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
    const value = await r.text();
    let data: any;
    try {
      data = JSON.parse(value);
    } catch {
      data = value;
    }
    return { status: r.status, data, headers: r.headers };
  };
  env.drain = async () => {
    for (let n = 0; n < 600; n++) {
      assert.equal(worker.exitCode, null, logs.get(worker));
      const work = await env!.db.one(
        "SELECT (SELECT COUNT(*) FROM app_operations WHERE status IN ('queued','running'))+(SELECT COUNT(*) FROM app_releases WHERE validation IN ('pending','running')) AS n",
      );
      if (!work.n) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw Error("发布验收任务超时");
  };
  const login = await env.call("", "/auth/login", {
    email: "owner@test.local",
    password: "MarketTest2026!",
  });
  assert.equal(login.status, 200);
  const owner = login.headers.get("set-cookie")!.split(";")[0];
  env.cookies[0] = owner;
  const op = await env.call("", "/auth/login", {
    email: "operator@test.local",
    password: "MarketTest2026!",
  });
  env.cookies[2] = op.headers.get("set-cookie")!.split(";")[0];
  for (const route of [
    "accounts/users",
    "accounts/logins",
    "teams/teams",
    "monitor/overview",
    "marketplace",
  ]) {
    const result = await env.call(env.cookies[2], "/operations/" + route);
    assert.equal(result.status, 200, route + JSON.stringify(result.data));
  }
  for (const route of [
    "/",
    `/t/${env.teams[0]}/team/`,
    `/t/${env.teams[0]}/apps/arbitrary.application/`,
  ])
    assert.equal((await fetch(origin + route)).status, 200);
  console.log(
    "Packaged platform, gateway and application worker run outside workspace; zero business apps required",
  );
  market = await repositoryMarket(env, [...moduleIds]);
  const installs: any[] = [];
  for (const name of moduleIds) {
    const installed = await market.install(env.teams[0], owner, name);
    installs.push(installed);
    const r = await market.request(
      owner,
      name,
      env.teams[0],
      name === "project" ? "/workspace" : "/bootstrap",
    );
    assert.equal(r.status, 200, `${name}: ${await r.clone().text()}`);
    assert.equal(gateway.exitCode, null);
    console.log(
      `Signed application installed and authenticated read OK: ${name} (installation ${installed.id})`,
    );
  }
  // An actual external npm project uses only the downloadable SDK, not workspace imports.
  const external = path.join(temp, "external-developer");
  await mkdir(external);
  await writeFile(path.join(external, "package.json"), '{"private":true}');
  command(
    "npm",
    [
      "install",
      path.join(roots.platform, "dist/sdk/oa-app-sdk.tgz"),
      "--no-audit",
      "--no-fund",
    ],
    external,
  );
  const cli = path.join(external, "node_modules/.bin/oa-app");
  command(cli, ["create", "notes", "outside.notes"], external);
  command(cli, ["keygen", "keys"], external);
  command(
    "npm",
    ["install", "--no-audit", "--no-fund"],
    path.join(external, "notes"),
  );
  command(cli, ["build", "notes"], external);
  const other = env.cookies[1],
    team = env.teams[1],
    base = `/teams/${team}/marketplace`;
  assert.equal(
    (
      await env.call(other, base + "/publisher", {
        namespace: "outside",
        name: "独立开发者",
      })
    ).status,
    201,
  );
  const key = await env.call(other, base + "/keys", {
    name: "独立开发签名",
    public_key: await readFile(path.join(external, "keys/public.pem"), "utf8"),
  });
  assert.equal(key.status, 201);
  command(
    cli,
    ["package", "notes", "keys/private.pem", key.data.id, "notes.oa-app"],
    external,
  );
  command(cli, ["verify", "notes.oa-app", "keys/public.pem"], external);
  const data = new FormData();
  data.set(
    "package",
    new Blob([await readFile(path.join(external, "notes.oa-app"))]),
    "notes.oa-app",
  );
  const uploaded = await env.call(other, base + "/releases", data);
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  await env.drain();
  const installed = await env.call(other, base + "/install", {
    request_key: randomUUID(),
    release_id: uploaded.data.id,
    initial_role: "member",
    acknowledge_changes: true,
  });
  assert.equal(installed.status, 202, JSON.stringify(installed.data));
  await env.drain();
  const opened = await env.call(
    other,
    `/teams/${team}/apps/outside.notes/open`,
    {},
  );
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  const route = `/api/notes/v1/teams/${team}/notes`;
  assert.equal(
    (
      await installationFetch(opened.data.origin, route, opened.data.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "外部 SDK 独立安装验收" }),
      })
    ).status,
    200,
  );
  const result = await (
    await installationFetch(opened.data.origin, route, opened.data.token)
  ).json();
  assert.equal(result.notes[0].content, "外部 SDK 独立安装验收");
  assert.equal(
    (
      await env.call(
        owner,
        `/teams/${env.teams[0]}/apps/outside.notes/open`,
        {},
      )
    ).status,
    404,
  );
  console.log(
    "External npm SDK create/build/sign/verify/upload/private install and actual write/read OK; other team cannot open",
  );
  console.log(
    "Independent release acceptance complete: 4 core packages, 7 business packages, 1 previously unknown external application",
  );
} finally {
  for (const child of children.reverse())
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        const t = setTimeout(() => {
          child.kill("SIGKILL");
        }, 10000);
        t.unref();
      });
    }
  await market?.close();
  await env?.close();
  await rm(temp, { recursive: true, force: true });
}
