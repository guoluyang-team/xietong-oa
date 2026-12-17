import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";

export function registerFeedbackTests(c: {
  teamId:string;
  request: (...args: any[]) => Promise<any>;
  ok: (...args: any[]) => Promise<any>;
  uid: Record<string, string>;
  dbs: Record<string, any>;
  grants: (as: string, changes: any) => Promise<any>;
}) {
  const req = (
    path: string,
    body?: any,
    as = "alice",
    method = body === undefined ? "GET" : "POST",
    headers: any = {},
  ) => c.request("feedback", path, body, as, method, headers);
  const ok = (path: string, body?: any, as = "alice", method?: string) =>
    c.ok("feedback", path, body, as, method);
  const payload = (extra: any = {}) => ({
    type: "issue",
    scope: "sample.finance",
    title: "付款页面异常",
    description: "进入列表后加载失败，预期正常展示。",
    request_key: randomUUID(),
    ...extra,
  });
  const create = (extra: any = {}, as = "alice") =>
    ok("/feedback", payload(extra), as);
  const detail = (id: string, as = "alice") =>
    ok("/feedback/" + id, undefined, as);
  const act = async (
    id: string,
    action: string,
    as = "admin",
    extra: any = {},
    expected?: number,
  ) => {
    const d =
      expected === undefined ? await detail(id, as) : { revision: expected };
    return req(
      `/feedback/${id}/messages`,
      {
        action,
        ...(action === "start" ? {} : { body: "处理说明" }),
        request_key: randomUUID(),
        ...extra,
      },
      as,
      "POST",
      { "If-Match": String(d.revision) },
    );
  };
  const upload = async (
    as = "alice",
    text = "反馈附件原文",
    name = "反馈说明.txt",
  ) => {
    const form = new FormData();
    form.set("file", new Blob([text], { type: "text/plain" }), name);
    return ok("/attachments", form, as);
  };
  test("意见反馈：私有内容、严格字段、分页搜索与独立授权", async (t) => {
    const a = await create(),
      b = await create({ title: "仅属于另一位使用者" }, "bob");
    await t.test(
      "仅本人和运维可读取，包含搜索、状态数量与附件以外的详情入口",
      async () => {
        const own = await ok("/feedback");
        assert.ok(own.items.some((f: any) => f.id === a.id));
        assert.ok(!own.items.some((f: any) => f.id === b.id));
        assert.equal(
          (await req(`/feedback/${a.id}`, undefined, "bob")).status,
          404,
        );
        assert.equal(
          (await req(`/feedback/${a.id}`, undefined, "admin")).status,
          200,
        );
        assert.equal(
          (await req(`/feedback/${a.id}`, undefined, "none")).status,
          401,
        );
        assert.equal((await ok("/bootstrap")).users.length, 0);
        const hidden = await ok(
          "/feedback?q=" + encodeURIComponent("仅属于另一位使用者"),
        );
        assert.equal(hidden.total, 0);
        assert.equal(
          Object.values(hidden.counts).reduce((s: any, n: any) => s + n, 0),
          0,
        );
        assert.equal((await ok("/feedback?creator=" + c.uid.bob)).total, 0);
        assert.equal(
          (await ok("/feedback?view=mine", undefined, "admin")).items.every(
            (f: any) => f.creator_id === c.uid.admin,
          ),
          true,
        );
      },
    );
    await t.test("有效建议与异常均可提交，原始内容不可改写或删除", async () => {
      const f = await create({
        type: "suggestion",
        scope: "other",
        occurred_at: "",
      });
      assert.equal((await detail(f.id)).status, "pending");
      assert.equal(
        (await req(`/feedback/${f.id}`, { title: "改写" }, "alice", "PATCH"))
          .status,
        404,
      );
      assert.equal(
        (await req(`/feedback/${f.id}`, {}, "alice", "DELETE")).status,
        404,
      );
      for (const extra of [
        { title: " " },
        { title: "字".repeat(161) },
        { description: "字".repeat(10001) },
        { type: "unknown" },
        { scope: "unknown" },
        { occurred_at: "2026-02-30T12:00" },
        { occurred_at: "2026-10-12T25:00" },
        { type: "suggestion", occurred_at: "2026-10-12T12:00" },
        { project_id: randomUUID() },
        { creator_id: c.uid.bob },
        { status: "closed" },
      ]) {
        assert.equal(
          (await req("/feedback", payload(extra))).status,
          400,
          JSON.stringify(extra).slice(0, 120),
        );
      }
      assert.equal((await req("/feedback?page_size=100")).status, 400);
    });
    await t.test(
      "新建重试和并发请求只创建一条；变更内容不能复用请求标识",
      async () => {
        const p = payload();
        const results = await Promise.all([
          req("/feedback", p),
          req("/feedback", p),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
        assert.equal(results[0].body.id, results[1].body.id);
        assert.equal(
          (await req("/feedback", { ...p, title: "另一条" })).status,
          409,
        );
      },
    );
    await t.test("服务端分页、类型范围和沟通正文搜索", async () => {
      const tag = "分页验证" + randomUUID();
      for (let i = 0; i < 23; i++)
        await create({ title: tag + i, type: "suggestion", scope: "sample.feedback" });
      const first = await ok(
        "/feedback?q=" +
          encodeURIComponent(tag) +
          "&type=suggestion&scope=sample.feedback&page_size=20",
      );
      const second = await ok(
        "/feedback?q=" + encodeURIComponent(tag) + "&page=2&page_size=20",
      );
      assert.equal(first.total, 23);
      assert.equal(first.items.length, 20);
      assert.equal(second.items.length, 3);
      assert.equal(
        new Set([...first.items, ...second.items].map((f) => f.id)).size,
        23,
      );
      assert.equal(
        (await act(a.id, "reply", "admin", { body: tag + "正文查找" })).status,
        200,
      );
      assert.equal(
        (await ok("/feedback?q=" + encodeURIComponent(tag + "正文查找")))
          .items[0].id,
        a.id,
      );
    });
    await t.test(
      "平台管理员没有反馈授权时无法绕过；撤权即时生效且不删除历史",
      async () => {
        await c.ok(
          "platform",
          `/teams/${c.teamId}/members/${c.uid.admin}`,
          await c.grants("admin", { feedback: null }),
          "admin",
          "PATCH",
        );
        try {
          assert.equal(
            (await req("/feedback", undefined, "admin")).status,
            403,
          );
        } finally {
          await c.ok(
            "platform",
            `/teams/${c.teamId}/members/${c.uid.admin}`,
            await c.grants("admin", { feedback: "admin" }),
            "admin",
            "PATCH",
          );
        }
        await c.ok(
          "platform",
          `/teams/${c.teamId}/members/${c.uid.alice}`,
          await c.grants("alice", { feedback: null }),
          "admin",
          "PATCH",
        );
        try {
          assert.equal((await req(`/feedback/${a.id}`)).status, 403);
          assert.equal((await detail(a.id, "admin")).id, a.id);
        } finally {
          await c.ok(
            "platform",
            `/teams/${c.teamId}/members/${c.uid.alice}`,
            await c.grants("alice", { feedback: "member" }),
            "admin",
            "PATCH",
          );
        }
      },
    );
  });
  test("意见反馈：四状态完整流转、沟通留痕与并发保护", async (t) => {
    const f = await create();
    await t.test("待处理普通回复不改变状态，只有运维可以开始处理", async () => {
      assert.equal((await act(f.id, "start", "alice")).status, 403);
      assert.equal((await act(f.id, "reply", "alice")).status, 200);
      assert.equal((await act(f.id, "reply", "admin")).status, 200);
      assert.equal((await detail(f.id)).status, "pending");
      assert.equal((await detail(f.id)).history.length, 1);
      assert.equal((await act(f.id, "start")).status, 200);
      assert.equal((await detail(f.id)).status, "processing");
    });
    await t.test(
      "要求补充必须有说明；运维回复不解除等待，提交人成功补充才继续处理",
      async () => {
        assert.equal(
          (await act(f.id, "request_info", "admin", { body: "" })).status,
          400,
        );
        assert.equal((await act(f.id, "request_info", "admin")).status, 200);
        assert.equal((await act(f.id, "reply", "admin")).status, 200);
        const file = await upload();
        assert.equal((await detail(f.id)).status, "waiting");
        assert.equal(
          (
            await act(f.id, "reply", "alice", {
              body: "",
              attachment_ids: [file.id],
            })
          ).status,
          200,
        );
        assert.equal((await detail(f.id)).status, "processing");
      },
    );
    await t.test(
      "结束说明与结论必填，已结束禁止继续回复，重新打开保留原结论",
      async () => {
        assert.equal(
          (await act(f.id, "close", "alice", { result: "resolved" })).status,
          403,
        );
        assert.equal((await act(f.id, "withdraw", "admin")).status, 403);
        assert.equal(
          (await act(f.id, "close", "admin", { body: "", result: "resolved" }))
            .status,
          400,
        );
        assert.equal((await act(f.id, "close", "admin")).status, 400);
        assert.equal(
          (await act(f.id, "close", "admin", { result: "resolved" })).status,
          200,
        );
        const closed = await detail(f.id);
        assert.equal(closed.status, "closed");
        assert.equal(closed.result, "resolved");
        assert.equal(closed.permissions.reply, false);
        assert.equal((await act(f.id, "reply", "alice")).status, 403);
        assert.equal(
          (await act(f.id, "reopen", "alice", { body: "" })).status,
          400,
        );
        assert.equal(
          (await act(f.id, "reopen", "alice", { body: "复测仍可复现" })).status,
          200,
        );
        const reopened = await detail(f.id);
        assert.equal(reopened.status, "pending");
        assert.equal(reopened.result, null);
        assert.ok(
          reopened.messages.some(
            (m: any) => m.action === "close" && m.result === "resolved",
          ),
        );
      },
    );
    await t.test(
      "各未结束状态均可撤回；各处理结论与运维重新打开可用",
      async () => {
        for (const status of ["pending", "processing", "waiting"]) {
          const p = await create();
          if (status === "processing") await act(p.id, "start");
          if (status === "waiting") await act(p.id, "request_info");
          assert.equal((await act(p.id, "withdraw", "alice")).status, 200);
          assert.equal((await detail(p.id)).result, "withdrawn");
          assert.equal((await act(p.id, "reopen", "admin")).status, 200);
        }
        for (const result of [
          "resolved",
          "explained",
          "deferred",
          "duplicate",
        ]) {
          const p = await create();
          assert.equal(
            (await act(p.id, "close", "admin", { result })).status,
            200,
          );
          assert.equal((await detail(p.id)).result, result);
        }
      },
    );
    await t.test(
      "缺失或无效版本返回428，过期版本返回409，未授权动作不写入",
      async () => {
        const message = {
          action: "reply",
          body: "版本检查",
          request_key: randomUUID(),
        };
        for (const value of [undefined, "wrong"])
          assert.equal(
            (
              await req(
                `/feedback/${f.id}/messages`,
                message,
                "alice",
                "POST",
                value ? { "If-Match": value } : {},
              )
            ).status,
            428,
          );
        assert.equal((await act(f.id, "reply", "alice", {}, 0)).status, 409);
        assert.equal(
          (
            await req(`/feedback/${f.id}/messages`, message, "bob", "POST", {
              "If-Match": "1",
            })
          ).status,
          404,
        );
      },
    );
    await t.test(
      "同时回复仅接受一个版本；同一请求重试不重复；回复与结束竞争只成功一个",
      async () => {
        const version = (await detail(f.id)).revision;
        const results = await Promise.all([
          act(f.id, "reply", "alice", {}, version),
          act(f.id, "reply", "admin", {}, version),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        const v = (await detail(f.id)).revision,
          body = {
            action: "reply",
            body: "可重试消息",
            request_key: randomUUID(),
          },
          h = { "If-Match": String(v) };
        const retry = await Promise.all([
          req(`/feedback/${f.id}/messages`, body, "alice", "POST", h),
          req(`/feedback/${f.id}/messages`, body, "alice", "POST", h),
        ]);
        assert.deepEqual(
          retry.map((r) => r.status),
          [200, 200],
        );
        assert.equal(retry[0].body.message_id, retry[1].body.message_id);
        assert.equal(
          (
            await req(
              `/feedback/${f.id}/messages`,
              { ...body, body: "改变正文" },
              "alice",
              "POST",
              h,
            )
          ).status,
          409,
        );
        const v2 = (await detail(f.id)).revision;
        const race = await Promise.all([
          act(f.id, "reply", "alice", {}, v2),
          act(f.id, "close", "admin", { result: "explained" }, v2),
        ]);
        assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
      },
    );
    await t.test(
      "回复和状态历史不可改写或删除，读取不泄露请求指纹",
      async () => {
        const d = await detail(f.id),
          db = c.dbs.feedback;
        assert.equal(d.create_hash, undefined);
        assert.equal(d.create_key, undefined);
        assert.equal(d.messages[0].request_hash, undefined);
        for (const table of ["messages", "history"]) {
          await assert.rejects(
            db.run(`DELETE FROM ${table} WHERE feedback_id=?`, [f.id]),
          );
          await assert.rejects(
            db.run(`UPDATE ${table} SET id=id WHERE feedback_id=?`, [f.id]),
          );
        }
      },
    );
  });
  test("意见反馈：附件所有权、原子绑定、文件留存与清理", async (t) => {
    let attachment: any, feedback: any;
    await t.test(
      "暂存附件只归上传者所有，其他运维和用户无法读取或绑定",
      async () => {
        attachment = await upload();
        assert.equal(
          (await req(`/attachments/${attachment.id}/content`)).body,
          "反馈附件原文",
        );
        for (const actor of ["bob", "admin"]) {
          assert.equal(
            (
              await req(
                `/attachments/${attachment.id}/content`,
                undefined,
                actor,
              )
            ).status,
            404,
          );
          assert.equal(
            (
              await req(
                "/feedback",
                payload({ attachment_ids: [attachment.id] }),
                actor,
              )
            ).status,
            409,
          );
        }
        const duplicate = await req(
          "/feedback",
          payload({ attachment_ids: [attachment.id, attachment.id] }),
        );
        assert.equal(duplicate.status, 400);
      },
    );
    await t.test("混入无效附件时整笔回滚，修正后能提交并读取原文", async () => {
      const p = payload({ attachment_ids: [attachment.id, randomUUID()] });
      assert.equal((await req("/feedback", p)).status, 409);
      assert.equal(
        await c.dbs.feedback.one("SELECT id FROM feedback WHERE create_key=?", [
          p.request_key,
        ]),
        undefined,
      );
      assert.equal(
        (
          await c.dbs.feedback.one(
            "SELECT feedback_id FROM attachments WHERE id=?",
            [attachment.id],
          )
        ).feedback_id,
        null,
      );
      feedback = await create({ attachment_ids: [attachment.id] });
      for (const as of ["alice", "admin", "carol"])
        assert.equal(
          (await req(`/attachments/${attachment.id}/content`, undefined, as))
            .body,
          "反馈附件原文",
        );
      assert.equal(
        (await req(`/attachments/${attachment.id}/content`, undefined, "bob"))
          .status,
        404,
      );
      assert.equal(
        (await req(`/attachments/${attachment.id}`, {}, "alice", "DELETE"))
          .status,
        404,
      );
      assert.equal(
        (await req(`/attachments/${attachment.id}/content?download=1`)).headers
          .get("content-disposition")
          .startsWith("attachment"),
        true,
      );
      assert.equal(
        (await req(`/attachments/${attachment.id}/content`)).headers.get(
          "cache-control",
        ),
        "private, no-store",
      );
    });
    await t.test(
      "失败回复回滚版本和消息，文件仍可重新提交；结束与重开保留附件",
      async () => {
        const f = await upload(),
          before = await detail(feedback.id);
        assert.equal(
          (
            await act(feedback.id, "reply", "alice", {
              attachment_ids: [f.id, randomUUID()],
            })
          ).status,
          409,
        );
        const after = await detail(feedback.id);
        assert.equal(after.revision, before.revision);
        assert.equal(after.messages.length, before.messages.length);
        assert.equal(
          (await act(feedback.id, "reply", "alice", { attachment_ids: [f.id] }))
            .status,
          200,
        );
        await act(feedback.id, "close", "admin", { result: "explained" });
        await act(feedback.id, "reopen", "alice");
        assert.equal((await req(`/attachments/${f.id}/content`)).status, 200);
        assert.equal((await detail(feedback.id)).attachments.length, 2);
      },
    );
    await t.test(
      "取消与过期清理仅删除暂存文件，已绑定的历史文件保留",
      async () => {
        const a = await upload(),
          expired = await upload();
        assert.equal(
          (await req(`/attachments/${a.id}`, {}, "alice", "DELETE")).status,
          200,
        );
        assert.equal((await req(`/attachments/${a.id}/content`)).status, 404);
        await c.dbs.feedback.run(
          "UPDATE attachments SET expires_at=DATE_SUB(NOW(),INTERVAL 1 HOUR) WHERE id=?",
          [expired.id],
        );
        await upload();
        for(let attempt=0;attempt<40;attempt++){if(!await c.dbs.feedback.one("SELECT id FROM attachments WHERE id=?",[expired.id]))break;await new Promise(resolve=>setTimeout(resolve,25));}
        assert.equal(
          (await req(`/attachments/${expired.id}/content`)).status,
          404,
        );
        assert.equal(
          (await req(`/attachments/${attachment.id}/content`)).status,
          200,
        );
      },
    );
    await t.test(
      "对象写入后数据库失败会清理新文件，不遗留半条附件",
      async () => {
        const list = async () => (await readdir(c.dbs.feedback.objectsDirectory)).sort();
        const before = await list();
        await c.dbs.feedback.adminQuery(
          "CREATE TRIGGER test_feedback_attachment_failure BEFORE INSERT ON attachments FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Injected isolated test failure'",
        );
        try {
          const form = new FormData();
          form.set("file", new Blob(["rollback"]), "rollback.txt");
          assert.equal((await req("/attachments", form)).status, 500);
          assert.deepEqual(await list(), before);
        } finally {
          await c.dbs.feedback.adminQuery(
            "DROP TRIGGER test_feedback_attachment_failure",
          );
        }
      },
    );
  });
  test("意见反馈：每人独立未读、阅读快照与状态互不干扰", async (t) => {
    const f = await create({ title: "独立阅读" + randomUUID() });
    const unread = async (as: string) =>
      (await ok("/feedback?unread=1", undefined, as)).items.some(
        (i: any) => i.id === f.id,
      );
    await t.test("本人新建不提醒自己；运维各自阅读互不清除", async () => {
      assert.equal(await unread("alice"), false);
      assert.equal(await unread("admin"), true);
      assert.equal(await unread("carol"), true);
      const d = await detail(f.id, "admin");
      await ok(
        `/feedback/${f.id}/read`,
        { sequence: Number(d.last_sequence) },
        "admin",
      );
      assert.equal(await unread("admin"), false);
      assert.equal(await unread("carol"), true);
      assert.equal((await detail(f.id)).status, "pending");
      assert.equal((await detail(f.id)).revision, d.revision);
    });
    await t.test("读取旧快照不会吞掉新消息；阅读位置只能向前", async () => {
      const old = await detail(f.id);
      await act(f.id, "reply", "admin");
      assert.equal(await unread("alice"), true);
      assert.equal(await unread("admin"), false);
      await ok(`/feedback/${f.id}/read`, {
        sequence: Number(old.last_sequence),
      });
      assert.equal(await unread("alice"), true);
      const current = await detail(f.id);
      await ok(`/feedback/${f.id}/read`, {
        sequence: Number(current.last_sequence),
      });
      await ok(`/feedback/${f.id}/read`, {
        sequence: Number(old.last_sequence),
      });
      assert.equal(await unread("alice"), false);
      await act(f.id, "reply", "alice");
      assert.equal(await unread("alice"), false);
      assert.equal(await unread("admin"), true);
    });
    await t.test(
      "不能标记未来或其他反馈的阅读序号，补充与关闭均产生新进展",
      async () => {
        assert.equal(
          (
            await req(`/feedback/${f.id}/read`, {
              sequence: Number.MAX_SAFE_INTEGER,
            })
          ).status,
          400,
        );
        const other = await create();
        assert.equal(
          (
            await req(`/feedback/${f.id}/read`, {
              sequence: Number(other.sequence),
            })
          ).status,
          400,
        );
        await act(f.id, "request_info", "admin");
        assert.equal(await unread("alice"), true);
        const d = await detail(f.id);
        await ok(`/feedback/${f.id}/read`, {
          sequence: Number(d.last_sequence),
        });
        await act(f.id, "close", "admin", { result: "deferred" });
        assert.equal(await unread("alice"), true);
      },
    );
  });
}
