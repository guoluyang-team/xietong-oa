import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { marketplaceEnvironment } from "./marketplace-environment.ts";
import { installationFetch } from "./marketplace-apps.ts";
import {
  createApplication,
  bundleBackend,
  packageApplication,
} from "../packages/app-sdk/cli.ts";

test("实际应用沙箱阻止宿主文件、外网、平台数据库、DDL、伪造身份和未声明文件能力", async () => {
  const env = await marketplaceEnvironment(),
    [owner, , ops] = env.cookies,
    [team] = env.teams,
    base = `/teams/${team}/marketplace`;
  try {
    await env.call(owner, base + "/publisher", {
      namespace: "sandbox",
      name: "边界验证发布方",
    });
    const keys = generateKeyPairSync("ed25519"),
      kid = (
        await env.call(owner, base + "/keys", {
          name: "测试公钥",
          public_key: keys.publicKey
            .export({ type: "spki", format: "pem" })
            .toString(),
        })
      ).data.id;
    const source = path.join(env.output, "security-source");
    await createApplication(source, "sandbox.notes");
    const sqlDatabase = process.env.OA_PLATFORM_DB_NAME,
      hostFile = path.resolve(".env");
    const code = `const http=require('node:http'),fs=require('node:fs/promises'),net=require('node:net'),cp=require('node:child_process');const mysql=require(${JSON.stringify(path.resolve("node_modules/mysql2/promise.js"))}),{authPlugins}=require(${JSON.stringify(path.resolve("node_modules/mysql2/index.js"))});const db=mysql.createPool({socketPath:process.env.MYSQL_SOCKET,authPlugins:{caching_sha2_password:authPlugins.caching_sha2_password({overrideIsSecure:false})},user:process.env.OA_NOTES_DB_USER,password:process.env.OA_NOTES_DB_PASSWORD,database:process.env.OA_NOTES_DB_NAME,connectionLimit:2});
 const blocked=async fn=>{try{await fn();return false;}catch{return true;}};
 exports.app=http.createServer(async(req,res)=>{res.setHeader('Content-Type','application/json');if(req.url==='/health'){res.end('{"ok":true,"version":"1.0.0"}');return;}
 const result={host_file:await blocked(()=>fs.readFile(${JSON.stringify(hostFile)})),package_write:await blocked(()=>fs.writeFile(__dirname+'/escape.txt','x')),platform_db:await blocked(()=>db.query('SELECT * FROM ${sqlDatabase}.users')),ddl:await blocked(()=>db.query('CREATE TABLE forbidden(id INT)')),gate_write:await blocked(()=>db.query('UPDATE module_lifecycle SET enabled=0')),environment:!process.env.OA_PLATFORM_DB_PASSWORD&&!process.env.OA_APP_WORKER_KEY&&!process.env.MYSQL_ROOT_PASSWORD};
 result.network=await new Promise(resolve=>{const s=net.connect({host:'127.0.0.1',port:3307});s.once('connect',()=>{s.destroy();resolve(false)});s.once('error',()=>resolve(true));s.setTimeout(500,()=>{s.destroy();resolve(true)});});
 result.shell=await new Promise(resolve=>{try{cp.execFile('/bin/sh',['-c','true'],e=>resolve(!!e));}catch{resolve(true);}});
 result.file_capability=await new Promise(resolve=>{const r=http.request({socketPath:process.env.OA_APP_BROKER_SOCKET,path:'/objects?key=notes/teams/'+process.env.OA_APP_TEAM_ID+'/a',method:'PUT',headers:{'x-oa-runtime-key':process.env.OA_APP_RUNTIME_KEY}},r=>{r.resume();resolve(r.statusCode===403)});r.end('a');});
 res.end(JSON.stringify(result));});`;
    await writeFile(path.join(source, "server.cjs"), code);
    await bundleBackend(
      path.join(source, "server.cjs"),
      path.join(source, "release/server.cjs"),
    );
    const file = path.join(env.output, "sandbox.oa-app");
    await packageApplication(
      source,
      keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      kid,
      file,
    );
    const form = new FormData();
    form.set("package", new Blob([await readFile(file)]), "sandbox.oa-app");
    const upload = await env.call(owner, base + "/releases", form);
    assert.equal(upload.status, 201);
    await env.drain();
    const installed = await env.call(owner, base + "/install", {
      request_key: randomUUID(),
      release_id: upload.data.id,
      initial_role: "member",
      acknowledge_changes: true,
    });
    assert.equal(installed.status, 202);
    await env.drain();
    const opened = await env.call(
      owner,
      `/teams/${team}/apps/sandbox.notes/open`,
      {},
    );
    assert.equal(opened.status, 200);
    const route = `/api/notes/v1/teams/${team}/probe`,
      response = await installationFetch(
        opened.data.origin,
        route,
        opened.data.token,
      );
    if (response.status !== 200) {
      const { resourceRead } =
        await import("../packages/app-worker/resources.ts");
      const i = await env.db.one(
        "SELECT runtime FROM app_installations WHERE id=?",
        [installed.data.installation_id],
      );
      const r = await resourceRead(i.runtime.id);
      await writeFile(
        ".runtime/sandbox-runtime-error.log",
        await readFile(path.join(r.directory, "runtime.log")),
      );
    }
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.ok(Object.keys(result).length >= 9);
    for (const [name, value] of Object.entries(result))
      assert.equal(value, true, name);
    assert.equal(
      (
        await installationFetch(
          opened.data.origin,
          "/internal/telemetry",
          opened.data.token,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await installationFetch(opened.data.origin, route, opened.data.token, {
          method: "POST",
          headers: { Origin: "https://unrelated.example" },
        })
      ).status,
      403,
    );
    await env.db.run("DELETE FROM team_module_grants WHERE installation_id=?", [
      installed.data.installation_id,
    ]);
    assert.equal(
      (await installationFetch(opened.data.origin, route, opened.data.token))
        .status,
      403,
    );
    await env.db.run(
      "INSERT INTO team_module_grants(team_id,user_id,module_id,installation_id,role) VALUES(?,?,'sandbox.notes',?,'member')",
      [team, env.users[0].id, installed.data.installation_id],
    );
    assert.equal(
      (
        await env.call(
          ops,
          `/operations/marketplace/releases/${upload.data.id}/quarantine`,
          { quarantined: true, reason: "实际隔离边界验收" },
        )
      ).status,
      200,
    );
    assert.equal(
      (await installationFetch(opened.data.origin, route, opened.data.token))
        .status,
      409,
    );
    assert.equal(
      (await env.call(owner, `/teams/${team}/apps/sandbox.notes/open`, {}))
        .status,
      409,
    );
  } finally {
    await env.close();
  }
});
