import { canReadExpense, expenseActions } from "../shared/policy.ts";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createHttpApp, finishHttp } from "../../../packages/server/http.ts";
import {
  authenticate,
  identity,
  directory,
  checkPeople,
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
const accountant = () => ["admin", "accountant"].includes(identity().role);
const reviewer = () => ["admin", "reviewer"].includes(identity().role);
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
  assert(e.applicant_id === identity().id, "只有申请人可以修改报销单", 403);
  assert(
    ["draft", "rejected"].includes(e.status),
    "只有草稿或退回的报销单可以修改",
    409,
  );
}
function checkReviewer(uid: string, applicant: string) {
  checkPeople([uid]);
  assert(uid !== applicant, "审核人不能是申请人");
  assert(
    directory().some(
      (u) => u.id === uid && ["admin", "reviewer"].includes(u.role),
    ),
    "请选择有报销审核权限的成员",
  );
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
const itemSchema = z
  .object({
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
    reviewer_id: z.uuid(),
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
  let total = 0n;
  const normalized = items.map((item, i) => {
    const c = categories.find((c) => c.id === item.category_id);
    assert(c, "费用类别不存在或已停用");
    const value = cents(item.amount);
    assert(
      value > 0n && value <= 9999999999n,
      "单项金额须大于 0 且不超过 99,999,999.99",
    );
    assert(item.expense_date <= localDay(), "费用发生日期不能晚于今天");
    total += value;
    return {
      ...item,
      id: id(),
      category_name: c.name,
      amount: money(value),
      position: i,
    };
  });
  assert(total <= 999999999999n, "报销总金额超出上限");
  await run("DELETE FROM expense_items WHERE expense_id=?", [eid], db);
  for (const i of normalized)
    await run(
      "INSERT INTO expense_items(id,expense_id,category_id,category_name,expense_date,description,amount,position) VALUES(?,?,?,?,?,?,?,?)",
      [
        i.id,
        eid,
        i.category_id,
        i.category_name,
        i.expense_date,
        i.description,
        i.amount,
        i.position,
      ],
      db,
    );
  await run("UPDATE expenses SET total=? WHERE id=?", [money(total), eid], db);
  return normalized;
}
app.get(base + "/bootstrap", async (_req, res) => {
  const expenses = await rows(
    "SELECT e.*, COALESCE((SELECT MAX(h.sequence) FROM expense_history h WHERE h.expense_id=e.id),0) AS revision FROM expenses e" +
      (accountant()
        ? " WHERE applicant_id=? OR status NOT IN ('draft','cancelled')"
        : " WHERE applicant_id=? OR (reviewer_id=? AND ? IN ('admin','reviewer') AND status NOT IN ('draft','cancelled'))") +
      " ORDER BY updated_at DESC",
    accountant()
      ? [identity().id]
      : [identity().id, identity().id, identity().role],
  );
  res.json({
    user: identity(),
    users: directory(),
    categories: await rows("SELECT * FROM categories ORDER BY name"),
    expenses: expenses.map((e) => ({
      ...e,
      needs_reassignment:
        e.status === "submitted" &&
        !directory().some(
          (u) =>
            u.id === e.reviewer_id &&
            u.active &&
            ["admin", "reviewer"].includes(u.role),
        ),
    })),
  });
});
app.post(base + "/categories", async (req, res) => {
  assert(identity().role === "admin", "仅财务管理员可管理费用类别", 403);
  const data = z
      .object({ name: textField(60) })
      .strict()
      .parse(req.body),
    cid = id();
  await run("INSERT INTO categories(id,name) VALUES(?,?)", [cid, data.name]);
  res.status(201).json({ id: cid });
});
app.patch(base + "/categories/:id", async (req, res) => {
  assert(identity().role === "admin", "仅财务管理员可管理费用类别", 403);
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
  const data = expenseSchema.parse(req.body);
  checkReviewer(data.reviewer_id, identity().id);
  const p = await projectReference(data.project_id, req.headers.cookie || ""),
    eid = id(),
    code =
      "BX-" +
      localDay().replaceAll("-", "") +
      "-" +
      eid.slice(0, 8).toUpperCase();
  const revision = await transaction(async (db) => {
    await run(
      "INSERT INTO expenses(id,code,title,description,applicant_id,reviewer_id,project_id,project_name,project_code,total) VALUES(?,?,?,?,?,?,?,?,?,0.01)",
      [
        eid,
        code,
        data.title,
        data.description,
        identity().id,
        data.reviewer_id,
        p.id,
        p.name,
        p.code,
      ],
      db,
    );
    await saveItems(db, eid, data.items);
    return (await history(db, eid, "创建报销单")).insertId;
  });
  res.status(201).json({ id: eid, revision });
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
        "SELECT id,name,mime_type,size,created_at FROM receipts WHERE expense_id=?",
        [e.id],
        db,
      ),
      history: await rows(
        "SELECT id,actor_id,action,note,created_at FROM expense_history WHERE expense_id=? ORDER BY sequence",
        [e.id],
        db,
      ),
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
  checkReviewer(data.reviewer_id, existing.applicant_id);
  const p =
    data.project_id === existing.project_id
      ? {
          id: existing.project_id,
          name: existing.project_name,
          code: existing.project_code,
        }
      : await projectReference(data.project_id, req.headers.cookie || "");
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    editable(e);
    await run(
      "UPDATE expenses SET title=?,description=?,reviewer_id=?,project_id=?,project_name=?,project_code=? WHERE id=?",
      [
        data.title,
        data.description,
        data.reviewer_id,
        p.id,
        p.name,
        p.code,
        e.id,
      ],
      db,
    );
    await saveItems(db, e.id, data.items);
    return (await history(db, e.id, "修改报销单")).insertId;
  });
  res.json({ ok: true, revision });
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
    checkReviewer(e.reviewer_id, e.applicant_id);
    const receipts = await rows(
      "SELECT id,name,object_key,mime_type,size FROM receipts WHERE expense_id=?",
      [e.id],
      db,
    );
    assert(receipts.length, "请至少上传一份报销凭证");
    const items = await rows(
      "SELECT * FROM expense_items WHERE expense_id=? ORDER BY position",
      [e.id],
      db,
    );
    assert(items.length, "请添加费用明细");
    await run(
      "UPDATE expenses SET status='submitted',submitted_at=NOW(),reviewed_at=NULL WHERE id=?",
      [e.id],
      db,
    );
    return (await history(db, e.id, "提交审核", "", { ...e, items, receipts }))
      .insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/withdraw", async (req, res) => {
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    assert(e.applicant_id === identity().id, "只有申请人可撤回", 403);
    assert(e.status === "submitted", "只有待审核的报销可以撤回", 409);
    await run(
      "UPDATE expenses SET status='draft',submitted_at=NULL WHERE id=?",
      [e.id],
      db,
    );
    return (await history(db, e.id, "撤回申请")).insertId;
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
      reviewer() &&
        e.reviewer_id === identity().id &&
        e.applicant_id !== identity().id,
      "仅指定审核人可以审核，且不能审核自己的报销",
      403,
    );
    assert(e.status === "submitted", "报销状态已变化，请刷新", 409);
    await run(
      "UPDATE expenses SET status=?,reviewed_at=NOW() WHERE id=?",
      [data.approve ? "approved" : "rejected", e.id],
      db,
    );
    return (
      await history(db, e.id, data.approve ? "审核通过" : "退回修改", data.note)
    ).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/cancel", async (req, res) => {
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    editable(e);
    await run("UPDATE expenses SET status='cancelled' WHERE id=?", [e.id], db);
    return (await history(db, e.id, "作废草稿")).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/post", async (req, res) => {
  assert(accountant(), "没有财务记账权限", 403);
  const data = z
    .object({
      posting_date: date,
      note: z.string().trim().max(1000).default(""),
    })
    .strict()
    .parse(req.body);
  assert(data.posting_date <= localDay(), "记账日期不能晚于今天");
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    assert(e.applicant_id !== identity().id, "不能为自己的报销单记账", 403);
    assert(e.status === "approved", "只有审核通过的报销单可以记账", 409);
    await run(
      "INSERT INTO ledger(id,expense_id,kind,amount,posting_date,actor_id,reason) VALUES(?,?,'posting',?,?,?,?)",
      [id(), e.id, e.total, data.posting_date, identity().id, data.note],
      db,
    );
    await run("UPDATE expenses SET status='posted' WHERE id=?", [e.id], db);
    return (await history(db, e.id, "财务记账", data.note)).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/reverse", async (req, res) => {
  assert(accountant(), "没有财务记账权限", 403);
  const data = z
    .object({ posting_date: date, reason: textField(1000) })
    .strict()
    .parse(req.body);
  assert(data.posting_date <= localDay(), "冲销日期不能晚于今天");
  const revision = await transaction(async (db) => {
    const e = await access(
      req.params.id as string,
      db,
      "write",
      req.get("If-Match"),
    );
    assert(e.applicant_id !== identity().id, "不能冲销自己的报销单", 403);
    assert(e.status === "posted", "只有已记账的报销可以冲销", 409);
    const original = await one(
      "SELECT * FROM ledger WHERE expense_id=? AND kind='posting'",
      [e.id],
      db,
    );
    assert(
      original && data.posting_date >= original.posting_date,
      "冲销日期不能早于原记账日期",
    );
    await run(
      "INSERT INTO ledger(id,expense_id,kind,amount,posting_date,actor_id,reason,reversal_of) VALUES(?,?,'reversal',?,?,?,?,?)",
      [
        id(),
        e.id,
        money(-cents(e.total)),
        data.posting_date,
        identity().id,
        data.reason,
        original.id,
      ],
      db,
    );
    await run("UPDATE expenses SET status='reversed' WHERE id=?", [e.id], db);
    return (await history(db, e.id, "冲销记账", data.reason)).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/return", async (req, res) => {
  assert(accountant(), "没有财务处理权限", 403);
  const data = z
    .object({ reason: textField(1000) })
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
      expenseActions(identity(), e).return,
      "仅可退回他人待记账的报销单",
      409,
    );
    await run(
      "UPDATE expenses SET status='rejected',reviewed_at=NULL WHERE id=?",
      [e.id],
      db,
    );
    return (await history(db, e.id, "财务退回修改", data.reason)).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(base + "/expenses/:id/reassign", async (req, res) => {
  assert(identity().role === "admin", "仅财务管理员可移交审核", 403);
  const data = z
    .object({ reviewer_id: z.uuid(), reason: textField(1000) })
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
      expenseActions(identity(), e).reassign,
      "仅可移交他人待审核的报销单",
      409,
    );
    checkReviewer(data.reviewer_id, e.applicant_id);
    assert(data.reviewer_id !== e.reviewer_id, "请选择另一位审核人");
    await run(
      "UPDATE expenses SET reviewer_id=? WHERE id=?",
      [data.reviewer_id, e.id],
      db,
    );
    const before =
      directory().find((u) => u.id === e.reviewer_id)?.name || e.reviewer_id;
    const after =
      directory().find((u) => u.id === data.reviewer_id)?.name ||
      data.reviewer_id;
    return (
      await history(
        db,
        e.id,
        "移交审核",
        before + " → " + after + "；" + data.reason,
        { from: e.reviewer_id, to: data.reviewer_id },
      )
    ).insertId;
  });
  res.json({ ok: true, revision });
});
app.post(
  base + "/expenses/:id/receipts",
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
        editable(e);
        const count = await one(
          "SELECT COUNT(*) AS n FROM receipts WHERE expense_id=?",
          [e.id],
          db,
        );
        assert(count.n < 30, "每笔报销最多 30 份凭证");
        await putObject(key, req.file!.buffer, contentType(name));
        stored = true;
        await run(
          "INSERT INTO receipts(id,expense_id,name,object_key,mime_type,size,uploaded_by) VALUES(?,?,?,?,?,?,?)",
          [
            rid,
            e.id,
            name,
            key,
            contentType(name),
            req.file!.size,
            identity().id,
          ],
          db,
        );
        return (await history(db, e.id, "上传凭证", name)).insertId;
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
  assert(accountant(), "没有台账查看权限", 403);
  const q = ledgerFilter.parse(req.query);
  assert(!q.from || !q.to || q.from <= q.to, "结束日期不能早于开始日期");
  const conditions: string[] = [],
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
