import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { packageRepositoryApp } from "../scripts/oa-market-package.ts";
import { createDatabase } from "../packages/server/db.ts";
import { envName } from "../packages/contracts/modules.ts";
import { resourceRead } from "../packages/app-worker/resources.ts";
import type { marketplaceEnvironment } from "./marketplace-environment.ts";

type Environment = Awaited<ReturnType<typeof marketplaceEnvironment>>;
/** HTTP transport only: the edge still validates the real installation token and team on every request. */
export async function installationFetch(
  origin: string,
  route: string,
  token: string,
  options: RequestInit = {},
) {
  const request = new Request("http://localhost" + route, options),
    body = options.body ? Buffer.from(await request.arrayBuffer()) : undefined;
  const url = new URL(origin),
    headers = Object.fromEntries(request.headers);
  delete headers.cookie;
  headers.host = url.host;
  headers.authorization = "Bearer " + token;
  if (body) headers["content-length"] = String(body.length);
  return new Promise<Response>((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: route,
        method: request.method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("error", reject);
        res.on("end", () =>
          resolve(
            new Response(
              [204, 304].includes(res.statusCode!)
                ? null
                : Buffer.concat(chunks),
              {
                status: res.statusCode,
                headers: new Headers(
                  Object.entries(res.headers).filter(
                    (v): v is [string, string] => typeof v[1] === "string",
                  ),
                ),
              },
            ),
          ),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
export async function repositoryMarket(env: Environment, names: string[]) {
  const publisherTeam = env.teams[0],
    owner = env.cookies[0],
    namespace = "sample";
  const base = `/teams/${publisherTeam}/marketplace`;
  let r = await env.call(owner, base + "/publisher", {
    namespace,
    name: "示例应用开发团队",
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const keys = generateKeyPairSync("ed25519"),
    privateKey = keys.privateKey
      .export({ type: "pkcs8", format: "pem" })
      .toString();
  r = await env.call(owner, base + "/keys", {
    name: "集成验收签名",
    public_key: keys.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
  });
  assert.equal(r.status, 201);
  const key = r.data.id;
  const releases: Record<string, string> = {};
  for (const name of names) {
    const file = await packageRepositoryApp(name, namespace, key, privateKey),
      data = new FormData();
    data.set("package", new Blob([await readFile(file)]), name + ".oa-app");
    r = await env.call(owner, base + "/releases", data);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    releases[name] = r.data.id;
  }
  await env.drain();
  for (const [name, id] of Object.entries(releases)) {
    const checked = await env.db.one("SELECT * FROM app_releases WHERE id=?", [
      id,
    ]);
    assert.equal(
      checked.validation,
      "passed",
      `${name}: ${JSON.stringify(checked.validation_report)}`,
    );
    assert.equal(
      (await env.call(owner, base + `/releases/${id}/submit`, {})).status,
      200,
    );
    r = await env.call(
      env.cookies[2],
      `/operations/marketplace/releases/${id}/review`,
      {
        decision: "approve",
        reason: "隔离测试环境的源代码、签名、实际健康检查与扩展能力验收",
        approve_extensions: true,
      },
    );
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  const connections = new Map<string, ReturnType<typeof createDatabase>>();
  async function install(
    team: string,
    cookie: string,
    name: string,
    role = "admin",
  ) {
    const r = await env.call(cookie, `/teams/${team}/marketplace/install`, {
      request_key: randomUUID(),
      release_id: releases[name],
      initial_role: role,
      acknowledge_changes: true,
    });
    assert.equal(r.status, 202, JSON.stringify(r.data));
    await env.drain();
    const installed = await env.db.one(
      "SELECT * FROM app_installations WHERE id=?",
      [r.data.installation_id],
    );
    assert.equal(
      installed.state,
      "ready",
      JSON.stringify(
        await env.db.one("SELECT * FROM app_operations WHERE id=?", [
          r.data.id,
        ]),
      ),
    );
    return installed;
  }
  async function database(name: string, team: string) {
    const i = await env.db.one(
      "SELECT runtime FROM app_installations WHERE team_id=? AND app_id=? AND state<>'removed'",
      [team, namespace + "." + name],
    );
    assert(i?.runtime);
    const r = await resourceRead(i.runtime.id);
    if (connections.has(r.id)) return connections.get(r.id)!;
    const prefix = "OA_" + envName(name) + "_DB_",
      prior = { ...process.env };
    Object.assign(process.env, {
      [prefix + "NAME"]: r.database,
      [prefix + "USER"]: r.user,
      [prefix + "PASSWORD"]: r.password,
    });
    const db = createDatabase(name);
    for (const k of [prefix + "NAME", prefix + "USER", prefix + "PASSWORD"])
      if (prior[k] === undefined) delete process.env[k];
      else process.env[k] = prior[k];
    connections.set(r.id, db);
    return db;
  }
  async function request(
    cookie: string,
    name: string,
    team: string,
    route: string,
    options: RequestInit = {},
    extension?: string,
  ) {
    let opened;
    if (extension) {
      const i = await env.db.one(
        "SELECT id FROM app_installations WHERE team_id=? AND app_id=? AND state<>'removed'",
        [team, namespace + "." + name],
      );
      if (!i)
        return new Response(JSON.stringify({ error: "未安装" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      opened = await env.call(
        cookie,
        `/app-extensions/${namespace}.${name}/${extension}/installations/${i.id}/open`,
        {},
      );
    } else
      opened = await env.call(
        cookie,
        `/teams/${team}/apps/${namespace}.${name}/open`,
        {},
      );
    if (opened.status !== 200)
      return new Response(JSON.stringify(opened.data), {
        status: opened.status,
        headers: { "Content-Type": "application/json" },
      });
    return installationFetch(
      opened.data.origin,
      `/api/${name}/v1${extension ? "/" + extension : "/teams/" + team}${route}`,
      opened.data.token,
      options,
    );
  }
  async function close() {
    for (const db of connections.values()) await db.pool.end();
  }
  return { namespace, releases, install, database, request, close };
}
