import http from "node:http";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { marketplaceEnvironment } from "./marketplace-environment.ts";
import {
  bundleBackend,
  createApplication,
  packageApplication,
} from "../packages/app-sdk/cli.ts";
async function appFetch(
  url: string,
  options: { method?: string; headers: Record<string, string>; body?: string },
) {
  return new Promise<Response>((resolve, reject) => {
    const req = http.request(
      url,
      { method: options.method, headers: options.headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode,
              headers: new Headers(
                Object.entries(res.headers).filter(
                  (v): v is [string, string] => typeof v[1] === "string",
                ),
              ),
            }),
          ),
        );
      },
    );
    req.on("error", reject);
    req.end(options.body);
  });
}
let env: Awaited<ReturnType<typeof marketplaceEnvironment>>;
let releaseId: string,
  keyId: string,
  privateKey: string,
  appDirectory: string,
  installationId: string;
before(async () => {
  try {
    env = await marketplaceEnvironment();
  } catch (e) {
    console.error(e);
    throw e;
  }
});
after(async () => {
  if (env) await env.close();
});
const base = () => `/teams/${env.teams[0]}/marketplace`;
const owner = () => env.cookies[0];
test("零业务应用时团队可使用，普通成员不能管理其他团队市场", async () => {
  const catalog = await env.call(owner(), base());
  assert.equal(catalog.status, 200);
  assert.equal(catalog.data.installations.length, 0);
  assert.equal(catalog.data.releases.length, 0);
  const bootstrap = await env.call(owner(), `/teams/${env.teams[0]}/bootstrap`);
  assert.deepEqual(
    bootstrap.data.modules.map((m: any) => m.id),
    ["marketplace", "team"],
  );
  assert.equal((await env.call(env.cookies[1], base())).status, 403);
  assert.equal((await env.call(env.cookies[2], base())).status, 403);
});
test("独立源码目录通过公共 SDK 创建、签名、上传和沙箱检查", async () => {
  let result = await env.call(owner(), base() + "/publisher", {
    namespace: "studio",
    name: "星河软件",
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  const keys = generateKeyPairSync("ed25519");
  privateKey = keys.privateKey
    .export({ type: "pkcs8", format: "pem" })
    .toString();
  result = await env.call(owner(), base() + "/keys", {
    name: "测试发布密钥",
    public_key: keys.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
  });
  assert.equal(result.status, 201);
  keyId = result.data.id;
  appDirectory = path.join(env.output, "independent-source");
  await createApplication(appDirectory, "studio.notes");
  // The developer uses their own dependency tree, without copying platform source into their project.
  const source = await readFile(path.join(appDirectory, "server.cjs"), "utf8");
  await writeFile(
    path.join(appDirectory, "server.cjs"),
    source
      .replace(
        "require('mysql2/promise')",
        `require(${JSON.stringify(path.resolve("node_modules/mysql2/promise.js"))})`,
      )
      .replace(
        "require('mysql2')",
        `require(${JSON.stringify(path.resolve("node_modules/mysql2/index.js"))})`,
      ),
  );
  await bundleBackend(
    path.join(appDirectory, "server.cjs"),
    path.join(appDirectory, "release/server.cjs"),
  );
  const pkg = path.join(env.output, "notes-1.oa-app");
  await packageApplication(appDirectory, privateKey, keyId, pkg);
  const form = new FormData();
  form.set("package", new Blob([await readFile(pkg)]), "notes.oa-app");
  result = await env.call(owner(), base() + "/releases", form);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  releaseId = result.data.id;
  await env.drain();
  const r = await env.db.one(
    "SELECT validation,validation_report FROM app_releases WHERE id=?",
    [releaseId],
  );
  assert.equal(r.validation, "passed", JSON.stringify(r.validation_report));
});
test("私有发布物不可被其他团队枚举、下载或安装", async () => {
  const otherBase = `/teams/${env.teams[1]}/marketplace`;
  const result = await env.call(env.cookies[1], otherBase);
  assert.equal(result.status, 200);
  assert.equal(result.data.releases.length, 0);
  assert.equal(
    (
      await env.call(
        env.cookies[1],
        otherBase + `/releases/${releaseId}/download`,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await env.call(env.cookies[1], otherBase + "/install", {
        request_key: randomUUID(),
        release_id: releaseId,
        initial_role: "member",
        acknowledge_changes: true,
      })
    ).status,
    404,
  );
});
test("真实安装创建独立运行、数据库与角色，重复请求不重复创建", async () => {
  const request = {
    request_key: randomUUID(),
    release_id: releaseId,
    initial_role: "member",
    acknowledge_changes: true,
  };
  const first = await env.call(owner(), base() + "/install", request);
  assert.equal(first.status, 202, JSON.stringify(first.data));
  installationId = first.data.installation_id;
  const retry = await env.call(owner(), base() + "/install", request);
  assert.deepEqual(retry.data, first.data);
  await env.drain();
  const i = await env.db.one("SELECT * FROM app_installations WHERE id=?", [
    installationId,
  ]);
  const operation = await env.db.one(
    "SELECT * FROM app_operations WHERE id=?",
    [first.data.id],
  );
  assert.equal(i.state, "ready", JSON.stringify(operation));
  const bootstrap = await env.call(owner(), `/teams/${env.teams[0]}/bootstrap`);
  assert(
    bootstrap.data.modules.some(
      (m: any) => m.id === "studio.notes" && m.version === "1.0.0",
    ),
  );
});
test("应用入口不接收平台 Cookie，业务写入和非空卸载阻断真实执行", async () => {
  try {
    const opened = await env.call(
      owner(),
      `/teams/${env.teams[0]}/apps/studio.notes/open`,
      {},
    );
    assert.equal(opened.status, 200, JSON.stringify(opened.data));
    const app = new URL(opened.data.origin),
      target = `http://127.0.0.1:${app.port}/api/notes/v1/teams/${env.teams[0]}/notes`;
    const headers = {
      Host: app.host,
      Authorization: "Bearer " + opened.data.token,
      "Content-Type": "application/json",
    };
    const response = await appFetch(target, {
      method: "POST",
      headers,
      body: JSON.stringify({ content: "独立应用实际写入" }),
    });
    assert.equal(response.status, 200, await response.text());
    const records = await appFetch(target, { headers });
    assert.equal(
      ((await records.json()) as any).notes[0].content,
      "独立应用实际写入",
    );
    const forged = await appFetch(target, {
      headers: { Host: app.host, Cookie: owner() },
    });
    assert.equal(forged.status, 401);
    const i = await env.db.one(
      "SELECT revision FROM app_installations WHERE id=?",
      [installationId],
    );
    const result = await env.call(
      owner(),
      `/teams/${env.teams[0]}/installations/${installationId}/uninstall`,
      { request_key: randomUUID() },
      "POST",
      { "If-Match": String(i.revision) },
    );
    assert.equal(result.status, 202);
    await env.drain();
    const op = await env.db.one("SELECT * FROM app_operations WHERE id=?", [
      result.data.id,
    ]);
    assert.equal(op.status, "failed");
    assert.match(op.error, /仍有 1 条数据/);
    assert.equal(
      (
        await env.db.one("SELECT state FROM app_installations WHERE id=?", [
          installationId,
        ])
      ).state,
      "ready",
    );
  } catch (e) {
    console.error(e);
    throw e;
  }
});
test("私有应用公开发布经过统一审核，官方标识不绕过流程", async () => {
  assert.equal(
    (await env.call(owner(), base() + `/releases/${releaseId}/submit`, {}))
      .status,
    200,
  );
  assert.equal(
    (
      await env.call(
        owner(),
        `/operations/marketplace/releases/${releaseId}/review`,
        {
          decision: "approve",
          reason: "团队账号不得审核自己的公开应用",
          approve_extensions: false,
        },
      )
    ).status,
    403,
  );
  const pending = await env.call(
    env.cookies[1],
    `/teams/${env.teams[1]}/marketplace`,
  );
  assert.equal(pending.data.releases.length, 0);
  const publisher = await env.db.one(
    "SELECT id FROM app_publishers WHERE namespace='studio'",
  );
  const label = await env.call(
    env.cookies[2],
    `/operations/marketplace/publishers/${publisher.id}`,
    { official: true, suspended: false, reason: "验证官方仅为身份标签" },
    "PATCH",
  );
  assert.equal(label.status, 200, JSON.stringify(label.data));
  assert.equal(
    (await env.call(env.cookies[1], `/teams/${env.teams[1]}/marketplace`)).data
      .releases.length,
    0,
  );
  const reviewed = await env.call(
    env.cookies[2],
    `/operations/marketplace/releases/${releaseId}/review`,
    {
      decision: "approve",
      reason: "独立源码、签名、沙箱与业务写入均已核验",
      approve_extensions: false,
    },
  );
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.data));
  const catalog = await env.call(
    env.cookies[1],
    `/teams/${env.teams[1]}/marketplace`,
  );
  assert.equal(catalog.data.releases.length, 1);
  assert.equal(catalog.data.releases[0].official, 1);
});
let otherInstallationId: string;
test("另一团队从公开市场安装同一版本，实际数据库及业务完全隔离", async () => {
  const result = await env.call(
    env.cookies[1],
    `/teams/${env.teams[1]}/marketplace/install`,
    {
      request_key: randomUUID(),
      release_id: releaseId,
      initial_role: "member",
      acknowledge_changes: true,
    },
  );
  assert.equal(result.status, 202);
  otherInstallationId = result.data.installation_id;
  await env.drain();
  const a = await env.db.one("SELECT * FROM app_installations WHERE id=?", [
      installationId,
    ]),
    b = await env.db.one("SELECT * FROM app_installations WHERE id=?", [
      otherInstallationId,
    ]);
  assert.equal(b.state, "ready");
  assert.notEqual(a.runtime.database, b.runtime.database);
  const opened = await env.call(
    env.cookies[1],
    `/teams/${env.teams[1]}/apps/studio.notes/open`,
    {},
  );
  assert.equal(opened.status, 200);
  const app = new URL(opened.data.origin),
    target = `http://127.0.0.1:${app.port}/api/notes/v1/teams/${env.teams[1]}/notes`;
  const response = await appFetch(target, {
    headers: { Host: app.host, Authorization: "Bearer " + opened.data.token },
  });
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as any).notes.length, 0);
  const stolen = await appFetch(target.replace(env.teams[1], env.teams[0]), {
    headers: { Host: app.host, Authorization: "Bearer " + opened.data.token },
  });
  assert.equal(stolen.status, 403);
});
let nextReleaseId: string;
test("更新发布包无法覆盖旧版本，新版只出现在发布团队私有空间", async () => {
  const manifest = JSON.parse(
    await readFile(path.join(appDirectory, "app.json"), "utf8"),
  );
  manifest.version = "1.1.0";
  manifest.release_notes = "新增备注字段，保留原记录";
  manifest.database.migrations = [
    { from: "1.0.0", file: "migrations/1.0.0.sql" },
  ];
  await writeFile(
    path.join(appDirectory, "app.json"),
    JSON.stringify(manifest),
  );
  const source = await readFile(path.join(appDirectory, "server.cjs"), "utf8");
  await writeFile(
    path.join(appDirectory, "server.cjs"),
    source.replace("version:'1.0.0'", "version:'1.1.0'"),
  );
  await mkdir(path.join(appDirectory, "release/migrations"), {
    recursive: true,
  });
  await writeFile(
    path.join(appDirectory, "release/migrations/1.0.0.sql"),
    "ALTER TABLE notes ADD COLUMN tag VARCHAR(40) NOT NULL DEFAULT '';\n",
  );
  await bundleBackend(
    path.join(appDirectory, "server.cjs"),
    path.join(appDirectory, "release/server.cjs"),
  );
  const output = path.join(env.output, "notes-1.1.oa-app");
  await packageApplication(appDirectory, privateKey, keyId, output);
  const upload = async () => {
    const form = new FormData();
    form.set("package", new Blob([await readFile(output)]), "notes.oa-app");
    return env.call(owner(), base() + "/releases", form);
  };
  const result = await upload();
  assert.equal(result.status, 201, JSON.stringify(result.data));
  nextReleaseId = result.data.id;
  assert.equal((await upload()).status, 409);
  await env.drain();
  assert.equal(
    (
      await env.db.one("SELECT validation FROM app_releases WHERE id=?", [
        nextReleaseId,
      ])
    ).validation,
    "passed",
  );
  const other = await env.call(
    env.cookies[1],
    `/teams/${env.teams[1]}/marketplace`,
  );
  assert.deepEqual(
    other.data.releases.map((r: any) => r.version),
    ["1.0.0"],
  );
});
test("团队独立更新真实数据副本，另一团队继续运行旧版本，旧令牌即时失效", async () => {
  const old = await env.call(
    owner(),
    `/teams/${env.teams[0]}/apps/studio.notes/open`,
    {},
  );
  const before = await env.db.one(
    "SELECT * FROM app_installations WHERE id=?",
    [installationId],
  );
  const result = await env.call(
    owner(),
    `/teams/${env.teams[0]}/installations/${installationId}/update`,
    {
      request_key: randomUUID(),
      release_id: nextReleaseId,
      acknowledge_changes: true,
    },
    "POST",
    { "If-Match": String(before.revision) },
  );
  assert.equal(result.status, 202);
  await env.drain();
  const op = await env.db.one("SELECT * FROM app_operations WHERE id=?", [
    result.data.id,
  ]);
  assert.equal(op.status, "succeeded", JSON.stringify(op));
  const after = await env.db.one("SELECT * FROM app_installations WHERE id=?", [
      installationId,
    ]),
    other = await env.db.one("SELECT * FROM app_installations WHERE id=?", [
      otherInstallationId,
    ]);
  assert.equal(after.release_id, nextReleaseId);
  assert.equal(other.release_id, releaseId);
  assert.notEqual(after.runtime.database, before.runtime.database);
  const oldURL = new URL(old.data.origin);
  assert.equal(
    (
      await appFetch(
        `http://127.0.0.1:${oldURL.port}/api/notes/v1/teams/${env.teams[0]}/notes`,
        {
          headers: {
            Host: oldURL.host,
            Authorization: "Bearer " + old.data.token,
          },
        },
      )
    ).status,
    409,
  );
  const opened = await env.call(
      owner(),
      `/teams/${env.teams[0]}/apps/studio.notes/open`,
      {},
    ),
    url = new URL(opened.data.origin);
  const records = await appFetch(
    `http://127.0.0.1:${url.port}/api/notes/v1/teams/${env.teams[0]}/notes`,
    {
      headers: { Host: url.host, Authorization: "Bearer " + opened.data.token },
    },
  );
  assert.equal(records.status, 200);
  assert.equal(
    ((await records.json()) as any).notes[0].content,
    "独立应用实际写入",
  );
});
test("单独清空后业务保持暂停，再卸载并撤销所有旧授权，其他团队不受影响", async () => {
  const i = await env.db.one("SELECT * FROM app_installations WHERE id=?", [
      installationId,
    ]),
    team = await env.db.one("SELECT code FROM teams WHERE id=?", [
      env.teams[0],
    ]);
  assert.equal(
    (
      await env.call(
        owner(),
        `/teams/${env.teams[0]}/installations/${installationId}/clear`,
        { request_key: randomUUID(), confirmation: "wrong" },
        "POST",
        { "If-Match": String(i.revision) },
      )
    ).status,
    400,
  );
  let result = await env.call(
    owner(),
    `/teams/${env.teams[0]}/installations/${installationId}/clear`,
    { request_key: randomUUID(), confirmation: team.code + "/团队记事" },
    "POST",
    { "If-Match": String(i.revision) },
  );
  assert.equal(result.status, 202);
  await env.drain();
  const cleared = await env.db.one(
      "SELECT * FROM app_installations WHERE id=?",
      [installationId],
    ),
    op = await env.db.one("SELECT * FROM app_operations WHERE id=?", [
      result.data.id,
    ]);
  assert.equal(cleared.state, "cleared", JSON.stringify(op));
  assert.equal(
    (
      await env.call(
        owner(),
        `/teams/${env.teams[0]}/apps/studio.notes/open`,
        {},
      )
    ).status,
    409,
  );
  result = await env.call(
    owner(),
    `/teams/${env.teams[0]}/installations/${installationId}/uninstall`,
    { request_key: randomUUID() },
    "POST",
    { "If-Match": String(cleared.revision) },
  );
  assert.equal(result.status, 202);
  await env.drain();
  assert.equal(
    (
      await env.db.one("SELECT state FROM app_installations WHERE id=?", [
        installationId,
      ])
    ).state,
    "removed",
  );
  assert.equal(
    (
      await env.db.rows(
        "SELECT * FROM team_module_grants WHERE installation_id=?",
        [installationId],
      )
    ).length,
    0,
  );
  const bootstrap = await env.call(owner(), `/teams/${env.teams[0]}/bootstrap`);
  assert.deepEqual(
    bootstrap.data.modules.map((m: any) => m.id),
    ["marketplace", "team"],
  );
  assert.equal(
    (
      await env.db.one("SELECT state FROM app_installations WHERE id=?", [
        otherInstallationId,
      ])
    ).state,
    "ready",
  );
});

test("安装执行器在四个切换阶段中断后恢复同一任务，不重复授权或留下半个安装", async () => {
  for (const phase of ["preparing", "migrating", "starting", "publishing"]) {
    const result = await env.call(owner(), base() + "/install", {
      request_key: randomUUID(),
      release_id: nextReleaseId,
      initial_role: "member",
      acknowledge_changes: true,
    });
    assert.equal(result.status, 202);
    process.env.OA_APP_TEST_CRASH_PHASE = phase;
    try {
      await assert.rejects(env.worker.tick(), /injected crash/);
    } finally {
      delete process.env.OA_APP_TEST_CRASH_PHASE;
    }
    assert.equal(
      (
        await env.db.one("SELECT status FROM app_operations WHERE id=?", [
          result.data.id,
        ])
      ).status,
      "running",
    );
    await env.restartWorker();
    await env.drain();
    const installed = await env.db.one(
      "SELECT * FROM app_installations WHERE id=?",
      [result.data.installation_id],
    );
    assert.equal(installed.state, "ready", phase);
    assert.equal(
      (
        await env.db.rows(
          "SELECT * FROM team_module_grants WHERE installation_id=?",
          [installed.id],
        )
      ).length,
      1,
    );
    assert.equal(
      (
        await env.call(
          owner(),
          `/teams/${env.teams[0]}/installations/${installed.id}/uninstall`,
          { request_key: randomUUID() },
          "POST",
          { "If-Match": String(installed.revision) },
        )
      ).status,
      202,
    );
    await env.drain();
    assert.equal(
      (
        await env.db.one("SELECT state FROM app_installations WHERE id=?", [
          installed.id,
        ])
      ).state,
      "removed",
    );
  }
});

test("安装管理并发版本保护、幂等冲突和旧任务不可重试", async () => {
  const result = await env.call(owner(), base() + "/install", {
    request_key: randomUUID(),
    release_id: nextReleaseId,
    initial_role: "member",
    acknowledge_changes: true,
  });
  await env.drain();
  installationId = result.data.installation_id;
  const route = `/teams/${env.teams[0]}/installations/${installationId}/inspect`,
    request = { request_key: randomUUID() };
  assert.equal((await env.call(owner(), route, request)).status, 428);
  assert.equal(
    (await env.call(owner(), route, request, "POST", { "If-Match": "-1" }))
      .status,
    409,
  );
  const i = await env.db.one("SELECT * FROM app_installations WHERE id=?", [
    installationId,
  ]);
  const parallel = await Promise.all([
    env.call(owner(), route, request, "POST", {
      "If-Match": String(i.revision),
    }),
    env.call(owner(), route, { request_key: randomUUID() }, "POST", {
      "If-Match": String(i.revision),
    }),
  ]);
  assert.deepEqual(parallel.map((r) => r.status).sort(), [202, 409]);
  const first = parallel.find((r) => r.status === 202)!;
  await env.drain();
  assert.equal(
    (
      await env.call(owner(), route, request, "POST", {
        "If-Match": String(i.revision),
      })
    ).status,
    202,
  );
  assert.equal(
    (
      await env.call(
        owner(),
        route.replace("/inspect", "/uninstall"),
        request,
        "POST",
        { "If-Match": String(i.revision) },
      )
    ).status,
    409,
  );
  assert.equal(
    (
      await env.call(
        owner(),
        `/teams/${env.teams[0]}/app-operations/${first.data.id}/retry`,
        {},
      )
    ).status,
    409,
  );
});

test("真实迁移失败保留原始数据和旧版本，可继续使用，不影响其他团队", async () => {
  const opened = await env.call(
      owner(),
      `/teams/${env.teams[0]}/apps/studio.notes/open`,
      {},
    ),
    url = new URL(opened.data.origin);
  let response = await appFetch(
    `http://127.0.0.1:${url.port}/api/notes/v1/teams/${env.teams[0]}/notes`,
    {
      headers: {
        Host: url.host,
        Authorization: "Bearer " + opened.data.token,
        "Content-Type": "application/json",
      },
      method: "POST",
      body: JSON.stringify({ content: "迁移失败必须保留" }),
    },
  );
  assert.equal(response.status, 200);
  const manifest = JSON.parse(
    await readFile(path.join(appDirectory, "app.json"), "utf8"),
  );
  manifest.version = "1.2.0";
  manifest.database.migrations = [
    { from: "1.1.0", file: "migrations/1.1.0.sql" },
  ];
  await writeFile(
    path.join(appDirectory, "app.json"),
    JSON.stringify(manifest),
  );
  await writeFile(
    path.join(appDirectory, "release/migrations/1.1.0.sql"),
    "ALTER TABLE missing_table ADD COLUMN will_fail INT;",
  );
  const source = await readFile(path.join(appDirectory, "server.cjs"), "utf8");
  await writeFile(
    path.join(appDirectory, "server.cjs"),
    source.replace("version:'1.1.0'", "version:'1.2.0'"),
  );
  await bundleBackend(
    path.join(appDirectory, "server.cjs"),
    path.join(appDirectory, "release/server.cjs"),
  );
  const file = path.join(env.output, "bad-migration.oa-app");
  await packageApplication(appDirectory, privateKey, keyId, file);
  const data = new FormData();
  data.set("package", new Blob([await readFile(file)]), "notes.oa-app");
  const uploaded = await env.call(owner(), base() + "/releases", data);
  assert.equal(uploaded.status, 201);
  await env.drain();
  const i = await env.db.one("SELECT * FROM app_installations WHERE id=?", [
    installationId,
  ]);
  const result = await env.call(
    owner(),
    `/teams/${env.teams[0]}/installations/${installationId}/update`,
    {
      request_key: randomUUID(),
      release_id: uploaded.data.id,
      acknowledge_changes: true,
    },
    "POST",
    { "If-Match": String(i.revision) },
  );
  await env.drain();
  const operation = await env.db.one(
    "SELECT * FROM app_operations WHERE id=?",
    [result.data.id],
  );
  assert.equal(operation.status, "failed");
  const current = await env.db.one(
    "SELECT * FROM app_installations WHERE id=?",
    [installationId],
  );
  assert.equal(current.state, "ready");
  assert.equal(current.release_id, nextReleaseId);
  assert.equal(current.runtime.database, i.runtime.database);
  const restored = await env.call(
      owner(),
      `/teams/${env.teams[0]}/apps/studio.notes/open`,
      {},
    ),
    active = new URL(restored.data.origin);
  response = await appFetch(
    `http://127.0.0.1:${active.port}/api/notes/v1/teams/${env.teams[0]}/notes`,
    {
      headers: {
        Host: active.host,
        Authorization: "Bearer " + restored.data.token,
      },
    },
  );
  assert.equal(
    ((await response.json()) as any).notes[0].content,
    "迁移失败必须保留",
  );
});

test("更新岗位必须显式映射，能力变化需要确认，映射后立即使用新岗位", async () => {
  const manifest = JSON.parse(
    await readFile(path.join(appDirectory, "app.json"), "utf8"),
  );
  manifest.version = "1.3.0";
  manifest.roles = {
    editor: {
      name: "记录员",
      description: "维护记录",
      permissions: ["read", "write"],
    },
  };
  manifest.default_role = "editor";
  manifest.capabilities = ["directory"];
  manifest.database.migrations = [
    { from: "1.1.0", file: "migrations/role-change.sql" },
  ];
  await writeFile(
    path.join(appDirectory, "app.json"),
    JSON.stringify(manifest),
  );
  await writeFile(
    path.join(appDirectory, "release/migrations/role-change.sql"),
    "CREATE TABLE app_preferences (id INT PRIMARY KEY, label VARCHAR(80));",
  );
  const source = await readFile(path.join(appDirectory, "server.cjs"), "utf8");
  await writeFile(
    path.join(appDirectory, "server.cjs"),
    source.replace("version:'1.2.0'", "version:'1.3.0'"),
  );
  await bundleBackend(
    path.join(appDirectory, "server.cjs"),
    path.join(appDirectory, "release/server.cjs"),
  );
  const file = path.join(env.output, "roles.oa-app");
  await packageApplication(appDirectory, privateKey, keyId, file);
  const form = new FormData();
  form.set("package", new Blob([await readFile(file)]), "roles.oa-app");
  const uploaded = await env.call(owner(), base() + "/releases", form);
  assert.equal(uploaded.status, 201);
  await env.drain();
  const i = await env.db.one("SELECT * FROM app_installations WHERE id=?", [
      installationId,
    ]),
    route = `/teams/${env.teams[0]}/installations/${installationId}/update`,
    headers = { "If-Match": String(i.revision) };
  assert.equal(
    (
      await env.call(
        owner(),
        route,
        {
          request_key: randomUUID(),
          release_id: uploaded.data.id,
          role_mapping: { member: "editor" },
        },
        "POST",
        headers,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await env.call(
        owner(),
        route,
        {
          request_key: randomUUID(),
          release_id: uploaded.data.id,
          acknowledge_changes: true,
        },
        "POST",
        headers,
      )
    ).status,
    400,
  );
  const result = await env.call(
    owner(),
    route,
    {
      request_key: randomUUID(),
      release_id: uploaded.data.id,
      acknowledge_changes: true,
      role_mapping: { member: "editor" },
    },
    "POST",
    headers,
  );
  assert.equal(result.status, 202);
  await env.drain();
  assert.equal(
    (
      await env.db.one("SELECT status FROM app_operations WHERE id=?", [
        result.data.id,
      ])
    ).status,
    "succeeded",
  );
  assert.equal(
    (
      await env.db.one(
        "SELECT role FROM team_module_grants WHERE installation_id=? AND user_id=?",
        [installationId, env.users[0].id],
      )
    ).role,
    "editor",
  );
  const info = await env.call(owner(), `/teams/${env.teams[0]}/bootstrap`),
    app = info.data.modules.find((m: any) => m.id === "studio.notes");
  assert.equal(app.version, "1.3.0");
  assert.deepEqual(Object.keys(app.roles), ["editor"]);
  const other = await env.call(
    env.cookies[1],
    `/teams/${env.teams[1]}/bootstrap`,
  );
  assert.deepEqual(
    Object.keys(
      other.data.modules.find((m: any) => m.id === "studio.notes").roles,
    ),
    ["member"],
  );
});
test("撤回公开使市场与新安装消失，原团队安装继续运行；撤销公钥只禁止新签名上传", async () => {
  assert.equal(
    (await env.call(owner(), base() + `/releases/${releaseId}/withdraw`, {}))
      .status,
    200,
  );
  const catalog = await env.call(
    env.cookies[1],
    `/teams/${env.teams[1]}/marketplace`,
  );
  assert(!catalog.data.releases.some((r: any) => r.id === releaseId));
  assert.equal(
    (
      await env.call(
        env.cookies[1],
        `/teams/${env.teams[1]}/apps/studio.notes/open`,
        {},
      )
    ).status,
    200,
  );
  assert.equal(
    (await env.call(owner(), base() + "/keys/" + keyId, {}, "DELETE")).status,
    200,
  );
  const manifest = JSON.parse(
    await readFile(path.join(appDirectory, "app.json"), "utf8"),
  );
  manifest.version = "1.4.0";
  await writeFile(
    path.join(appDirectory, "app.json"),
    JSON.stringify(manifest),
  );
  const file = path.join(env.output, "revoked-key.oa-app");
  await packageApplication(appDirectory, privateKey, keyId, file);
  const form = new FormData();
  form.set("package", new Blob([await readFile(file)]), "revoked.oa-app");
  assert.equal(
    (await env.call(owner(), base() + "/releases", form)).status,
    403,
  );
  assert.equal(
    (
      await env.call(
        owner(),
        `/teams/${env.teams[0]}/apps/studio.notes/open`,
        {},
      )
    ).status,
    200,
  );
});
