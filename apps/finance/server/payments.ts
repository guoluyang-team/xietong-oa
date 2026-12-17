import type { Express } from "express";
import multer from "multer";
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
import { directory, identity } from "../../../packages/server/identity.ts";
import {
  historyRows,
  personName,
  sendRecord,
} from "../../../packages/server/record-export.ts";
import { deleteObject, putObject } from "../../../packages/server/storage.ts";
import { teamObjectKey } from "../../../packages/server/team-context.ts";
import { canReadPayment, paymentActions } from "../shared/payments.ts";
import { canAccount, canApply, canReview } from "../shared/policy.ts";
import { one, rows, run, transaction, type DB } from "./db.ts";
import { cents, money } from "./money.ts";

const base = "/api/finance/v1/teams/:teamId";
const bankUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 30, fields: 4 },
});
const transitions = new Set([
  "提交付款申请",
  "财务退回修改",
  "财务要求补充材料",
  "提交补充材料",
  "付款记账并归档",
  "付款记账，待补发票",
  "提交冲账发票",
  "退回冲账发票",
  "冲账完成并归档",
]);
async function access(pid: string, db?: DB, lock = false, expected?: string) {
  const p = await one(
    "SELECT * FROM payment_requests WHERE id=?" + (lock ? " FOR UPDATE" : ""),
    [pid],
    db,
  );
  assert(p && !p.deleted_at, "付款申请不存在", 404);
  assert(canReadPayment(identity(), p), "无权访问此付款申请", 403);
  p.revision = (
    await one(
      "SELECT COALESCE(MAX(sequence),0) AS revision FROM payment_history WHERE payment_id=?",
      [pid],
      db,
    )
  ).revision;
  if (expected !== undefined || lock) {
    assert(
      expected !== undefined && /^\d+$/.test(expected),
      "请先刷新付款申请后再操作",
      428,
    );
    assert(
      String(p.revision) === expected,
      "付款申请已更新，请重新打开后再操作",
      409,
    );
  }
  return p;
}
async function history(
  db: DB,
  pid: string,
  action: string,
  note = "",
  snapshot: any = null,
) {
  return (
    await run(
      "INSERT INTO payment_history(id,payment_id,actor_id,action,note,snapshot) VALUES(?,?,?,?,?,?)",
      [
        id(),
        pid,
        identity().id,
        action,
        note,
        snapshot ? JSON.stringify(snapshot) : null,
      ],
      db,
    )
  ).insertId;
}
const requestSchema = z
  .object({
    purpose: textField(1000),
    project_name: z.string().trim().max(160).default(""),
    payee_name: z.string().trim().max(160).default(""),
    bank_name: z.string().trim().max(200).default(""),
    bank_account: z.string().trim().max(60).default(""),
    expected_date: date.nullable().default(null),
    invoice_number: z.string().trim().max(120).default(""),
    invoice_mode: z.enum(["with_invoice", "after_payment"]),
    category_id: z.uuid(),
    amount: z.string(),
  })
  .strict();
async function paymentFields(db: DB, data: z.infer<typeof requestSchema>) {
  assert(
    data.invoice_mode !== "after_payment" || !data.invoice_number,
    "付款后补交发票时，发票号码应留空",
  );
  const category = await one(
    "SELECT * FROM categories WHERE id=? AND active=1",
    [data.category_id],
    db,
  );
  assert(category, "款项类别不存在或已停用");
  const value = cents(data.amount);
  assert(
    value > 0n && value <= 999999999999n,
    "付款金额须大于 0 且不超过 9,999,999,999.99",
  );
  return [data.category_id, category.name, money(value)];
}
async function snapshot(db: DB, p: any) {
  return {
    ...p,
    attachments: await rows(
      "SELECT * FROM payment_attachments WHERE payment_id=? ORDER BY created_at,id",
      [p.id],
      db,
    ),
  };
}
export function registerPayments(app: Express) {
  app.post(base + "/payments", async (req, res) => {
    assert(canApply(identity()), "当前账号不能新建付款申请", 403);
    const data = requestSchema.parse(req.body);
    const pid = id();
    const result = await transaction(async (db) => {
      const fields = await paymentFields(db, data);
      await run(
        "INSERT INTO payment_requests(id,code,purpose,project_name,applicant_id,expected_date,invoice_number,invoice_mode,payee_name,bank_name,bank_account,category_id,category_name,total) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
          pid,
          "DG-" +
            localDay().replaceAll("-", "") +
            "-" +
            pid.slice(0, 8).toUpperCase(),
          data.purpose,
          data.project_name,
          identity().id,
          data.expected_date,
          data.invoice_number,
          data.invoice_mode,
          data.payee_name,
          data.bank_name,
          data.bank_account,
          ...fields,
        ],
        db,
      );
      return { revision: await history(db, pid, "创建付款申请") };
    });
    res.status(201).json({ id: pid, ...result });
  });
  app.get(base + "/payments/:id", async (req, res) => {
    const detail = await transaction(async (db) => {
      // A row lock keeps document fields and revision consistent with its attachments.
      const p = await one(
        "SELECT * FROM payment_requests WHERE id=? FOR UPDATE",
        [req.params.id],
        db,
      );
      assert(p && !p.deleted_at, "付款申请不存在", 404);
      assert(canReadPayment(identity(), p), "无权访问此付款申请", 403);
      const events = await rows(
        "SELECT id,sequence,actor_id,action,note,created_at FROM payment_history WHERE payment_id=? ORDER BY sequence",
        [p.id],
        db,
      );
      return {
        ...(await snapshot(db, p)),
        revision: events.at(-1)?.sequence || 0,
        history: events.filter((h) => transitions.has(h.action)),
        ledger: await rows(
          "SELECT * FROM payment_ledger WHERE payment_id=?",
          [p.id],
          db,
        ),
      };
    });
    if (req.query.format) {
      await sendRecord(
        req,
        res,
        {
          title: "付款申请 " + detail.code,
          fields: {
            付款事由: detail.purpose,
            项目名称: detail.project_name || "—",
            申请人: personName(detail.applicant_id),
            状态: (
              {
                draft: "草稿",
                supplement: "待补充材料",
                approved: "待财务支付",
                invoice_pending: "待补发票",
                writeoff: "待财务冲账",
                archived: "已归档",
              } as any
            )[detail.status],
            "收款单位（账户户名）": detail.payee_name,
            开户银行及支行: detail.bank_name,
            银行账号: detail.bank_account,
            "金额（元）": detail.total,
            费用类别: detail.category_name,
            期望日期: detail.expected_date,
            发票方式:
              detail.invoice_mode === "after_payment"
                ? "付款后补交"
                : "付款前提供",
            发票号码: detail.invoice_number,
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
          },
          sections: [{ title: "处理记录", rows: historyRows(detail.history) }],
        },
        await rows(
          "SELECT name,object_key FROM payment_attachments WHERE payment_id=? ORDER BY created_at,id",
          [detail.id],
        ),
      );
      return;
    }
    res.json(detail);
  });
  app.patch(base + "/payments/:id", async (req, res) => {
    const data = requestSchema.parse(req.body),
      existing = await access(req.params.id as string);
    assert(
      paymentActions(identity(), existing).edit,
      "只有申请人可编辑自己的草稿",
      403,
    );
    const result = await transaction(async (db) => {
      const p = await access(existing.id, db, true, req.get("If-Match"));
      assert(paymentActions(identity(), p).edit, "当前付款申请不能编辑", 409);
      const fields = await paymentFields(db, data);
      await run(
        "UPDATE payment_requests SET purpose=?,project_name=?,payee_name=?,bank_name=?,bank_account=?,expected_date=?,invoice_number=?,invoice_mode=?,category_id=?,category_name=?,total=? WHERE id=?",
        [
          data.purpose,
          data.project_name,
          data.payee_name,
          data.bank_name,
          data.bank_account,
          data.expected_date,
          data.invoice_number,
          data.invoice_mode,
          ...fields,
          p.id,
        ],
        db,
      );
      return { revision: await history(db, p.id, "修改付款申请") };
    });
    res.json(result);
  });
  app.delete(base + "/payments/:id", async (req, res) => {
    const existing = await access(req.params.id as string);
    const revision = await transaction(async (db) => {
      const p = await access(existing.id, db, true, req.get("If-Match"));
      assert(
        paymentActions(identity(), p).remove && !p.submitted_at && !p.paid_at,
        "只有未提交的草稿可以删除",
        403,
      );
      await run(
        "UPDATE payment_requests SET deleted_at=NOW() WHERE id=?",
        [p.id],
        db,
      );
      return history(db, p.id, "删除未提交草稿");
    });
    res.json({ revision });
  });
  app.post(base + "/payments/:id/submit", async (req, res) => {
    z.object({}).strict().parse(req.body);
    const revision = await transaction(async (db) => {
      const p = await access(
        req.params.id as string,
        db,
        true,
        req.get("If-Match"),
      );
      assert(
        paymentActions(identity(), p).submit,
        "只有申请人可提交自己的草稿",
        403,
      );
      assert(
        p.payee_name && p.bank_name && p.bank_account,
        "请完整填写收款单位（账户户名）、开户银行和银行账号",
      );
      assert(/^[0-9\s-]{6,60}$/.test(p.bank_account), "请核对银行账号");
      const s = await snapshot(db, p);
      assert(
        s.attachments.some((a: any) => a.document_type === "contract"),
        "请上传合同文件",
      );
      if (p.invoice_mode === "with_invoice") {
        assert(p.invoice_number, "请填写发票号码");
        assert(
          s.attachments.some((a: any) => a.document_type === "invoice"),
          "请上传发票文件",
        );
      } else {
        assert(
          !s.attachments.some((a: any) => a.document_type === "invoice"),
          "付款后补交发票时，请先移除已上传的发票文件",
        );
      }
      await run(
        "UPDATE payment_requests SET status='approved',submitted_at=NOW(),return_reason='' WHERE id=?",
        [p.id],
        db,
      );
      return history(db, p.id, "提交付款申请", "", s);
    });
    res.json({ revision });
  });
  app.post(base + "/payments/:id/return", async (req, res) => {
    assert(canAccount(identity()), "只有财务人员可退回付款申请", 403);
    const data = z
      .object({
        mode: z.enum(["draft", "supplement"]),
        reason: textField(1000),
      })
      .strict()
      .parse(req.body);
    const revision = await transaction(async (db) => {
      const p = await access(
        req.params.id as string,
        db,
        true,
        req.get("If-Match"),
      );
      const allowed = paymentActions(identity(), p);
      assert(
        data.mode === "draft" ? allowed.returnDraft : allowed.returnSupplement,
        "当前状态不能执行此退回",
        409,
      );
      await run(
        "UPDATE payment_requests SET status=?,return_reason=?,supplement_note='',supplement_round=supplement_round+IF(?='supplement',1,0) WHERE id=?",
        [data.mode, data.reason, data.mode, p.id],
        db,
      );
      return history(
        db,
        p.id,
        data.mode === "draft" ? "财务退回修改" : "财务要求补充材料",
        data.reason,
      );
    });
    res.json({ revision });
  });
  app.post(base + "/payments/:id/supplement", async (req, res) => {
    const data = z
      .object({ note: z.string().trim().max(4000).default("") })
      .strict()
      .parse(req.body);
    const revision = await transaction(async (db) => {
      const p = await access(
        req.params.id as string,
        db,
        true,
        req.get("If-Match"),
      );
      assert(
        paymentActions(identity(), p).supplement,
        "只有申请人可补充自己的待补件申请",
        403,
      );
      const added = await rows(
        "SELECT * FROM payment_attachments WHERE payment_id=? AND kind='supplement' AND supplement_round=?",
        [p.id, p.supplement_round],
        db,
      );
      assert(data.note || added.length, "请填写补充说明或上传付款依据");
      await run(
        "UPDATE payment_requests SET status='approved',supplement_note=?,return_reason='' WHERE id=?",
        [data.note, p.id],
        db,
      );
      return history(db, p.id, "提交补充材料", data.note, {
        attachments: added,
        round: p.supplement_round,
      });
    });
    res.json({ revision });
  });
  app.post(
    base + "/payments/:id/attachments/:type",
    upload.single("file"),
    async (req, res) => {
      const documentType = z
        .enum(["contract", "invoice", "support"])
        .parse(req.params.type);
      assert(req.file, "请选择凭证文件");
      const aid = id(),
        name = uploadName(req.file),
        key = teamObjectKey(
          "finance",
          `payments/${req.params.id}/${aid}/${name}`,
        );
      let stored = false;
      try {
        const revision = await transaction(async (db) => {
          const p = await access(
            req.params.id as string,
            db,
            true,
            req.get("If-Match"),
          );
          assert(
            canApply(identity()) && p.applicant_id === identity().id,
            "只有申请人可以上传付款依据",
            403,
          );
          assert(
            ["draft", "supplement", "invoice_pending"].includes(p.status),
            "当前状态不能上传付款依据",
            409,
          );
          assert(
            p.status !== "invoice_pending" || documentType === "invoice",
            "冲账阶段仅可补交发票",
            409,
          );
          assert(
            documentType !== "invoice" ||
              p.invoice_mode === "with_invoice" ||
              p.status === "invoice_pending",
            "请选择付款前提供发票，或在付款后补交",
            409,
          );
          assert(
            documentType !== "support" || p.status === "supplement",
            "补充附件只在补件时上传",
          );
          assert(
            (
              await one(
                "SELECT COUNT(*) AS n FROM payment_attachments WHERE payment_id=? AND document_type=?",
                [p.id, documentType],
                db,
              )
            ).n < 30,
            "每类文件最多 30 份",
          );
          await putObject(key, req.file!.buffer, contentType(name));
          stored = true;
          await run(
            "INSERT INTO payment_attachments(id,payment_id,document_type,name,object_key,mime_type,size,uploaded_by,kind,supplement_round) VALUES(?,?,?,?,?,?,?,?,?,?)",
            [
              aid,
              p.id,
              documentType,
              name,
              key,
              contentType(name),
              req.file!.size,
              identity().id,
              p.status === "invoice_pending"
                ? "writeoff"
                : p.status === "supplement"
                  ? "supplement"
                  : "original",
              p.status === "supplement" ? p.supplement_round : 0,
            ],
            db,
          );
          return history(db, p.id, "上传付款依据");
        });
        res.status(201).json({ id: aid, revision });
      } catch (error) {
        if (stored) await deleteObject(key).catch(() => {});
        throw error;
      }
    },
  );
  app.delete(base + "/payment-attachments/:id", async (req, res) => {
    let key = "";
    const revision = await transaction(async (db) => {
      const attachment = await one(
        "SELECT * FROM payment_attachments WHERE id=?",
        [req.params.id],
        db,
      );
      assert(attachment, "凭证不存在", 404);
      const p = await access(
        attachment.payment_id,
        db,
        true,
        req.get("If-Match"),
      );
      assert(
        canApply(identity()) && p.applicant_id === identity().id,
        "只有申请人可以移除付款依据",
        403,
      );
      assert(
        attachment.kind !== "bank" &&
          (p.status === "draft" ||
            (p.status === "invoice_pending" &&
              attachment.kind === "writeoff") ||
            (p.status === "supplement" &&
              attachment.kind === "supplement" &&
              attachment.supplement_round === p.supplement_round)),
        "当前凭证不能移除",
        409,
      );
      await run(
        "DELETE FROM payment_attachments WHERE id=?",
        [attachment.id],
        db,
      );
      key = attachment.object_key;
      return history(db, p.id, "移除付款依据");
    });
    await deleteObject(key);
    res.json({ revision });
  });
  app.get(base + "/payment-attachments/:id/content", async (req, res) => {
    const a = await one("SELECT * FROM payment_attachments WHERE id=?", [
      req.params.id,
    ]);
    assert(a, "凭证不存在", 404);
    await access(a.payment_id);
    await sendObject(
      res,
      a.object_key,
      a.name,
      a.mime_type,
      req.query.download === "1",
    );
  });
  app.post(
    base + "/payments/:id/pay",
    bankUpload.array("files", 30),
    async (req, res) => {
      assert(canAccount(identity()), "只有财务人员可登记付款", 403);
      const data = z
        .object({
          payment_date: date,
          posting_date: date,
          payment_reference: textField(240),
          note: z.string().trim().max(1000).default(""),
        })
        .strict()
        .parse(req.body);
      assert(
        data.payment_date <= localDay() && data.posting_date <= localDay(),
        "付款和记账日期不能晚于今天",
      );
      const files = req.files as Express.Multer.File[];
      assert(files?.length, "请上传至少一份银行付款回单");
      const stored: string[] = [];
      try {
        const revision = await transaction(async (db) => {
          const p = await access(
            req.params.id as string,
            db,
            true,
            req.get("If-Match"),
          );
          assert(
            paymentActions(identity(), p).pay,
            "只有待财务支付的申请可以登记付款",
            409,
          );
          const bankFiles = [];
          for (const file of files) {
            const aid = id(),
              name = uploadName(file),
              key = teamObjectKey("finance", `payments/${p.id}/${aid}/${name}`);
            await putObject(key, file.buffer, contentType(name));
            stored.push(key);
            await run(
              "INSERT INTO payment_attachments(id,payment_id,document_type,name,object_key,mime_type,size,uploaded_by,kind) VALUES(?,?,'bank',?,?,?,?,?,'bank')",
              [
                aid,
                p.id,
                name,
                key,
                contentType(name),
                file.size,
                identity().id,
              ],
              db,
            );
            bankFiles.push({ id: aid, name });
          }
          await run(
            "INSERT INTO payment_ledger(id,payment_id,amount,posting_date,actor_id,reason) VALUES(?,?,?,?,?,?)",
            [id(), p.id, p.total, data.posting_date, identity().id, data.note],
            db,
          );
          await run(
            "UPDATE payment_requests SET status=?,payment_date=?,payment_reference=?,paid_at=NOW(),paid_by=?,return_reason='' WHERE id=?",
            [
              p.invoice_mode === "after_payment"
                ? "invoice_pending"
                : "archived",
              data.payment_date,
              data.payment_reference,
              identity().id,
              p.id,
            ],
            db,
          );
          return history(
            db,
            p.id,
            p.invoice_mode === "after_payment"
              ? "付款记账，待补发票"
              : "付款记账并归档",
            data.note,
            {
              ...data,
              amount: p.total,
              bankFiles,
            },
          );
        });
        res.json({ revision });
      } catch (error) {
        await Promise.allSettled(stored.map(deleteObject));
        throw error;
      }
    },
  );
  app.post(base + "/payments/:id/invoice", async (req, res) => {
    const data = z
      .object({ invoice_number: textField(120) })
      .strict()
      .parse(req.body);
    const revision = await transaction(async (db) => {
      const p = await access(
        req.params.id as string,
        db,
        true,
        req.get("If-Match"),
      );
      assert(
        paymentActions(identity(), p).invoice,
        "只有申请人可补交自己的冲账发票",
        403,
      );
      const s = await snapshot(db, p);
      assert(
        s.attachments.some(
          (a: any) => a.document_type === "invoice" && a.kind === "writeoff",
        ),
        "请上传冲账发票文件",
      );
      await run(
        "UPDATE payment_requests SET status='writeoff',invoice_number=?,return_reason='' WHERE id=?",
        [data.invoice_number, p.id],
        db,
      );
      return history(db, p.id, "提交冲账发票", "", {
        invoice_number: data.invoice_number,
        attachments: s.attachments.filter((a: any) => a.kind === "writeoff"),
      });
    });
    res.json({ revision });
  });
  app.post(base + "/payments/:id/writeoff", async (req, res) => {
    const data = z
      .object({
        approve: z.boolean(),
        note: z.string().trim().max(1000).default(""),
      })
      .strict()
      .parse(req.body);
    assert(data.approve || data.note, "请填写发票退回原因");
    const revision = await transaction(async (db) => {
      const p = await access(
        req.params.id as string,
        db,
        true,
        req.get("If-Match"),
      );
      assert(
        paymentActions(identity(), p).writeoff,
        "只有财务人员可处理待冲账的付款申请",
        403,
      );
      await run(
        "UPDATE payment_requests SET status=?,return_reason=?,writeoff_at=IF(?,NOW(),NULL),writeoff_by=? WHERE id=?",
        [
          data.approve ? "archived" : "invoice_pending",
          data.approve ? "" : data.note,
          data.approve,
          data.approve ? identity().id : null,
          p.id,
        ],
        db,
      );
      return history(
        db,
        p.id,
        data.approve ? "冲账完成并归档" : "退回冲账发票",
        data.note,
        { invoice_number: p.invoice_number },
      );
    });
    res.json({ revision });
  });
  app.get(base + "/spending-ledger", async (req, res) => {
    assert(
      canReview(identity()) || canAccount(identity()),
      "没有台账查看权限",
      403,
    );
    const q = z
      .object({
        from: date.optional(),
        to: date.optional(),
        category_id: z.uuid().optional(),
        applicant_id: z.uuid().optional(),
        source: z.enum(["expenses", "payments"]).optional(),
        format: z.literal("csv").optional(),
        page: z.coerce.number().int().min(1).max(100000).default(1),
        size: z.coerce.number().int().min(1).max(100).default(20),
      })
      .strict()
      .parse(req.query);
    assert(!q.from || !q.to || q.from <= q.to, "结束日期不能早于开始日期");
    let entries: any[] = [];
    let totalRows = 0,
      totalMoney = 0n;
    const sources: {
      source: string;
      isPayment: boolean;
      select: string;
      from: string;
      params: any[];
    }[] = [];
    for (const source of ["expenses", "payments"]) {
      if (q.source && source !== q.source) continue;
      const isPayment = source === "payments",
        parent = isPayment ? "payment_requests" : "expenses",
        ledger = isPayment ? "payment_ledger" : "ledger",
        fk = isPayment ? "payment_id" : "expense_id";
      const conditions = [
          isPayment
            ? "p.status IN ('invoice_pending','writeoff','archived')"
            : "p.status IN ('posted','archived')",
        ],
        params: any[] = [];
      for (const [key, col] of [
        ["from", "l.posting_date>="],
        ["to", "l.posting_date<="],
        ["category_id", isPayment ? "p.category_id=" : "i.category_id="],
        ["applicant_id", "p.applicant_id="],
      ] as const)
        if (q[key]) {
          conditions.push(col + "?");
          params.push(q[key]);
        }
      const from = `FROM ${ledger} l JOIN ${parent} p ON p.id=l.${fk} ${isPayment ? "" : "JOIN expense_items i ON i.expense_id=p.id"} WHERE ${conditions.join(" AND ")}`;
      const total = await one(
        `SELECT COUNT(*) AS n,COALESCE(SUM(${isPayment ? "l.amount" : "i.amount"}),0) AS amount ${from}`,
        params,
      );
      totalRows += Number(total.n);
      totalMoney += cents(total.amount);
      sources.push({
        source,
        isPayment,
        from,
        params,
        select: `SELECT l.id,${isPayment ? "l.id" : "i.id"} AS entry_key,l.posting_date,l.reason,p.id AS request_id,p.code,${isPayment ? "p.purpose" : "p.title"} AS title,p.applicant_id,${isPayment ? "p.category_name,p.purpose AS description,l.amount,p.payee_name" : "i.category_name,i.description,i.amount,''"} AS payee`,
      });
    }
    const page = Math.min(q.page, Math.max(1, Math.ceil(totalRows / q.size)));
    for (const source of sources) {
      const data = await rows(
        `${source.select} ${source.from} ORDER BY l.posting_date DESC,entry_key DESC${q.format ? "" : " LIMIT ?"}`,
        [...source.params, ...(q.format ? [] : [page * q.size])],
      );
      entries.push(
        ...data.map((e) => ({
          ...e,
          source: source.source,
          payee: source.isPayment
            ? e.payee
            : directory().find((u) => u.id === e.applicant_id)?.name ||
              e.applicant_id,
        })),
      );
    }
    entries.sort(
      (a, b) =>
        b.posting_date.localeCompare(a.posting_date) ||
        b.source.localeCompare(a.source) ||
        b.entry_key.localeCompare(a.entry_key),
    );
    if (q.format === "csv") {
      const data = [
        [
          "记账日期",
          "来源",
          "单号",
          "申请人",
          "收款对象",
          "款项类别",
          "费用内容",
          "金额（元）",
          "单据摘要",
          "记账备注",
        ],
        ...entries.map((e) => [
          e.posting_date,
          e.source === "expenses" ? "垫付报销" : "对公支付",
          e.code,
          directory().find((u) => u.id === e.applicant_id)?.name ||
            e.applicant_id,
          e.payee,
          e.category_name,
          e.description,
          e.amount,
          e.title,
          e.reason,
        ]),
      ];
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        "attachment; filename*=UTF-8''" + encodeURIComponent("支出台账.csv"),
      );
      res.send(
        "\uFEFF" +
          data
            .map((row) =>
              row
                .map(
                  (v, i) =>
                    '"' +
                    (i === 7 && /^\d+\.\d{2}$/.test(String(v))
                      ? String(v)
                      : String(v ?? "").replace(/^[=+\-@\t\r]/, "'$&")
                    ).replaceAll('"', '""') +
                    '"',
                )
                .join(","),
            )
            .join("\r\n"),
      );
      return;
    }
    res.json({
      entries: entries.slice((page - 1) * q.size, page * q.size),
      total: money(totalMoney),
      totalRows,
      page,
      size: q.size,
    });
  });
}
