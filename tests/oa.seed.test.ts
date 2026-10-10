import { envName } from "../packages/contracts/modules.ts";
import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import {
  S3Client,
  ListObjectsV2Command,
  DeleteObjectsCommand,
  DeleteBucketCommand,
} from "@aws-sdk/client-s3";
test("六个模块示例初始化完整且重复执行不生成重复数据", async () => {
  const stamp = Date.now().toString(36),
    names = [
      "platform",
      "project",
      "library",
      "notices",
      "finance",
      "task-center",
    ],
    bucket = "oa-seed-" + stamp;
  const socket =
    "/tmp/projectflow-" +
    createHash("sha256").update(process.cwd()).digest("hex").slice(0, 10) +
    ".sock";
  const root = await mysql.createConnection(
    process.env.TEST_MYSQL_ROOT_PASSWORD
      ? {
          host: process.env.MYSQL_HOST,
          port: Number(process.env.MYSQL_PORT),
          user: "root",
          password: process.env.TEST_MYSQL_ROOT_PASSWORD,
        }
      : {
          socketPath: socket,
          user: "root",
          password: await readFile(".runtime/mysql-root-secret", "utf8"),
        },
  );
  process.env.NODE_ENV = "test";
  process.env.STORAGE_DRIVER = "s3";
  process.env.S3_BUCKET = bucket;
  process.env.DEMO_PASSWORD = "SeedVerification2026!";
  const dbs: Record<string, any> = {};
  try {
    for (const n of names) {
      const p = "OA_" + envName(n) + "_DB_",
        database = "os_" + stamp + "_" + n.replaceAll("-", "_");
      process.env[p + "NAME"] = database;
      process.env[p + "USER"] = database;
      process.env[p + "PASSWORD"] = randomBytes(16).toString("hex");
      await root.query(
        "CREATE DATABASE " +
          mysql.escapeId(database) +
          " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
      );
      await root.query("CREATE USER ?@? IDENTIFIED BY ?", [
        database,
        "localhost",
        process.env[p + "PASSWORD"],
      ]);
      await root.query(
        "GRANT ALL PRIVILEGES ON " + mysql.escapeId(database) + ".* TO ?@?",
        [database, "localhost"],
      );
    }
    const { migrate } = await import("../scripts/oa-database.ts");
    for (const n of names) {
      await migrate(n);
      dbs[n] = await import(`../apps/${n}/server/db.ts`);
    }
    const { initStorage } = await import("../packages/server/storage.ts");
    await initStorage();
    const { seed } = await import("../scripts/oa-seed.ts");
    for (let iteration = 0; iteration < 3; iteration++) {
      await seed();
      assert.equal(
        (await dbs.platform.one("SELECT COUNT(*) AS n FROM users")).n,
        6,
      );
      assert.equal(
        (await dbs.platform.one("SELECT COUNT(*) AS n FROM module_grants")).n,
        30,
      );
      assert.equal(
        (await dbs.project.one("SELECT COUNT(*) AS n FROM projects")).n,
        4,
      );
      assert.equal(
        (await dbs.project.one("SELECT COUNT(*) AS n FROM tasks")).n,
        20,
      );
      assert.equal(
        (await dbs.project.one("SELECT COUNT(*) AS n FROM files")).n,
        8,
      );
      assert.equal(
        (
          await dbs.project.one(
            "SELECT COUNT(*) AS n FROM tasks WHERE owner_id=reviewer_id OR due_date<start_date",
          )
        ).n,
        0,
      );
      assert.equal(
        (
          await dbs.project.one(
            "SELECT COUNT(*) AS n FROM tasks t JOIN checklist_items c ON c.task_id=t.id WHERE t.status IN ('done','review') AND c.done=0",
          )
        ).n,
        0,
      );
      assert.equal(
        (await dbs.library.one("SELECT COUNT(*) AS n FROM files")).n,
        8,
      );
      assert.equal(
        (await dbs.notices.one("SELECT COUNT(*) AS n FROM notices")).n,
        4,
      );
      assert.equal(
        (await dbs.finance.one("SELECT COUNT(*) AS n FROM expenses")).n,
        6,
      );
      assert.equal(
        (await dbs.finance.one("SELECT COUNT(*) AS n FROM ledger")).n,
        2,
      );
      assert.equal(
        (
          await dbs.finance.one(
            "SELECT COUNT(*) AS n FROM receipts WHERE expense_item_id IS NULL",
          )
        ).n,
        0,
      );
      const expenses = await dbs.finance.rows(
        "SELECT * FROM expenses ORDER BY code",
      );
      assert.deepEqual(
        expenses.map((e: any) => e.status),
        ["draft", "submitted", "supplement", "approved", "posted", "archived"],
      );
      for (const e of expenses) {
        const items = await dbs.finance.rows(
          "SELECT * FROM expense_items WHERE expense_id=?",
          [e.id],
        );
        assert.equal(items.length, 2);
        assert.equal(
          items.reduce(
            (sum: number, i: any) => sum + Math.round(Number(i.amount) * 100),
            0,
          ),
          Math.round(Number(e.total) * 100),
        );
        const receipts = await dbs.finance.rows(
          "SELECT * FROM receipts WHERE expense_id=?",
          [e.id],
        );
        assert.equal(receipts.length, 3);
        for (const item of items)
          assert.ok(receipts.some((r: any) => r.expense_item_id === item.id));
        const posted = ["posted", "archived"].includes(e.status);
        assert.equal(
          !!e.payment_date && !!e.paid_by && !!e.payment_reference,
          posted,
        );
        assert.equal(!!e.confirmed_at, e.status === "archived");
        if (["supplement", "approved", "posted", "archived"].includes(e.status))
          assert.ok(e.reviewed_by && e.reviewed_at);
        if (e.status === "supplement")
          assert.ok(e.return_reason && e.supplement_round === 1);
        const ledger = await dbs.finance.rows(
          "SELECT * FROM ledger WHERE expense_id=?",
          [e.id],
        );
        assert.equal(ledger.length, posted ? 1 : 0);
        if (posted) assert.equal(ledger[0].amount, e.total);
      }
      assert.equal(
        (await dbs["task-center"].one("SELECT COUNT(*) AS n FROM tasks")).n,
        20,
      );
      assert.equal(
        (await dbs["task-center"].one("SELECT COUNT(*) AS n FROM attachments"))
          .n,
        28,
      );
      assert.equal(
        (
          await dbs["task-center"].one(
            "SELECT COUNT(*) AS n FROM checklist_items",
          )
        ).n,
        60,
      );
      assert.equal(
        (
          await dbs["task-center"].one(
            "SELECT COUNT(*) AS n FROM tasks WHERE owner_id=reviewer_id OR start_date>due_date",
          )
        ).n,
        0,
      );
      assert.equal(
        (
          await dbs["task-center"].one(
            "SELECT COUNT(*) AS n FROM tasks t JOIN checklist_items c ON c.task_id=t.id WHERE t.status IN ('review','done') AND c.done=0",
          )
        ).n,
        0,
      );
      assert.equal(
        (
          await dbs["task-center"].one(
            "SELECT COUNT(DISTINCT status) AS n FROM tasks",
          )
        ).n,
        5,
      );
    }
    assert.equal(
      (await dbs.project.rows("SHOW COLUMNS FROM folder_members")).some(
        (c: any) => c.Field === "can_write",
      ),
      false,
    );
    assert.equal(
      (
        await dbs.project.one(
          "SELECT COUNT(*) AS n FROM tasks WHERE completed_at < created_at OR (completed_at IS NOT NULL AND status <> 'done')",
        )
      ).n,
      0,
    );
    assert.equal(
      (
        await dbs.notices.one(
          "SELECT COUNT(*) AS n FROM notices WHERE status='draft' AND revision=0 AND published_at IS NULL",
        )
      ).n,
      1,
    );
    assert.equal(
      (await dbs.notices.one("SELECT COUNT(*) AS n FROM publications")).n,
      3,
    );
    assert.equal(
      (await dbs.notices.one("SELECT COUNT(*) AS n FROM recipients")).n,
      2,
    );
    const publications = await dbs.notices.rows(
      "SELECT snapshot FROM publications",
    );
    for (const publication of publications) {
      const snapshot =
        typeof publication.snapshot === "string"
          ? JSON.parse(publication.snapshot)
          : publication.snapshot;
      assert.equal(snapshot.status, "draft");
      assert.equal(snapshot.revision, 0);
      assert.ok(Array.isArray(snapshot.recipients));
      assert.ok(Array.isArray(snapshot.attachments));
    }
    const guide = await dbs.library.one(
      "SELECT v.object_key FROM files f JOIN file_versions v ON v.file_id=f.id WHERE f.name='费用报销规范.txt'",
    );
    const { getObject, putObject } =
      await import("../packages/server/storage.ts");
    let text = "";
    for await (const chunk of await getObject(guide.object_key))
      text += chunk.toString();
    for (const required of [
      "每项费用明细可以上传多份凭证",
      "任一审核人",
      "待补充材料",
      "待确认到账",
      "已归档",
    ])
      assert.ok(text.includes(required));
    const histories = await dbs["task-center"].rows(
      "SELECT task_id,snapshot FROM history WHERE action='提交验收'",
    );
    assert.equal(histories.length, 8);
    for (const h of histories) {
      const snapshot =
        typeof h.snapshot === "string" ? JSON.parse(h.snapshot) : h.snapshot;
      assert.equal(snapshot.id, h.task_id);
      assert.equal(snapshot.status, "doing");
      assert.equal(snapshot.completed_at, null);
      assert.ok(snapshot.checklist.every((item: any) => item.done));
      assert.ok(snapshot.attachments.some((a: any) => a.purpose === "result"));
    }
    assert.equal(
      (
        await dbs["task-center"].one(
          "SELECT COUNT(*) AS n FROM attachments a JOIN history h ON h.task_id=a.task_id WHERE h.action='提交验收' AND a.created_at>h.created_at",
        )
      ).n,
      0,
    );
    assert.equal(
      (
        await dbs["task-center"].one(
          "SELECT COUNT(*) AS n FROM tasks WHERE status='cancelled' AND id NOT IN (SELECT task_id FROM history WHERE action='取消任务' AND note<>'')",
        )
      ).n,
      0,
    );
    const member = await dbs.platform.one(
      "SELECT id FROM users WHERE email='member5@projectflow.local'",
    );
    await dbs.platform.run(
      "DELETE FROM module_grants WHERE user_id=? AND module_id='task-center'",
      [member.id],
    );
    await seed();
    assert.equal(
      await dbs.platform.one(
        "SELECT * FROM module_grants WHERE user_id=? AND module_id='task-center'",
        [member.id],
      ),
      undefined,
      "重新加载示例不能恢复已撤销授权",
    );
    const accounts = await dbs.platform.rows("SELECT * FROM users ORDER BY id"),
      finance = await dbs.finance.rows("SELECT * FROM expenses ORDER BY id"),
      previousProjects = await dbs.project.rows("SELECT id FROM projects");
    const obsoleteKey = "projects/obsolete.txt";
    await putObject(obsoleteKey, Buffer.from("obsolete"), "text/plain");
    const { resetDemo } = await import("../scripts/oa-reset-demo.ts");
    await assert.rejects(resetDemo(["platform"]), /平台账号/);
    await resetDemo();
    assert.deepEqual(
      await dbs.platform.rows("SELECT * FROM users ORDER BY id"),
      accounts,
    );
    assert.deepEqual(
      await dbs.finance.rows("SELECT * FROM expenses ORDER BY id"),
      finance,
    );
    assert.equal(
      await dbs.platform.one(
        "SELECT * FROM module_grants WHERE user_id=? AND module_id='task-center'",
        [member.id],
      ),
      undefined,
      "清空任务后重新生成示例也不能恢复撤销的授权",
    );
    assert.equal(
      (
        await dbs.project.one(
          "SELECT COUNT(*) AS n FROM projects WHERE id IN (?)",
          [previousProjects.map((p: any) => p.id)],
        )
      ).n,
      0,
    );
    await assert.rejects(getObject(obsoleteKey));
    assert.equal(
      (await dbs["task-center"].one("SELECT COUNT(*) AS n FROM tasks")).n,
      20,
    );
    assert.equal(
      (
        await dbs["task-center"].one(
          "SELECT COUNT(*) AS n FROM tasks WHERE status IN ('todo','doing','review') AND due_date<CURDATE()",
        )
      ).n,
      3,
    );
  } finally {
    for (const db of Object.values(dbs)) await db.pool.end();
    for (const n of names) {
      await root.query(
        "DROP DATABASE IF EXISTS " +
          mysql.escapeId(process.env["OA_" + envName(n) + "_DB_NAME"]!),
      );
      await root.query("DROP USER IF EXISTS ?@?", [
        process.env["OA_" + envName(n) + "_DB_USER"],
        "localhost",
      ]);
    }
    await root.end();
    const s3 = new S3Client({
      region: "us-east-1",
      endpoint: process.env.S3_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY || "S3RVER",
        secretAccessKey: process.env.S3_SECRET_KEY || "S3RVER",
      },
    });
    let token: string | undefined;
    do {
      const list = await s3.send(
        new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
      );
      if (list.Contents?.length)
        await s3.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: { Objects: list.Contents.map((o) => ({ Key: o.Key! })) },
          }),
        );
      token = list.NextContinuationToken;
    } while (token);
    await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
    s3.destroy();
  }
});
