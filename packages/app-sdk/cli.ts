#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  appManifestSchema,
  signPackage,
  verifyPackage,
} from "../server/app-package.ts";

export async function packageApplication(
  directory: string,
  privateKey: string,
  keyId: string,
  output: string,
) {
  const manifest = appManifestSchema.parse(
    JSON.parse(await readFile(path.join(directory, "app.json"), "utf8")),
  );
  const files: Record<string, string> = {};
  async function collect(base: string, relative = "") {
    for (const item of await readdir(path.join(base, relative), {
      withFileTypes: true,
    })) {
      if (item.isSymbolicLink()) throw Error("发布包不能包含符号链接");
      const name = path.posix.join(relative, item.name);
      if (item.isDirectory()) await collect(base, name);
      else
        files[name] = (await readFile(path.join(base, name))).toString(
          "base64",
        );
    }
  }
  await collect(path.join(directory, "release"));
  const p = signPackage(
    { format: "oa-app/1", manifest, files, key_id: keyId },
    privateKey,
  );
  const { createPublicKey } = await import("node:crypto");
  verifyPackage(
    p,
    createPublicKey(privateKey)
      .export({ type: "spki", format: "pem" })
      .toString(),
  );
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(p), { mode: 0o600 });
  return p;
}
export async function bundleBackend(entry: string, output: string) {
  await build({
    entryPoints: [entry],
    outfile: output,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    logLevel: "warning",
    define: { "import.meta.url": "globalThis.__oaBundleURL" },
    banner: {
      js: "globalThis.__oaBundleURL = require('node:url').pathToFileURL(__filename).href;",
    },
  });
}
export async function createApplication(directory: string, appId: string) {
  await mkdir(path.join(directory, "release/web"), { recursive: true });
  await writeFile(
    path.join(directory, "package.json"),
    JSON.stringify(
      {
        name: appId,
        version: "1.0.0",
        private: true,
        dependencies: { mysql2: "^3.15.3" },
      },
      null,
      2,
    ),
  );
  const manifest = {
    contract: 1,
    id: appId,
    version: "1.0.0",
    name: "团队记事",
    description: "独立应用示例：保存本团队的工作记录",
    category: "协作",
    icon: "NotebookPen",
    color: "#176453",
    roles: {
      member: {
        name: "成员",
        description: "创建和查看团队记录",
        permissions: ["read", "write"],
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
    support_until: "2030-12-31",
  };
  appManifestSchema.parse(manifest);
  await writeFile(
    path.join(directory, "app.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  await writeFile(
    path.join(directory, "release/schema.sql"),
    "CREATE TABLE IF NOT EXISTS notes (id CHAR(36) PRIMARY KEY, team_id CHAR(36) NOT NULL, author_id CHAR(36) NOT NULL, content VARCHAR(1000) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);\n",
  );
  await writeFile(
    path.join(directory, "README.md"),
    "# 独立应用\n\n应用声明保存在 app.json；服务导出 app，监听由平台负责。不得自行连接外网、读取其他应用或平台文件。使用安装专属数据库和文件代理。运行期仅能读取已授权人员。\n\n构建 release/server.cjs 和 release/web/index.html 后使用 oa-app package 签名打包。上传团队私有空间即可安装，公开发布需审核。\n",
  );
  await writeFile(
    path.join(directory, "server.cjs"),
    `const http=require('node:http'); const {randomUUID}=require('node:crypto'); const mysql=require('mysql2/promise');const {authPlugins}=require('mysql2');
const db=mysql.createPool({socketPath:process.env.MYSQL_SOCKET,authPlugins:{caching_sha2_password:authPlugins.caching_sha2_password({overrideIsSecure:false})},user:process.env.OA_NOTES_DB_USER,password:process.env.OA_NOTES_DB_PASSWORD,database:process.env.OA_NOTES_DB_NAME,connectionLimit:3});
exports.app=http.createServer(async(req,res)=>{try{res.setHeader('Content-Type','application/json');if(req.url==='/health'){await db.query('SELECT 1');res.end(JSON.stringify({ok:true,version:'1.0.0'}));return;}const user=JSON.parse(Buffer.from(req.headers['x-oa-app-identity']||'bnVsbA','base64url').toString());if(!user){res.writeHead(401);res.end('{}');return;}if(req.method==='POST'){let raw='';for await(const c of req){raw+=c;if(raw.length>4096)throw Error('内容过长');}const {content}=JSON.parse(raw);if(typeof content!=='string'||!content.trim()||content.length>1000)throw Error('请填写 1—1000 字内容');await db.query('INSERT INTO notes(id,team_id,author_id,content) VALUES(?,?,?,?)',[randomUUID(),user.team_id,user.user.id,content.trim()]);res.end('{"ok":true}');return;}const [notes]=await db.query('SELECT id,content,created_at FROM notes ORDER BY created_at DESC');res.end(JSON.stringify({notes}));}catch(e){res.writeHead(400);res.end(JSON.stringify({error:e.message}));}});`,
  );
  await writeFile(
    path.join(directory, "release/web/index.html"),
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>团队记事</title><link rel="stylesheet" href="/sdk/tokens.css"><body><main style="padding:32px"><h1>团队记事</h1><form><label>内容<textarea name="content" maxlength="1000" required></textarea></label><button>保存记录</button></form><p role="status"></p><ul></ul></main><script src="/app.js"></script></body></html>`,
  );
  await writeFile(
    path.join(directory, "release/web/app.js"),
    `const base='/api/notes/v1/teams/'+window.__OA_APP__.team_id+'/notes';const status=document.querySelector('[role=status]');async function refresh(){const r=await fetch(base);const d=await r.json();if(!r.ok)throw Error(d.error);document.querySelector('ul').replaceChildren(...d.notes.map(n=>{const li=document.createElement('li');li.textContent=n.content;return li;}));}document.querySelector('form').onsubmit=async e=>{e.preventDefault();try{const r=await fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:new FormData(e.target).get('content')})});const d=await r.json();if(!r.ok)throw Error(d.error);e.target.reset();status.textContent='已保存';await refresh();}catch(e){status.textContent=e.message;}};refresh().catch(e=>status.textContent=e.message);`,
  );
}
export async function runCli(args: string[]) {
  const [command, directory = ".", ...rest] = args;
  if (command === "keygen") {
    const keys = generateKeyPairSync("ed25519");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(
      path.join(directory, "private.pem"),
      keys.privateKey.export({ type: "pkcs8", format: "pem" }),
      { flag: "wx", mode: 0o600 },
    );
    await writeFile(
      path.join(directory, "public.pem"),
      keys.publicKey.export({ type: "spki", format: "pem" }),
      { flag: "wx", mode: 0o644 },
    );
  } else if (command === "create")
    await createApplication(directory, rest[0] || "example.notes");
  else if (command === "build")
    await bundleBackend(
      path.join(directory, "server.cjs"),
      path.join(directory, "release/server.cjs"),
    );
  else if (command === "package") {
    const [keyFile, keyId, output] = rest;
    if (!keyFile || !keyId || !output)
      throw Error(
        "用法：oa-app package <目录> <私钥路径> <登记公钥编号> <输出.oa-app>",
      );
    await packageApplication(
      directory,
      await readFile(keyFile, "utf8"),
      keyId,
      output,
    );
  } else if (command === "verify") {
    const [publicKeyFile] = rest;
    if (!publicKeyFile) throw Error("用法：oa-app verify <发布包> <公钥路径>");
    const result = verifyPackage(
      JSON.parse(await readFile(directory, "utf8")),
      await readFile(publicKeyFile, "utf8"),
    );
    console.log(
      JSON.stringify({
        id: result.package.manifest.id,
        version: result.package.manifest.version,
        digest: result.digest,
        bytes: result.bytes,
      }),
    );
  } else if (command === "submit") {
    const [teamId, sessionFile, packageFile] = rest;
    if (!teamId || !sessionFile || !packageFile)
      throw Error(
        "用法：oa-app submit <平台地址> <团队编号> <私有会话文件> <发布包>",
      );
    const form = new FormData();
    form.set(
      "package",
      new Blob([await readFile(packageFile)]),
      path.basename(packageFile),
    );
    const response = await fetch(
      directory + `/api/platform/v1/teams/${teamId}/marketplace/releases`,
      {
        method: "POST",
        headers: {
          Cookie: "oa_session=" + (await readFile(sessionFile, "utf8")).trim(),
        },
        body: form,
      },
    );
    const result = await response.json();
    if (!response.ok) throw Error(JSON.stringify(result));
    console.log(JSON.stringify(result));
  } else
    throw Error("oa-app: create | keygen | build | package | verify | submit");
}
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await runCli(process.argv.slice(2));
