import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import test from "node:test";
import { browserEnvironment } from "./browser-environment.ts";
import { inTeam } from "../packages/server/team-context.ts";

test("千条资料和任务首屏仅取必要字段；资料历史版本按需读取，搜索与权限目录完整", async () => {
  const env = await browserEnvironment();
  const teamId = "10000000-0000-4000-8000-000000000001";
  try {
    const user = await env.dbs.platform.one(
      "SELECT id FROM users WHERE email='admin@projectflow.local'",
    );
    const login = await env.request(env.base + "/api/platform/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@projectflow.local",
        password: process.env.DEMO_PASSWORD,
      }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const ids = Array.from({ length: 1000 }, () => randomUUID()),
      folder = randomUUID();
    const peer = await env.dbs.platform.one(
      "SELECT id FROM users WHERE email='member1@projectflow.local'",
    );
    await inTeam({ teamId, actorId: user.id }, async () => {
      await env.dbs.library.run(
        "INSERT INTO folders(id,name,created_by) VALUES(?,?,?)",
        [folder, "容量验证资料", user.id],
      );
      for (let offset = 0; offset < ids.length; offset += 50) {
        const group = ids.slice(offset, offset + 50);
        await env.dbs.library.run(
          "INSERT INTO files(id,folder_id,name,created_by) VALUES " +
            group.map(() => "(?,?,?,?)").join(","),
          group.flatMap((id, i) => [
            id,
            folder,
            `容量资料${offset + i}.txt`,
            user.id,
          ]),
        );
        const versions = group.flatMap((id) =>
          Array.from({ length: 10 }, (_, i) => [
            randomUUID(),
            id,
            i + 1,
            `library/teams/${teamId}/${id}/v${i + 1}.txt`,
            "text/plain",
            1024,
            user.id,
          ]),
        );
        await env.dbs.library.run(
          "INSERT INTO file_versions(id,file_id,version,object_key,mime_type,size,uploaded_by) VALUES " +
            versions.map(() => "(?,?,?,?,?,?,?)").join(","),
          versions.flat(),
        );
        await env.dbs["task-center"].run(
          "INSERT INTO tasks(id,code,title,description,creator_id,owner_id,reviewer_id,start_date,due_date) VALUES " +
            group.map(() => "(?,?,?,?,?,?,?,?,?)").join(","),
          group.flatMap((id, i) => [
            id,
            `CAP-${offset + i}`,
            `容量任务${offset + i}`,
            "任务详细说明".repeat(500),
            user.id,
            user.id,
            peer.id,
            "2026-10-01",
            "2026-12-01",
          ]),
        );
      }
    });
    const metrics: any[] = [];
    for (const module of ["library", "task-center"]) {
      const times: number[] = [];
      let body: any,
        bytes = 0;
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        const response = await env.request(
          `${env.base}/api/${module}/v1/teams/${teamId}/bootstrap`,
          { headers: { Cookie: cookie } },
        );
        assert.equal(response.status, 200);
        const text = await response.text();
        times.push(Math.round(performance.now() - start));
        bytes = Buffer.byteLength(text);
        body = JSON.parse(text);
      }
      assert.ok(bytes < 2_000_000, `${module}: ${bytes} bytes`);
      if (module === "library") {
        assert.equal(
          body.files.filter((f: any) => f.folder_id === folder).length,
          1000,
        );
        assert.equal(
          body.versions.filter((v: any) => ids.includes(v.file_id)).length,
          1000,
        );
        assert.ok(
          body.versions
            .filter((v: any) => ids.includes(v.file_id))
            .every((v: any) => v.version === 10),
        );
        assert.ok(body.versions.every((v: any) => !("object_key" in v)));
      } else {
        assert.equal(
          body.tasks.filter((t: any) => t.code.startsWith("CAP-")).length,
          1000,
        );
        assert.ok(body.tasks.every((t: any) => !("description" in t)));
      }
      metrics.push({
        module,
        records: 1000,
        elapsedMs: times,
        responseBytes: bytes,
      });
    }
    const detail = await env.request(
      `${env.base}/api/library/v1/teams/${teamId}/files/${ids[0]}/versions`,
      { headers: { Cookie: cookie } },
    );
    assert.equal(detail.status, 200);
    const history: any = await detail.json();
    assert.equal(history.length, 10);
    assert.deepEqual(
      history.map((v: any) => v.version),
      [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
    );
    const anonymous = await env.request(
      `${env.base}/api/library/v1/teams/${teamId}/files/${ids[0]}/versions`,
    );
    assert.equal(anonymous.status, 401);
    await mkdir("outputs/product-design", { recursive: true });
    await writeFile(
      "outputs/product-design/list-capacity.json",
      JSON.stringify(
        {
          at: new Date().toISOString(),
          environment:
            "isolated local MySQL; 1000 files × 10 versions, 1000 long-description tasks; three sequential requests, not a concurrency SLA",
          metrics,
        },
        null,
        2,
      ),
    );
  } finally {
    await env.stop();
  }
});
