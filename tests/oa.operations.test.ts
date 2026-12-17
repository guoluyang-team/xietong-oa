import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { browserEnvironment } from "./browser-environment.ts";
test("运行检查验证服务与存储，异常及恢复记录去重，运维摘要默认关闭", async () => {
  const env = await browserEnvironment({ seed: false }),
    dir = await mkdtemp(path.join(tmpdir(), "oa-ops-"));
  let healthy = true;
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.statusCode = healthy ? 200 : 503;
    res.end(JSON.stringify({ ok: healthy, module: "probe", version: "test" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    process.env.OA_OPS_EMAIL_ENABLED = "false";
    process.env.OA_TEAM_ID = "10000000-0000-4000-8000-000000000001";
    const { inspectOperations } = await import("../scripts/oa-ops-check.ts");
    const address = server.address() as any;
    const options = {
      services: [{ name: "probe", url: "http://127.0.0.1:" + address.port }],
      directory: dir,
    };
    const good = await inspectOperations(options);
    assert.equal(good.ok, true);
    assert.ok(good.checks.some((r) => r.name === "storage" && r.ok));
    assert.ok(!(await readdir(dir)).includes("alerts.jsonl"));
    healthy = false;
    assert.equal((await inspectOperations(options)).ok, false);
    await inspectOperations(options);
    assert.equal(
      (await readFile(path.join(dir, "alerts.jsonl"), "utf8"))
        .trim()
        .split("\n").length,
      1,
    );
    healthy = true;
    assert.equal((await inspectOperations(options)).ok, true);
    assert.equal(
      (await readFile(path.join(dir, "alerts.jsonl"), "utf8"))
        .trim()
        .split("\n").length,
      2,
    );
    const outbox = path.join(dir, "mail");
    process.env.OA_MAIL_MODE = "file";
    process.env.OA_MAIL_OUTBOX = outbox;
    process.env.OA_OPS_EMAIL_ENABLED = "true";
    process.env.OA_OPS_EMAIL = "ops@example.test";
    healthy = false;
    await inspectOperations(options);
    assert.equal((await readdir(outbox)).length, 1);
    await inspectOperations(options);
    assert.equal((await readdir(outbox)).length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await env.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("备份内容损坏时在连接数据库与执行恢复前拒绝", async () => {
  const { verifyBackup } = await import("../scripts/oa-backup.ts");
  const { createHash } = await import("node:crypto");
  const { writeFile } = await import("node:fs/promises");
  const dir = await mkdtemp(path.join(tmpdir(), "oa-corrupt-backup-"));
  try {
    const original = Buffer.from("complete backup");
    await writeFile(path.join(dir, "databases.sql"), "incomplete backup");
    await writeFile(
      path.join(dir, "manifest.json"),
      JSON.stringify({
        files: {
          "databases.sql": {
            bytes: original.length,
            sha256: createHash("sha256").update(original).digest("hex"),
          },
        },
      }),
    );
    await assert.rejects(verifyBackup(dir), /备份校验失败：databases.sql/);
    assert.deepEqual((await readdir(dir)).sort(), [
      "databases.sql",
      "manifest.json",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
