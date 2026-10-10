import {
  canReadExpense,
  canAccount,
  canReview,
  canApply,
  expenseActions,
} from "../shared/policy.ts";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createHttpApp, finishHttp } from "../../../packages/server/http.ts";
import {
  authenticate,
  identity,
  directory,
} from "../../../packages/server/identity.ts";
import {
  assert,
  id,
  textField,
  date,
  localDay,
  HttpError,
} from "../../../packages/server/core.ts";
import {
  upload,
  uploadName,
  contentType,
  sendObject,
} from "../../../packages/server/files.ts";
import {
  initStorage,
  putObject,
  deleteObject,
} from "../../../packages/server/storage.ts";
import { one, rows, run, transaction, type DB } from "./db.ts";
import { cents, money } from "./money.ts";
export const app = createHttpApp(),
  base = "/api/finance/v1";
const accountant = () => canAccount(identity());
const reviewer = () => canReview(identity());
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({ ok: true, module: "finance", api_version: 1 });
});
app.use(base, authenticate("finance"));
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
  // State changes recorded before the six-state workflow was introduced.
  "撤回申请",
  "作废草稿",
  "财务记账",
  "冲销记账",
  "财务退回修改",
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
    description: z.string().max(4000).default(""),
    project_id: z.uuid().nullable().default(null),
    items: z.array(itemSchema).min(1).max(100),
  })
  .strict();
async function projectReference(pid: string | null, cookie: string) {
  if (!pid) return { id: null, name: "", code: "" };
  let response: Response;
  try {
    response = await fetch(
      (process.env.OA_PROJECT_URL || "http://127.0.0.1:3003") +
        "/api/project/v1/references",
      { headers: { Cookie: cookie }, signal: AbortSignal.timeout(4000) },
    );
  } catch {
    throw new HttpError(503, "项目服务暂时不可用，请稍后关联项目");
  }
  assert(
    response.ok,
    "无法读取项目，请检查项目模块权限",
    response.status === 403 ? 403 : 503,
  );
  const projects = (await response.json()) as any[],
    p = projects.find((p) => p.id === pid);
  assert(p, "不能关联没有访问权限的项目", 403);
  return p;
}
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
app.get(base + "/bootstrap", async (_req, res) => {
  const candidates = await rows(
    "SELECT e.*, COALESCE((SELECT MAX(h.sequence) FROM expense_history h WHERE h.expense_id=e.id),0) AS revision FROM expenses e ORDER BY updated_at DESC",
  );
  const expenses = candidates.filter((e) => canReadExpense(identity(), e));
  res.json({
    user: identity(),
    users: directory(),
    categories: await rows("SELECT * FROM categories ORDER BY name"),
    expenses,
  });
});
app.get(base + "/summary", async (_req, res) => {
  const expenses = await rows(
    "SELECT applicant_id,status,payment_date FROM expenses",
  );
  const visible = expenses.filter((e) => canReadExpense(identity(), e));
  res.json({
    mine: visible.filter(
      (e) =>
        canApply(identity()) &&
        e.applicant_id === identity().id &&
        ["draft", "supplement"].includes(e.status),
    ).length,
    confirmation: visible.filter(
      (e) =>
        canApply(identity()) &&
        e.applicant_id === identity().id &&
        e.status === "posted",
    ).length,
    review: visible.filter((e) => expenseActions(identity(), e).review).length,
    posting: visible.filter((e) => expenseActions(identity(), e).post).length,
  });
});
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
  const p = await projectReference(data.project_id, req.headers.cookie || ""),
    eid = id(),
    code =
      "BX-" +
      localDay().replaceAll("-", "") +
      "-" +
      eid.slice(0, 8).toUpperCase();
  const result = await transaction(async (db) => {
    await run(
      "INSERT INTO expenses(id,code,title,description,applicant_id,project_id,project_name,project_code,total) VALUES(?,?,?,?,?,?,?,?,0.01)",
      [
        eid,
        code,
        data.title,
        data.description,
        identity().id,
        p.id,
        p.name,
        p.code,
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
      history: (
        await rows(
          "SELECT id,actor_id,action,note,created_at FROM expense_history WHERE expense_id=? ORDER BY sequence",
          [e.id],
          db,
        )
      ).filter((entry) => statusChangeActions.has(entry.action)),
      ledger: await rows(
        "SELECT * FROM ledger WHERE expense_id=? ORDER BY created_at",
        [e.id],
        db,
      ),
    };
  });
  res.json(detail);
});
app.patch(base + "/expenses/:id", async (req, res) => {
  const data = expenseSchema.parse(req.body),
    existing = await access(req.params.id as string);
  editable(existing);
  const p =
    data.project_id === existing.project_id
      ? {
          id: existing.project_id,
          name: existing.project_name,
          code: existing.project_code,
        }
      : await projectReference(data.project_id, req.headers.cookie || "");
  const result = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    editable(e);
    await run(
      "UPDATE expenses SET title=?,description=?,project_id=?,project_name=?,project_code=? WHERE id=?",
      [data.title, data.description, p.id, p.name, p.code, e.id],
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
      receipts.every((r) => r.expense_item_id),
      "请先将历史凭证关联到对应费用明细",
    );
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
    assert(
      reviewer() && e.applicant_id !== identity().id,
      "只有审核人员可以审核，且不能审核自己的报销",
      403,
    );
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
    assert(e.applicant_id !== identity().id, "不能办理自己的报销", 403);
    assert(e.status === "approved", "仅待财务报销单据可以办理", 409);
    await run(
      "INSERT INTO ledger(id,expense_id,kind,amount,posting_date,actor_id,reason) VALUES(?,?,'posting',?,?,?,?)",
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
    assert(e.applicant_id !== identity().id, "不能办理自己的报销", 403);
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
app.post(base + "/expenses/:id/report-payment", async (req, res) => {
  const data = z
    .object({ note: textField(1000) })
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
      expenseActions(identity(), e).report,
      "只有申请人可反馈待确认到账单据",
      403,
    );
    return (await history(db, e.id, "申请人反馈到账问题", data.note)).insertId;
  });
  res.json({ ok: true, revision });
});
// Old "posted" entries do not prove a payment occurred. Verify the payment without posting twice.
app.post(base + "/expenses/:id/verify-payment", async (req, res) => {
  assert(accountant(), "仅财务人员可以核对历史付款", 403);
  const data = paymentSchema.strict().parse(req.body);
  assert(data.payment_date <= localDay(), "报销日期不能晚于今天");
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    assert(
      expenseActions(identity(), e).verifyPayment,
      "此单无需历史付款核对",
      409,
    );
    await run(
      "UPDATE expenses SET payment_date=?,payment_reference=?,paid_at=NOW(),paid_by=? WHERE id=?",
      [data.payment_date, data.payment_reference, identity().id, e.id],
      db,
    );
    return (await history(db, e.id, "核对历史付款（不重复记账）", "", data))
      .insertId;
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
      key = `finance/${req.params.id}/${rid}/${name}`;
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
app.post(base + "/receipts/:id/assign", async (req, res) => {
  const data = z.object({ expense_item_id: z.uuid() }).strict().parse(req.body);
  const revision = await transaction(async (db) => {
    const r = await one(
      "SELECT * FROM receipts WHERE id=?",
      [req.params.id],
      db,
    );
    assert(r, "凭证不存在", 404);
    const e = await access(r.expense_id, db, "write", req.get("If-Match"));
    editable(e);
    assert(!r.expense_item_id, "此凭证已有对应费用明细", 409);
    const item = await one(
      "SELECT id,description FROM expense_items WHERE id=? AND expense_id=?",
      [data.expense_item_id, e.id],
      db,
    );
    assert(item, "费用明细不存在或不属于此报销单", 404);
    await run(
      "UPDATE receipts SET expense_item_id=? WHERE id=?",
      [item.id, r.id],
      db,
    );
    return (
      await history(db, e.id, "关联费用凭证", r.name, {
        expense_item_id: item.id,
        description: item.description,
      })
    ).insertId;
  });
  res.json({ ok: true, revision });
});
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
const ledgerFilter = z
  .object({
    from: date.optional(),
    to: date.optional(),
    category_id: z.uuid().optional(),
    applicant_id: z.uuid().optional(),
    project_id: z.uuid().optional(),
    format: z.literal("csv").optional(),
  })
  .strict();
app.get(base + "/ledger", async (req, res) => {
  assert(accountant() || reviewer(), "没有台账查看权限", 403);
  const q = ledgerFilter.parse(req.query);
  assert(!q.from || !q.to || q.from <= q.to, "结束日期不能早于开始日期");
  const conditions: string[] = [
      accountant()
        ? "e.status IN ('supplement','approved','posted','archived')"
        : "e.status <> 'draft'",
    ],
    params: any[] = [];
  for (const [key, col] of [
    ["from", "l.posting_date>="],
    ["to", "l.posting_date<="],
    ["applicant_id", "e.applicant_id="],
    ["project_id", "e.project_id="],
  ] as const)
    if (q[key]) {
      conditions.push(col + "?");
      params.push(q[key]);
    }
  if (q.category_id) {
    conditions.push("i.category_id=?");
    params.push(q.category_id);
  }
  const entries = await rows(
    `SELECT l.id,l.kind,l.posting_date,l.actor_id,l.reason,l.reversal_of,e.id AS expense_id,e.code,e.title,e.applicant_id,e.project_name,e.project_code,i.category_name,i.description,i.expense_date,IF(l.kind='reversal',-i.amount,i.amount) AS amount FROM ledger l JOIN expenses e ON e.id=l.expense_id JOIN expense_items i ON i.expense_id=e.id ${conditions.length ? "WHERE " + conditions.join(" AND ") : ""} ORDER BY l.posting_date DESC,l.created_at DESC,i.position`,
    params,
  );
  const total = entries.reduce(
    (sum, e) =>
      sum +
      (e.amount.startsWith("-") ? -cents(e.amount.slice(1)) : cents(e.amount)),
    0n,
  );
  if (q.format === "csv") {
    const cell = (v: any, index: number) =>
      '"' +
      (index === 8 && /^-?\d+\.\d{2}$/.test(String(v))
        ? String(v)
        : String(v ?? "").replace(/^[=+\-@\t\r]/, "'$&")
      ).replaceAll('"', '""') +
      '"';
    const lines = [
      [
        "记账日期",
        "报销单号",
        "摘要",
        "申请人",
        "项目",
        "费用类别",
        "发生日期",
        "明细",
        "金额（元）",
        "类型",
        "备注",
      ],
      ...entries.map((e) => [
        e.posting_date,
        e.code,
        e.title,
        directory().find((u) => u.id === e.applicant_id)?.name ||
          e.applicant_id,
        e.project_name,
        e.category_name,
        e.expense_date,
        e.description,
        e.amount,
        e.kind === "posting" ? "记账" : "冲销",
        e.reason,
      ]),
    ];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      "attachment; filename*=UTF-8''" + encodeURIComponent("费用台账.csv"),
    );
    res.send(
      "\uFEFF" + lines.map((row) => row.map(cell).join(",")).join("\r\n"),
    );
    return;
  }
  res.json({ entries, total: money(total) });
});
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await initStorage();
  app.listen(
    Number(process.env.PORT || 3006),
    process.env.HOST || "127.0.0.1",
    () => console.log("智慧财务服务已启动"),
  );
}
