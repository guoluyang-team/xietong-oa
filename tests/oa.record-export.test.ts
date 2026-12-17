import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { promisify } from "node:util";
import { inTeam } from "../packages/server/team-context.ts";
import { browserEnvironment } from "./browser-environment.ts";
const exec = promisify(execFile),
  team = "10000000-0000-4000-8000-000000000001";
let env: Awaited<ReturnType<typeof browserEnvironment>>,
  cookie: string,
  dir: string;
before(async () => {
  env = await browserEnvironment();
  dir = await mkdtemp(path.join(tmpdir(), "oa-exports-"));
  const r = await env.request(env.base + "/api/platform/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@projectflow.local",
      password: process.env.DEMO_PASSWORD,
    }),
  });
  assert.equal(r.status, 200);
  cookie = r.headers.get("set-cookie")!.split(";")[0];
});
after(async () => {
  await env?.stop();
  if (dir) await rm(dir, { recursive: true, force: true });
});
const cases = [
  [
    "finance",
    "SELECT id FROM expenses WHERE status='submitted' LIMIT 1",
    "/expenses/{id}",
  ],
  [
    "finance",
    "SELECT id FROM payment_requests WHERE status='approved' LIMIT 1",
    "/payments/{id}",
  ],
  [
    "seals",
    "SELECT id FROM requests WHERE status='submitted' LIMIT 1",
    "/requests/{id}",
  ],
  [
    "notices",
    "SELECT id FROM notices WHERE status='published' LIMIT 1",
    "/notices/{id}",
  ],
  ["task-center", "SELECT id FROM tasks LIMIT 1", "/tasks/{id}"],
  ["feedback", "SELECT id FROM feedback LIMIT 1", "/feedback/{id}"],
  [
    "library",
    "SELECT f.id FROM files f JOIN folders d ON d.id=f.folder_id WHERE f.deleted_at IS NULL AND d.restricted=0 LIMIT 1",
    "/files/{id}/record",
  ],
  ["project", "SELECT id FROM projects LIMIT 1", "/projects/{id}/export"],
];
for (const [index, [module, sql, tail]] of cases.entries())
  test(`${module} 有权限记录可打印及导出，跨团队与匿名导出拒绝`, async () => {
    const row = await inTeam({ teamId: team, actorId: "test" }, () =>
      env.dbs[module].one(sql),
    );
    assert.ok(row, module);
    const route = tail.replace("{id}", row.id),
      base = env.base + `/api/${module}/v1/teams/${team}` + route;
    const print = await env.request(base + "?format=print", {
      headers: { Cookie: cookie },
    });
    assert.equal(print.status, 200, await print.clone().text());
    const html = await print.text();
    assert.match(html, /<!doctype html>/);
    assert.match(html, /团队：/);
    assert.match(
      print.headers.get("cache-control") || "",
      /(?:^|,\s*)no-store(?:,|$)/,
    );
    const zip = await env.request(base + "?format=zip", {
      headers: { Cookie: cookie },
    });
    assert.equal(zip.status, 200);
    const filename = path.join(dir, index + ".zip");
    await writeFile(filename, Buffer.from(await zip.arrayBuffer()));
    const archive = JSON.parse(
      (
        await exec("python3", [
          "-c",
          "import sys,json,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({'files':z.namelist(),'record':json.loads(z.read('记录.json'))},ensure_ascii=False))",
          filename,
        ])
      ).stdout,
    );
    const listing: string[] = archive.files;
    assert.ok(listing.includes("单据.html"));
    assert.ok(listing.includes("记录.json"));
    assert.ok(
      !listing.some((n) => n.startsWith("/") || n.split("/").includes("..")),
    );
    const doc = archive.record;
    assert.ok(doc.title);
    const downloadName = zip.headers
      .get("content-disposition")
      ?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    assert.ok(downloadName, "中文下载名应使用标准 UTF-8 文件名字段");
    assert.equal(decodeURIComponent(downloadName), doc.title + ".zip");
    assert.ok(!JSON.stringify(doc).includes("object_key"));
    assert.equal(
      doc.attachments.length,
      listing.filter((n) => n.startsWith("附件/")).length,
    );
    assert.equal((await env.request(base + "?format=zip")).status, 401);
    assert.equal(
      (
        await env.request(
          base.replace(team, "10000000-0000-4000-8000-000000000099") +
            "?format=zip",
          { headers: { Cookie: cookie } },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await env.request(base + "?format=evil", {
          headers: { Cookie: cookie },
        })
      ).status,
      400,
    );
  });
test("打印内容对用户输入进行 HTML 转义", async () => {
  const { printRecord } = await import("../packages/server/record-export.ts");
  const html = printRecord(
    {
      title: "<script>alert(1)</script>",
      fields: { "<img src=x>": "<iframe onload=1>" },
      sections: [{ title: "备注", rows: [{ 字段: "<svg onload=1>" }] }],
    },
    { team: "A&B", actor: "<user>", at: "today" },
    ["../../<x>.txt"],
  );
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<iframe"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("A&amp;B"));
});
