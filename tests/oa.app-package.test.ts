import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import {
  appManifestSchema,
  signPackage,
  verifyPackage,
} from "../packages/server/app-package.ts";
import type { AppPackage } from "../packages/contracts/apps.ts";
import { dockerArguments } from "../packages/app-worker/runtime.ts";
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
    member: {
      name: "成员",
      description: "创建本人记录",
      permissions: ["write"],
    },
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
function pkg(): AppPackage {
  return signPackage(
    {
      format: "oa-app/1",
      manifest,
      files: {
        "server.cjs": Buffer.from("exports.app={}").toString("base64"),
        "web/index.html": Buffer.from("<!doctype html>").toString("base64"),
        "schema.sql": Buffer.from("CREATE TABLE notes(id INT)").toString(
          "base64",
        ),
      },
      key_id: randomUUID(),
    },
    privateKey,
  );
}
test("应用包：签名涵盖完整声明、每个文件与密钥身份，属性顺序无关", () => {
  const p = pkg(),
    verified = verifyPackage(p, publicKey);
  assert.equal(verified.package.manifest.id, "sample.notes");
  assert.equal(
    verifyPackage(
      { ...p, files: Object.fromEntries(Object.entries(p.files).reverse()) },
      publicKey,
    ).digest,
    verified.digest,
  );
  for (const changed of [
    { ...p, manifest: { ...p.manifest, name: "替换" } },
    { ...p, key_id: randomUUID() },
    {
      ...p,
      files: {
        ...p.files,
        "server.cjs": Buffer.from("malicious").toString("base64"),
      },
    },
  ])
    assert.throws(() => verifyPackage(changed, publicKey));
});
test("应用包：拒绝路径越界、私钥、运行器覆盖、缺失文件与非规范编码", () => {
  for (const name of [
    "../outside",
    "web/../../outside",
    "web//x",
    "/absolute",
    "C:\\a",
    "web/.env",
    "private.pem",
    "runner.cjs",
    "node_modules/a.js",
  ]) {
    const p = pkg();
    p.files[name] = "eA==";
    p.signature = signPackage(p, privateKey).signature;
    assert.throws(() => verifyPackage(p, publicKey), name);
  }
  for (const modify of [
    (p: AppPackage) => delete p.files["schema.sql"],
    (p: AppPackage) => (p.files["schema.sql"] = "@@@="),
    (p: AppPackage) => ((p as any).symlinks = { x: "../../" }),
  ]) {
    const p = pkg();
    modify(p);
    assert.throws(() => verifyPackage(p, publicKey));
  }
});
test("应用声明：独立命名空间、严格版本、保留地址和未知能力均校验", () => {
  for (const value of [
    { ...manifest, id: "finance" },
    { ...manifest, version: "1.0" },
    { ...manifest, version: "01.0.0" },
    { ...manifest, runtime: { ...manifest.runtime, api_key: "platform" } },
    { ...manifest, default_role: "missing" },
    { ...manifest, capabilities: ["platform-admin"] },
    {
      ...manifest,
      extensions: [
        {
          id: "support",
          name: "客服",
          description: "说明",
          role: "member",
          role_label: "客服",
        },
      ],
    },
  ])
    assert.equal(appManifestSchema.safeParse(value).success, false);
});
test("生产沙箱：独立网络、只读根目录、资源限制与私有环境文件，不在命令行泄露密钥", () => {
  const args = dockerArguments(
    {
      id: randomUUID(),
      directory: "/worker/resources/test",
      sockets: "/worker/sockets/test",
    } as any,
    "/worker/private.env",
    "node@sha256:" + "a".repeat(64),
  );
  for (const flag of [
    "--network",
    "none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--pids-limit",
    "--memory",
    "--cpus",
    "--env-file",
  ])
    assert(args.includes(flag));
  assert(!args.some((a) => a.includes("PASSWORD=")));
  assert(args.some((a) => a.endsWith(",readonly")));
});
