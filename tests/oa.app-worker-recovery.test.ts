import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { marketplaceEnvironment } from "./marketplace-environment.ts";
import {
  bundleBackend,
  createApplication,
  packageApplication,
} from "../packages/app-sdk/cli.ts";
import { workerRoot } from "../packages/server/app-storage.ts";

let env: Awaited<ReturnType<typeof marketplaceEnvironment>>;
let privateKey: string, keyId: string;
const base = () => `/teams/${env.teams[0]}/marketplace`;
before(async () => {
  env = await marketplaceEnvironment();
  const owner = env.cookies[0];
  await env.call(owner, base() + "/publisher", {
    namespace: "harden",
    name: "执行器加固验证",
  });
  const keys = generateKeyPairSync("ed25519");
  privateKey = keys.privateKey
    .export({ type: "pkcs8", format: "pem" })
    .toString();
  keyId = (
    await env.call(owner, base() + "/keys", {
      name: "测试公钥",
      public_key: keys.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
    })
  ).data.id;
});
after(async () => {
  if (env) await env.close();
});
async function upload(name: string, server: string, version = "1.0.0") {
  const source = path.join(env.output, name);
  await createApplication(source, "harden." + name);
  const app = JSON.parse(await readFile(path.join(source, "app.json"), "utf8"));
  app.version = version;
  await writeFile(path.join(source, "app.json"), JSON.stringify(app));
  await writeFile(path.join(source, "server.cjs"), server);
  await bundleBackend(
    path.join(source, "server.cjs"),
    path.join(source, "release/server.cjs"),
  );
  const file = path.join(env.output, name + ".oa-app");
  await packageApplication(source, privateKey, keyId, file);
  const form = new FormData();
  form.set("package", new Blob([await readFile(file)]), name + ".oa-app");
  return env.call(env.cookies[0], base() + "/releases", form);
}
const resources = () => path.join(workerRoot(), "resources");
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

test("执行器：缺少 resource.json 的资源目录不会让执行器停止，并被回收", async () => {
  // Left behind by an interrupted preparation: directory without resource.json.
  const orphan = path.join(resources(), randomUUID());
  await mkdir(path.join(orphan, "package"), { recursive: true });
  await writeFile(path.join(orphan, "package", "x"), "x");
  (env.worker as any).lastCleanup = 0;
  await env.worker.tick();
  assert.equal(await exists(orphan), false);
  // Uninstall/clear path walks the same directories.
  const another = path.join(resources(), randomUUID());
  await mkdir(another, { recursive: true });
  await env.worker.removeUnreferenced(randomUUID());
  assert.equal(await exists(another), true);
  (env.worker as any).lastCleanup = 0;
  await env.worker.tick();
  assert.equal(await exists(another), false);
});

test("执行器：发布检查失败后删除检查用的资源目录", async () => {
  // The backend fails while loading, so the sandbox check fails at once.
  const server = `throw Error("启动失败");`;
  const result = await upload("crash", server);
  assert.equal(result.status, 201, JSON.stringify(result.data));
  await env.drain();
  const release = await env.db.one(
    "SELECT validation FROM app_releases WHERE id=?",
    [result.data.id],
  );
  assert.equal(release.validation, "failed");
  assert.equal(await exists(path.join(resources(), result.data.id)), false);
});

test("执行器：健康接口无尽输出或缓慢输出时，发布检查在限定时间内失败", async () => {
  const endless = `exports.app=require('node:http').createServer((q,s)=>{s.writeHead(200);const c=Buffer.alloc(65536,32);const t=setInterval(()=>s.write(c),1);s.on('close',()=>clearInterval(t));});`;
  const slow = `exports.app=require('node:http').createServer((q,s)=>{s.writeHead(200);const t=setInterval(()=>s.write(' '),500);s.on('close',()=>clearInterval(t));});`;
  for (const [name, server] of [
    ["endless", endless],
    ["slow", slow],
  ]) {
    const result = await upload(name, server);
    assert.equal(result.status, 201, JSON.stringify(result.data));
    const started = Date.now();
    const rss = process.memoryUsage().rss;
    await env.drain();
    assert.ok(Date.now() - started < 60000, name + " 检查超过 60 秒");
    assert.ok(
      process.memoryUsage().rss - rss < 512 * 1024 * 1024,
      name + " 检查占用内存过多",
    );
    const release = await env.db.one(
      "SELECT validation FROM app_releases WHERE id=?",
      [result.data.id],
    );
    assert.equal(release.validation, "failed", name);
  }
});
