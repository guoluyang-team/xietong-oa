import { exposeTelemetry } from "../../../packages/server/telemetry.ts";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  assert,
  date,
  id,
  localDay,
  textField,
} from "../../../packages/server/core.ts";
import {
  contentType,
  sendObject,
  upload,
  uploadName,
} from "../../../packages/server/files.ts";
import { createHttpApp, finishHttp } from "../../../packages/server/http.ts";
import {
  authenticate,
  directory,
  identity,
} from "../../../packages/server/identity.ts";
import {
  historyRows,
  personName,
  sendRecord,
} from "../../../packages/server/record-export.ts";
import {
  deleteObject,
  initStorage,
  putObject,
} from "../../../packages/server/storage.ts";
import { teamObjectKey } from "../../../packages/server/team-context.ts";
import release from "../package.json";
import {
  canAccount,
  canApply,
  canReadExpense,
  canReview,
} from "../shared/policy.ts";
import { one, rows, run, transaction, type DB } from "./db.ts";
import { initializeCategories } from "./defaults.ts";
import { registerFinanceLists } from "./lists.ts";
import { cents, money } from "./money.ts";
import { registerPayments } from "./payments.ts";
export const app = createHttpApp(),
  base = "/api/finance/v1/teams/:teamId";
const accountant = () => canAccount(identity());
const reviewer = () => canReview(identity());
exposeTelemetry(app, "finance", release.version, () => one("SELECT 1"), true);
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({
    ok: true,
    module: "finance",
    version: release.version,
    api_version: 1,
  });
});
app.use(base, authenticate("finance"));
registerFinanceLists(app);
async function access(
  eid: string,
  db?: DB,
  lock: false | "read" | "write" = false,
  expected?: string,
) {
  const e = await one(
    "SELECT * FROM expenses WHERE id=?" + (lock ? " FOR UPDATE" : ""),
    [eid],
    db,
  );
  assert(e, "报销单不存在", 404);
  assert(canReadExpense(identity(), e), "无权访问此报销单", 403);
  const latest = await one(
    "SELECT sequence FROM expense_history WHERE expense_id=? ORDER BY sequence DESC LIMIT 1" +
      (lock ? " FOR UPDATE" : ""),
    [eid],
    db,
  );
  e.revision = latest?.sequence || 0;
  if (lock === "write") {
    assert(
      expected !== undefined && /^\d+$/.test(expected),
      "请先刷新报销单后再操作",
      428,
    );
    assert(
      String(e.revision) === expected,
      "报销单已被更新，请重新打开后再操作",
      409,
    );
  }
  return e;
}
function editable(e: any) {
  assert(canApply(identity()), "当前账号不能提交报销申请", 403);
  assert(e.applicant_id === identity().id, "只有申请人可以修改报销单", 403);
  assert(e.status === "draft", "只有草稿可以修改", 409);
}
async function history(
  db: DB,
  eid: string,
  action: string,
  note = "",
  snapshot: any = null,
) {
  return await run(
    "INSERT INTO expense_history(id,expense_id,actor_id,action,note,snapshot) VALUES(?,?,?,?,?,?)",
    [
      id(),
      eid,
      identity().id,
      action,
      note,
      snapshot ? JSON.stringify(snapshot) : null,
    ],
    db,
  );
}
// Keep technical audit entries for revision checks, but expose only workflow transitions.
const statusChangeActions = new Set([
  "提交审核",
  "审核通过",
  "退回修改",
  "财务退回草稿（需重新审核）",
  "财务退回补充材料（无需重审）",
  "提交补充材料，交财务办理",
  "完成报销并记账",
  "申请人确认到账，单据归档",
]);
const itemSchema = z
  .object({
    id: z.uuid().optional(),
    category_id: z.uuid(),
    expense_date: date,
    description: textField(300),
    amount: z.string(),
  })
  .strict();
const expenseSchema = z
  .object({
    title: textField(160),
    project_name: z.string().trim().max(160).default(""),
    description: z.string().max(4000).default(""),
    items: z.array(itemSchema).min(1).max(100),
  })
  .strict();

async function saveItems(
  db: DB,
  eid: string,
  items: z.infer<typeof itemSchema>[],
) {
  const categories = await rows(
    "SELECT * FROM categories WHERE active=1",
    [],
    db,
  );
  const existing = await rows(
    "SELECT id FROM expense_items WHERE expense_id=?",
    [eid],
    db,
  );
  const retained = new Set<string>();
  let total = 0n;
  const normalized = items.map((item, position) => {
    const c = categories.find((c) => c.id === item.category_id);
    assert(c, "费用类别不存在或已停用");
    if (item.id) {
      assert(
        existing.some((i) => i.id === item.id),
        "费用明细不属于此报销单",
        403,
      );
      assert(!retained.has(item.id), "费用明细不能重复");
      retained.add(item.id);
    }
    const value = cents(item.amount);
    assert(
      value > 0n && value <= 9999999999n,
      "单项金额须大于 0 且不超过 99,999,999.99",
    );
    assert(item.expense_date <= localDay(), "费用发生日期不能晚于今天");
    total += value;
    return {
      ...item,
      id: item.id || id(),
      category_name: c.name,
      amount: money(value),
      position,
    };
  });
  assert(total <= 999999999999n, "报销总金额超出上限");
  for (const old of existing) {
    if (retained.has(old.id)) continue;
    const receipt = await one(
      "SELECT id FROM receipts WHERE expense_item_id=? LIMIT 1",
      [old.id],
      db,
    );
    assert(!receipt, "请先移除此费用明细下的凭证，再删除明细", 409);
    await run("DELETE FROM expense_items WHERE id=?", [old.id], db);
  }
  for (const i of normalized) {
    const values = [
      i.category_id,
      i.category_name,
      i.expense_date,
      i.description,
      i.amount,
      i.position,
    ];
    if (retained.has(i.id))
      await run(
        "UPDATE expense_items SET category_id=?,category_name=?,expense_date=?,description=?,amount=?,position=? WHERE id=? AND expense_id=?",
        [...values, i.id, eid],
        db,
      );
    else
      await run(
        "INSERT INTO expense_items(category_id,category_name,expense_date,description,amount,position,id,expense_id) VALUES(?,?,?,?,?,?,?,?)",
        [...values, i.id, eid],
        db,
      );
  }
  await run("UPDATE expenses SET total=? WHERE id=?", [money(total), eid], db);
  return normalized;
}
app.get(
  base + "/bootstrap",
  async (_req, _res, next) => {
    await initializeCategories();
    next();
  },
  async (_req, res) => {
    res.json({
      user: identity(),
      users: directory(),
      categories: await rows("SELECT * FROM categories ORDER BY name"),
    });
  },
);
app.post(base + "/categories", async (req, res) => {
  assert(reviewer(), "仅审核与管理人员可管理费用类别", 403);
  const data = z
      .object({ name: textField(60) })
      .strict()
      .parse(req.body),
    cid = id();
  await run("INSERT INTO categories(id,name) VALUES(?,?)", [cid, data.name]);
  res.status(201).json({ id: cid });
});
app.patch(base + "/categories/:id", async (req, res) => {
  assert(reviewer(), "仅审核与管理人员可管理费用类别", 403);
  const data = z
    .object({ name: textField(60), active: z.boolean() })
    .strict()
    .parse(req.body);
  const result = await run("UPDATE categories SET name=?,active=? WHERE id=?", [
    data.name,
    data.active,
    req.params.id,
  ]);
  assert(result.affectedRows, "费用类别不存在", 404);
  res.json({ ok: true });
});
app.post(base + "/expenses", async (req, res) => {
  assert(canApply(identity()), "只有申请人账号可以新建报销单", 403);
  const data = expenseSchema.parse(req.body);
  const eid = id(),
    code =
      "BX-" +
      localDay().replaceAll("-", "") +
      "-" +
      eid.slice(0, 8).toUpperCase();
  const result = await transaction(async (db) => {
    await run(
      "INSERT INTO expenses(id,code,title,project_name,description,applicant_id,total) VALUES(?,?,?,?,?,?,0.01)",
      [
        eid,
        code,
        data.title,
        data.project_name,
        data.description,
        identity().id,
      ],
      db,
    );
    const items = await saveItems(db, eid, data.items);
    return { items, revision: (await history(db, eid, "创建报销单")).insertId };
  });
  res.status(201).json({ id: eid, ...result });
});
app.get(base + "/expenses/:id", async (req, res) => {
  // Keep the fields, attachments, history and revision on the same committed version.
  const detail = await transaction(async (db) => {
    const e = await access(req.params.id as string, db, "read");
    const entries = await rows(
      "SELECT id,actor_id,action,note,created_at FROM expense_history WHERE expense_id=? ORDER BY sequence",
      [e.id],
      db,
    );
    return {
      ...e,
      items: await rows(
        "SELECT * FROM expense_items WHERE expense_id=? ORDER BY position",
        [e.id],
        db,
      ),
      receipts: await rows(
        "SELECT id,expense_item_id,name,mime_type,size,kind,supplement_round,created_at FROM receipts WHERE expense_id=?",
        [e.id],
        db,
      ),
      history: entries.filter((entry) => statusChangeActions.has(entry.action)),
      ledger: await rows(
        "SELECT * FROM ledger WHERE expense_id=? ORDER BY created_at",
        [e.id],
        db,
      ),
    };
  });
  if (req.query.format) {
    await sendRecord(
      req,
      res,
      {
        title: "报销单 " + detail.code,
        fields: {
          主题: detail.title,
          状态: (
            {
              draft: "草稿",
              submitted: "待审核",
              supplement: "待补充材料",
              approved: "待财务报销",
              posted: "待确认到账",
              archived: "已归档",
            } as any
          )[detail.status],
          申请人: personName(detail.applicant_id),
          项目名称: detail.project_name || "—",
          说明: detail.description,
          总金额: detail.total,
          ...(detail.return_reason
            ? { 退回或补充要求: detail.return_reason }
            : {}),
          ...(detail.supplement_note
            ? { 补充说明: detail.supplement_note }
            : {}),
          ...(detail.payment_date
            ? {
                付款日期: detail.payment_date,
                银行流水: detail.payment_reference,
              }
            : {}),
          ...(detail.confirmed_at ? { 确认到账时间: detail.confirmed_at } : {}),
        },
        sections: [
          {
            title: "费用明细",
            rows: detail.items.map((i: any) => ({
              类别: i.category_name,
              日期: i.expense_date,
              内容: i.description,
              金额: i.amount,
            })),
          },
          { title: "处理记录", rows: historyRows(detail.history) },
        ],
      },
      await rows(
        "SELECT name,object_key FROM receipts WHERE expense_id=? ORDER BY created_at,id",
        [detail.id],
      ),
    );
    return;
  }
  res.json(detail);
});
app.patch(base + "/expenses/:id", async (req, res) => {
  const data = expenseSchema.parse(req.body),
    existing = await access(req.params.id as string);
  editable(existing);
  const result = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    editable(e);
    await run(
      "UPDATE expenses SET title=?,project_name=?,description=? WHERE id=?",
      [data.title, data.project_name, data.description, e.id],
      db,
    );
    const items = await saveItems(db, e.id, data.items);
    return {
      items,
      revision: (await history(db, e.id, "修改报销单")).insertId,
    };
  });
  res.json({ ok: true, ...result });
});
app.post(base + "/expenses/:id/submit", async (req, res) => {
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    editable(e);
    const receipts = await rows(
      "SELECT id,expense_item_id,name,object_key,mime_type,size FROM receipts WHERE expense_id=?",
      [e.id],
      db,
    );

    const items = await rows(
      "SELECT * FROM expense_items WHERE expense_id=? ORDER BY position",
      [e.id],
      db,
    );
    assert(items.length, "请添加费用明细");
    assert(
      items.every((i) => receipts.some((r) => r.expense_item_id === i.id)),
      "每项费用明细至少需要一份凭证",
    );
    await run(
      "UPDATE expenses SET status='submitted',submitted_at=NOW(),reviewed_at=NULL,reviewed_by=NULL,return_reason='' WHERE id=?",
      [e.id],
      db,
    );
    return (await history(db, e.id, "提交审核", "", { ...e, items, receipts }))
      .insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/review", async (req, res) => {
  const data = z
    .object({
      approve: z.boolean(),
      note: z.string().trim().max(1000).default(""),
    })
    .strict()
    .parse(req.body);
  assert(data.approve || data.note, "请填写退回原因");
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    assert(reviewer(), "只有审核人员可以审核", 403);
    assert(e.status === "submitted", "报销状态已变化，请刷新", 409);
    await run(
      "UPDATE expenses SET status=?,reviewed_at=IF(?,NOW(),NULL),reviewed_by=?,return_reason=? WHERE id=?",
      [
        data.approve ? "approved" : "draft",
        data.approve,
        identity().id,
        data.approve ? "" : data.note,
        e.id,
      ],
      db,
    );
    return (
      await history(db, e.id, data.approve ? "审核通过" : "退回修改", data.note)
    ).insertId;
  });
  res.json({ ok: true, revision });
});
const paymentSchema = z.object({
  payment_date: date,
  payment_reference: textField(240),
});
app.post(base + "/expenses/:id/post", async (req, res) => {
  assert(accountant(), "仅财务人员可以办理报销和记账", 403);
  const data = paymentSchema
    .extend({
      posting_date: date,
      note: z.string().trim().max(1000).default(""),
    })
    .strict()
    .parse(req.body);
  assert(
    data.posting_date <= localDay() && data.payment_date <= localDay(),
    "报销或记账日期不能晚于今天",
  );
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    assert(e.status === "approved", "仅待财务报销单据可以办理", 409);
    await run(
      "INSERT INTO ledger(id,expense_id,amount,posting_date,actor_id,reason) VALUES(?,?,?,?,?,?)",
      [id(), e.id, e.total, data.posting_date, identity().id, data.note],
      db,
    );
    await run(
      "UPDATE expenses SET status='posted',payment_date=?,payment_reference=?,paid_at=NOW(),paid_by=?,return_reason='' WHERE id=?",
      [data.payment_date, data.payment_reference, identity().id, e.id],
      db,
    );
    return (
      await history(db, e.id, "完成报销并记账", data.note, {
        ...data,
        amount: e.total,
      })
    ).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/return", async (req, res) => {
  assert(accountant(), "仅财务人员可以退回财务单据", 403);
  const data = z
    .object({ mode: z.enum(["draft", "supplement"]), reason: textField(1000) })
    .strict()
    .parse(req.body);
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    assert(
      e.status === "approved" ||
        (e.status === "supplement" && data.mode === "draft"),
      "当前状态不能执行此退回",
      409,
    );
    await run(
      "UPDATE expenses SET status=?,return_reason=?,reviewed_at=IF(?='draft',NULL,reviewed_at),supplement_note='',supplement_round=supplement_round+IF(?='supplement',1,0) WHERE id=?",
      [data.mode, data.reason, data.mode, data.mode, e.id],
      db,
    );
    return (
      await history(
        db,
        e.id,
        data.mode === "draft"
          ? "财务退回草稿（需重新审核）"
          : "财务退回补充材料（无需重审）",
        data.reason,
      )
    ).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/supplement", async (req, res) => {
  const data = z
    .object({ note: z.string().trim().max(4000).default("") })
    .strict()
    .parse(req.body);
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    assert(
      canApply(identity()) && e.applicant_id === identity().id,
      "只有申请人可以补充材料",
      403,
    );
    assert(e.status === "supplement", "当前单据不在补充材料阶段", 409);
    const added = await rows(
      "SELECT id,name,object_key FROM receipts WHERE expense_id=? AND kind='supplement' AND supplement_round=?",
      [e.id, e.supplement_round],
      db,
    );
    assert(data.note || added.length, "请填写补充说明或上传本次补充材料");
    await run(
      "UPDATE expenses SET status='approved',supplement_note=?,return_reason='' WHERE id=?",
      [data.note, e.id],
      db,
    );
    return (
      await history(db, e.id, "提交补充材料，交财务办理", data.note, {
        receipts: added,
        round: e.supplement_round,
      })
    ).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/confirm", async (req, res) => {
  z.object({}).strict().parse(req.body);
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    assert(
      canApply(identity()) && e.applicant_id === identity().id,
      "只有申请人本人可以确认到账",
      403,
    );
    assert(
      e.status === "posted" && e.payment_date,
      "只有已完成报销的待确认单据可以确认",
      409,
    );
    await run(
      "UPDATE expenses SET status='archived',confirmed_at=NOW() WHERE id=?",
      [e.id],
      db,
    );
    return (await history(db, e.id, "申请人确认到账，单据归档")).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(
  base + "/expenses/:id/items/:itemId/receipts",
  upload.single("file"),
  async (req, res) => {
    assert(req.file, "请选择凭证文件");
    const rid = id(),
      name = uploadName(req.file),
      key = teamObjectKey("finance", `${req.params.id}/${rid}/${name}`);
    let stored = false;
    let revision = 0;
    try {
      revision = await transaction(async (db) => {
        const e = await access(
          req.params.id as string,
          db,
          "write",
          req.get("If-Match"),
        );
        assert(
          canApply(identity()) && e.applicant_id === identity().id,
          "只有申请人可以上传材料",
          403,
        );
        const item = await one(
          "SELECT id,description FROM expense_items WHERE id=? AND expense_id=?",
          [req.params.itemId, e.id],
          db,
        );
        assert(item, "费用明细不存在或不属于此报销单", 404);
        assert(
          ["draft", "supplement"].includes(e.status),
          "当前状态不能上传材料",
          409,
        );
        const count = await one(
          "SELECT COUNT(*) AS n FROM receipts WHERE expense_item_id=?",
          [item.id],
          db,
        );
        assert(count.n < 30, "每项费用最多 30 份凭证");
        await putObject(key, req.file!.buffer, contentType(name));
        stored = true;
        await run(
          "INSERT INTO receipts(id,expense_id,expense_item_id,name,object_key,mime_type,size,uploaded_by,kind,supplement_round) VALUES(?,?,?,?,?,?,?,?,?,?)",
          [
            rid,
            e.id,
            item.id,
            name,
            key,
            contentType(name),
            req.file!.size,
            identity().id,
            e.status === "supplement" ? "supplement" : "original",
            e.status === "supplement" ? e.supplement_round : 0,
          ],
          db,
        );
        return (
          await history(
            db,
            e.id,
            e.status === "supplement" ? "上传补充材料" : "上传凭证",
            name,
            { expense_item_id: item.id, description: item.description },
          )
        ).insertId;
      });
    } catch (e) {
      if (stored) await deleteObject(key).catch(() => {});
      throw e;
    }
    res.status(201).json({ id: rid, revision });
  },
);
app.delete(base + "/receipts/:id", async (req, res) => {
  const revision = await transaction(async (db) => {
    const r = await one(
      "SELECT * FROM receipts WHERE id=?",
      [req.params.id],
      db,
    );
    assert(r, "凭证不存在", 404);
    const e = await access(r.expense_id, db, "write", req.get("If-Match"));
    editable(e);
    await run("DELETE FROM receipts WHERE id=?", [r.id], db);
    return (await history(db, e.id, "移除凭证", r.name)).insertId;
  });
  res.json({ ok: true, revision });
});
app.get(base + "/receipts/:id/content", async (req, res) => {
  const r = await one("SELECT * FROM receipts WHERE id=?", [req.params.id]);
  assert(r, "凭证不存在", 404);
  await access(r.expense_id);
  await sendObject(
    res,
    r.object_key,
    r.name,
    r.mime_type,
    req.query.download === "1",
  );
});
registerPayments(app);
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url))
  void (async () => {
    await initStorage();
    app.listen(
      Number(process.env.PORT || 3006),
      process.env.HOST || "127.0.0.1",
      () => console.log("智慧财务服务已启动"),
    );
  })();
