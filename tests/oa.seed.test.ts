import "dotenv/config";
import mysql from "mysql2/promise";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { inTeam } from "../packages/server/team-context.ts";
import { resourceRead } from "../packages/app-worker/resources.ts";
import { seedInstallation } from "../scripts/oa-installation-seed.ts";
import { resetDemo } from "../scripts/oa-reset-demo.ts";
import { browserEnvironment } from "./browser-environment.ts";
const teamId = "10000000-0000-4000-8000-000000000001";
test("七个应用市场安装示例完整、重复初始化幂等，单个实例重置不影响其他安装和账号", async () => {
  const env = await browserEnvironment();
  const names = [
      "project",
      "library",
      "notices",
      "finance",
      "task-center",
      "seals",
      "feedback",
    ],
    dbs = env.dbs;
  async function resource(name: string) {
    const i = await dbs.platform.one(
      "SELECT runtime FROM app_installations WHERE team_id=? AND app_id=? AND state='ready'",
      [teamId, "sample." + name],
    );
    return resourceRead(i.runtime.id);
  }
  async function seedAll() {
    for (const name of names) await seedInstallation((await resource(name)).id);
  }
  async function objectBytes(name: string, key: string) {
    return readFile(
      path.join(
        (await resource(name)).directory,
        "objects",
        createHash("sha256").update(key).digest("hex"),
      ),
    );
  }
  try {
    await inTeam({ teamId, actorId: "seed-test" }, async () => {
      for (let iteration = 0; iteration < 3; iteration++) {
        await seedAll();
        for (const [module, table] of [
          ["finance", "expenses"],
          ["finance", "payment_requests"],
          ["seals", "requests"],
          ["task-center", "tasks"],
        ]) {
          const values = await dbs[module].rows(
            `SELECT project_name FROM ${table}`,
          );
          assert.ok(
            values.some((r: any) => r.project_name === ""),
            module + " empty project name",
          );
          assert.ok(
            values.some((r: any) => r.project_name.length > 0),
            module + " manual project name",
          );
        }
        assert.equal(
          (
            await dbs.platform.one(
              "SELECT COUNT(*) AS n FROM users WHERE account_type='user' AND email LIKE '%@projectflow.local'",
            )
          ).n,
          6,
        );
        assert.equal(
          (
            await dbs.platform.one(
              "SELECT COUNT(*) AS n FROM team_module_grants",
            )
          ).n,
          42,
        );
        assert.equal(
          (await dbs.feedback.one("SELECT COUNT(*) AS n FROM feedback")).n,
          8,
        );
        assert.equal(
          (await dbs.feedback.one("SELECT COUNT(*) AS n FROM attachments")).n,
          8,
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
          11,
        );
        assert.equal(
          (await dbs.seals.one("SELECT COUNT(*) AS n FROM requests")).n,
          45,
        );
        assert.equal(
          (await dbs.library.one("SELECT COUNT(*) AS n FROM folders")).n,
          7,
        );
        assert.equal(
          (await dbs.library.pool.query("SHOW TABLES LIKE 'documents'"))[0]
            .length,
          0,
        );
        assert.equal(
          (await dbs.finance.one("SELECT COUNT(*) AS n FROM payment_requests"))
            .n,
          36,
        );
        assert.equal(
          (await dbs.finance.one("SELECT COUNT(*) AS n FROM payment_ledger")).n,
          18,
        );
        assert.equal(
          (
            await dbs.finance.pool.query("SHOW TABLES LIKE 'payment_contracts'")
          )[0].length,
          0,
        );
        assert.equal(
          (
            await dbs.finance.one(
              "SELECT COUNT(*) AS n FROM payment_requests p WHERE (SELECT COUNT(*) FROM payment_ledger l WHERE l.payment_id=p.id)<>IF(p.paid_at IS NULL,0,1)",
            )
          ).n,
          0,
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
          [
            "draft",
            "submitted",
            "supplement",
            "approved",
            "posted",
            "archived",
          ],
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
          if (
            ["supplement", "approved", "posted", "archived"].includes(e.status)
          )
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
          (
            await dbs["task-center"].one(
              "SELECT COUNT(*) AS n FROM attachments",
            )
          ).n,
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
        (
          await dbs.project.pool.query("SHOW COLUMNS FROM folder_members")
        )[0].some((c: any) => c.Field === "can_write"),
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
      let text = "";
      for await (const chunk of [
        await objectBytes("library", guide.object_key),
      ])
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
        assert.ok(
          snapshot.attachments.some((a: any) => a.purpose === "result"),
        );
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
        "DELETE FROM team_module_grants WHERE team_id=? AND user_id=? AND module_id='sample.task-center'",
        [teamId, member.id],
      );
      await seedAll();
      assert.equal(
        await dbs.platform.one(
          "SELECT 1 FROM team_module_grants WHERE team_id=? AND user_id=? AND module_id='sample.task-center'",
          [teamId, member.id],
        ),
        undefined,
      );
      const accounts = await dbs.platform.rows(
        "SELECT * FROM users ORDER BY id",
      );
      const otherTeam = "10000000-0000-4000-8000-000000000002";
      await env.seedTeam(otherTeam);
      async function snapshots(team: string) {
        return inTeam({ teamId: team, actorId: "seed-test" }, async () => {
          const result: Record<string, string> = {};
          for (const name of names) {
            const database = await env.market.database(name, team),
              [tables] = await database.pool.query<any[]>("SHOW TABLES"),
              content = [];
            for (const entry of tables) {
              const table = String(Object.values(entry)[0]);
              if (table === "module_lifecycle") continue;
              const rows = await database.rows(
                "SELECT * FROM " + mysql.escapeId(table),
              );
              content.push(
                table +
                  JSON.stringify(
                    rows.map((r: any) => JSON.stringify(r)).sort(),
                  ),
              );
            }
            result[name] = createHash("sha256")
              .update(content.sort().join("\n"))
              .digest("hex");
          }
          return result;
        });
      }
      const beforeOther = await snapshots(otherTeam);
      await assert.rejects(resetDemo(["platform"], teamId), /平台账号/);
      const login = await env.env.call("", "/auth/login", {
        email: "admin@projectflow.local",
        password: process.env.DEMO_PASSWORD,
      });
      const cookie = login.headers.get("set-cookie")!.split(";")[0];
      for (const name of names) {
        const before = await snapshots(teamId);
        await resetDemo(["sample." + name], teamId, {
          cookie,
          drain: env.env.drain,
        });
        assert.deepEqual(
          await snapshots(otherTeam),
          beforeOther,
          name + " 不能改变其他团队",
        );
        const after = await snapshots(teamId);
        for (const other of names.filter((n) => n !== name))
          assert.equal(
            after[other],
            before[other],
            name + " 不能改变 " + other,
          );
      }
      assert.deepEqual(
        await dbs.platform.rows("SELECT * FROM users ORDER BY id"),
        accounts,
      );
      assert.equal(
        await dbs.platform.one(
          "SELECT 1 FROM team_module_grants WHERE team_id=? AND user_id=? AND module_id='sample.task-center'",
          [teamId, member.id],
        ),
        undefined,
      );
      assert.equal(
        (
          await dbs["task-center"].one(
            "SELECT COUNT(*) AS n FROM tasks WHERE status IN ('todo','doing','review') AND due_date<CURDATE()",
          )
        ).n,
        3,
      );
    });
  } finally {
    await env.stop();
  }
});
