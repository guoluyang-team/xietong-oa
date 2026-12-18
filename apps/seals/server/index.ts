import { exposeTelemetry } from "../../../packages/server/telemetry.ts";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  assert,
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
import { canApplySeal, canReadSeal, sealActions } from "../shared/policy.ts";
import { one, rows, run, transaction, type DB } from "./db.ts";
export const app = createHttpApp(),
  base = "/api/seals/v1/teams/:teamId";
exposeTelemetry(app, "seals", release.version, () => one("SELECT 1"), true);
app.get("/health", async (_req, res) => {
  await one("SELECT 1");
  res.json({
    ok: true,
    module: "seals",
    version: release.version,
    api_version: 1,
  });
});
app.use(base, authenticate("seals"));
const input = z
  .object({
    type: z.enum(["purchase", "sale", "other"]),
    title: textField(160),
    project_name: z.string().trim().max(160).default(""),
    partner: z.string().trim().max(160).default(""),
    amount: z.string().default(""),
    bank_name: z.string().trim().max(200).default(""),
    bank_account: z.string().trim().max(60).default(""),
    purpose: z.string().trim().max(1000).default(""),
    seal_type: z.enum(["company", "contract", "finance"]),
    copies: z.number().int().min(1).max(100),
    signature_required: z.boolean(),
  })
  .strict();
function fields(data: z.infer<typeof input>) {
  if (data.type !== "purchase")
    assert(!data.bank_name && !data.bank_account, "此申请不填写银行账户");
  if (data.type === "other") assert(!data.amount, "其他材料不填写合同金额");
  else if (data.amount)
    assert(
      /^\d{1,10}(\.\d{1,2})?$/.test(data.amount) && Number(data.amount) > 0,
      "合同金额须大于零且最多两位小数",
    );
  return {
    ...data,
    amount: data.type === "other" || !data.amount ? null : data.amount,
  };
}
async function visible() {
  return (
    await rows("SELECT * FROM requests ORDER BY updated_at DESC,id")
  ).filter((p) => canReadSeal(identity(), p));
}
async function access(pid: string, db?: DB, expected?: string) {
  const p = await one(
    "SELECT * FROM requests WHERE id=?" + (db ? " FOR UPDATE" : ""),
    [pid],
    db,
  );
  assert(p, "印鉴申请不存在", 404);
  assert(canReadSeal(identity(), p), "无权访问此印鉴申请", 403);
  if (db) {
    assert(expected && /^\d+$/.test(expected), "请先刷新申请后再操作", 428);
    assert(
      String(p.revision) === expected,
      "申请已更新，请重新打开后再操作",
      409,
    );
  }
  return p;
}
async function event(db: DB, p: any, action: string, note = "") {
  await run(
    "INSERT INTO history(id,request_id,actor_id,action,note,snapshot) VALUES(?,?,?,?,?,?)",
    [id(), p.id, identity().id, action, note, JSON.stringify(p)],
    db,
  );
  await run("UPDATE requests SET revision=revision+1 WHERE id=?", [p.id], db);
  return Number(p.revision) + 1;
}
async function attachments(pid: string, db?: DB) {
  return rows(
    "SELECT * FROM attachments WHERE request_id=? ORDER BY kind,created_at,id",
    [pid],
    db,
  );
}
const transitions = new Set([
  "提交审核",
  "审核通过",
  "退回修改",
  "提交用印扫描件",
  "扫描件退回重做",
  "确认并归档",
]);
app.get(base + "/bootstrap", async (_req, res) =>
  res.json({ user: identity(), users: directory(), requests: await visible() }),
);
app.post(base + "/requests", async (req, res) => {
  assert(canApplySeal(identity()), "当前账号不能新建印鉴申请", 403);
  const data = fields(input.parse(req.body));
  const pid = id();
  const code =
    { purchase: "CG", sale: "XS", other: "CL" }[data.type] +
    "-" +
    localDay().replaceAll("-", "") +
    "-" +
    pid.slice(0, 8).toUpperCase();
  await transaction(async (db) => {
    const value = {
      ...data,
      id: pid,
      code,
      applicant_id: identity().id,
    };
    const keys = Object.keys(value);
    await run(
      `INSERT INTO requests(${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")})`,
      Object.values(value),
      db,
    );
  });
  res.status(201).json({ id: pid, revision: 1 });
});
app.get(base + "/requests/:id", async (req, res) => {
  const detail = await transaction(async (db) => {
    const p = await one(
      "SELECT * FROM requests WHERE id=? FOR UPDATE",
      [req.params.id],
      db,
    );
    assert(p, "印鉴申请不存在", 404);
    assert(canReadSeal(identity(), p), "无权访问此印鉴申请", 403);
    return {
      ...p,
      attachments: await attachments(p.id, db),
      history: (
        await rows(
          "SELECT id,actor_id,action,note,created_at FROM history WHERE request_id=? ORDER BY sequence",
          [p.id],
          db,
        )
      ).filter((h) => transitions.has(h.action)),
    };
  });
  if (req.query.format) {
    await sendRecord(
      req,
      res,
      {
        title: "印鉴申请 " + detail.code,
        fields: {
          名称: detail.title,
          状态: (
            {
              draft: "草稿",
              submitted: "待审核",
              stamping: "待用印",
              confirming: "待申请人确认",
              archived: "已归档",
            } as any
          )[detail.status],
          申请人: personName(detail.applicant_id),
          项目名称: detail.project_name || "—",
          [detail.type === "purchase"
            ? "收款单位（账户户名）"
            : detail.type === "sale"
              ? "客户单位"
              : "接收单位"]: detail.partner,
          ...(detail.type !== "other"
            ? { "合同金额（元）": detail.amount }
            : { 材料用途: detail.purpose }),
          ...(detail.type === "purchase"
            ? {
                开户银行及支行: detail.bank_name,
                银行账号: detail.bank_account,
              }
            : {}),
          印章类型: (
            { company: "公章", contract: "合同章", finance: "财务章" } as const
          )[detail.seal_type as "company" | "contract" | "finance"],
          份数: detail.copies,
          是否需要签字: detail.signature_required ? "需要" : "不需要",
          ...(detail.return_reason ? { 退回原因: detail.return_reason } : {}),
          ...(detail.stamped_at ? { 用印说明: detail.stamp_note } : {}),
        },
        sections: [{ title: "处理记录", rows: historyRows(detail.history) }],
      },
      await rows(
        "SELECT name,object_key FROM attachments WHERE request_id=? ORDER BY created_at,id",
        [detail.id],
      ),
    );
    return;
  }
  res.json(detail);
});
app.patch(base + "/requests/:id", async (req, res) => {
  const data = fields(input.parse(req.body));
  const current = await access(req.params.id as string);
  assert(sealActions(identity(), current).edit, "当前申请不能编辑", 403);
  const revision = await transaction(async (db) => {
    const p = await access(current.id, db, req.get("If-Match"));
    assert(sealActions(identity(), p).edit, "当前申请不能编辑", 409);
    assert(p.type === data.type, "申请类型不能变更");
    const value = {
      ...data,
    };
    const keys = Object.keys(value);
    await run(
      `UPDATE requests SET ${keys.map((k) => k + "=?").join(",")} WHERE id=?`,
      [...Object.values(value), p.id],
      db,
    );
    return event(db, p, "编辑申请");
  });
  res.json({ revision });
});
app.post(base + "/requests/:id/submit", async (req, res) => {
  z.object({}).strict().parse(req.body);
  const revision = await transaction(async (db) => {
    const p = await access(req.params.id as string, db, req.get("If-Match"));
    assert(sealActions(identity(), p).submit, "当前申请不能提交", 403);
    assert(
      (await attachments(p.id, db)).some((a) => a.kind === "original"),
      "请上传电子材料",
    );
    if (p.type === "other") assert(p.purpose, "请填写材料用途");
    else assert(p.partner && p.amount, "请填写合同相对方和合同金额");
    if (p.type === "purchase") {
      assert(p.bank_name && p.bank_account, "请填写开户银行和银行账号");
      assert(/^[0-9\s-]{6,60}$/.test(p.bank_account), "请核对银行账号");
    }
    await run(
      "UPDATE requests SET status='submitted',submitted_at=NOW(),return_reason='' WHERE id=?",
      [p.id],
      db,
    );
    return event(db, p, "提交审核");
  });
  res.json({ revision });
});
app.post(base + "/requests/:id/review", async (req, res) => {
  const data = z
    .object({
      approve: z.boolean(),
      note: z.string().trim().max(1000).default(""),
    })
    .strict()
    .parse(req.body);
  assert(data.approve || data.note, "请填写退回原因");
  const revision = await transaction(async (db) => {
    const p = await access(req.params.id as string, db, req.get("If-Match"));
    assert(
      sealActions(identity(), p).review,
      "只有审核人可以审核待审核申请",
      403,
    );
    if (data.approve) {
      await run(
        "UPDATE requests SET status='stamping',reviewed_at=NOW(),reviewed_by=?,scan_round=1,return_reason='' WHERE id=?",
        [identity().id, p.id],
        db,
      );
    } else
      await run(
        "UPDATE requests SET status='draft',return_reason=? WHERE id=?",
        [data.note, p.id],
        db,
      );
    return event(db, p, data.approve ? "审核通过" : "退回修改", data.note);
  });
  res.json({ revision });
});
app.post(base + "/requests/:id/stamp", async (req, res) => {
  const data = z
    .object({ note: z.string().trim().max(1000).default("") })
    .strict()
    .parse(req.body);
  const revision = await transaction(async (db) => {
    const p = await access(req.params.id as string, db, req.get("If-Match"));
    assert(
      sealActions(identity(), p).stamp,
      "只有行政人员可以提交用印扫描件",
      403,
    );
    assert(
      (await attachments(p.id, db)).some(
        (a) => a.kind === "scan" && a.round === p.scan_round,
      ),
      "请上传本次签字盖章的扫描件",
    );
    await run(
      "UPDATE requests SET status='confirming',stamped_at=NOW(),stamped_by=?,stamp_note=?,return_reason='' WHERE id=?",
      [identity().id, data.note, p.id],
      db,
    );
    return event(db, p, "提交用印扫描件", data.note);
  });
  res.json({ revision });
});
app.post(base + "/requests/:id/confirm", async (req, res) => {
  const data = z
    .object({
      approve: z.boolean(),
      note: z.string().trim().max(1000).default(""),
    })
    .strict()
    .parse(req.body);
  assert(data.approve || data.note, "请填写扫描件退回原因");
  const revision = await transaction(async (db) => {
    const p = await access(req.params.id as string, db, req.get("If-Match"));
    assert(sealActions(identity(), p).confirm, "只有申请人可以确认扫描件", 403);
    if (data.approve) {
      await run(
        "UPDATE requests SET status='archived',confirmed_at=NOW(),archived_at=NOW(),return_reason='' WHERE id=?",
        [p.id],
        db,
      );
    } else
      await run(
        "UPDATE requests SET status='stamping',scan_round=scan_round+1,return_reason=? WHERE id=?",
        [data.note, p.id],
        db,
      );
    return event(
      db,
      p,
      data.approve ? "确认并归档" : "扫描件退回重做",
      data.note,
    );
  });
  res.json({ revision });
});
app.post(
  base + "/requests/:id/attachments/:kind",
  upload.single("file"),
  async (req, res) => {
    const kind = z.enum(["original", "scan"]).parse(req.params.kind);
    assert(req.file, "请选择文件");
    const aid = id(),
      name = uploadName(req.file),
      key = teamObjectKey("seals", `${req.params.id}/${aid}/${name}`);
    let stored = false;
    try {
      const revision = await transaction(async (db) => {
        const p = await access(
          req.params.id as string,
          db,
          req.get("If-Match"),
        );
        const actions = sealActions(identity(), p);
        assert(
          kind === "original" ? actions.edit : actions.stamp,
          "当前阶段不能上传此类材料",
          403,
        );
        assert(
          (await attachments(p.id, db)).filter(
            (a) =>
              a.kind === kind &&
              (kind === "original" || a.round === p.scan_round),
          ).length < 30,
          "每次最多上传 30 份文件",
        );
        await putObject(key, req.file!.buffer, contentType(name));
        stored = true;
        await run(
          "INSERT INTO attachments(id,request_id,kind,round,name,object_key,mime_type,size,uploaded_by) VALUES(?,?,?,?,?,?,?,?,?)",
          [
            aid,
            p.id,
            kind,
            kind === "scan" ? p.scan_round : 0,
            name,
            key,
            contentType(name),
            req.file!.size,
            identity().id,
          ],
          db,
        );
        return event(db, p, "上传材料");
      });
      res.status(201).json({ id: aid, revision });
    } catch (e) {
      if (stored) await deleteObject(key).catch(() => {});
      throw e;
    }
  },
);
app.delete(base + "/attachments/:id", async (req, res) => {
  let key = "";
  const revision = await transaction(async (db) => {
    const a = await one(
      "SELECT * FROM attachments WHERE id=?",
      [req.params.id],
      db,
    );
    assert(a, "文件不存在", 404);
    const p = await access(a.request_id, db, req.get("If-Match"));
    const actions = sealActions(identity(), p);
    assert(
      a.kind === "original"
        ? actions.edit
        : actions.stamp && a.round === p.scan_round,
      "当前文件不能移除",
      403,
    );
    await run("DELETE FROM attachments WHERE id=?", [a.id], db);
    key = a.object_key;
    return event(db, p, "移除材料");
  });
  await deleteObject(key);
  res.json({ revision });
});
app.get(base + "/attachments/:id/content", async (req, res) => {
  const a = await one("SELECT * FROM attachments WHERE id=?", [req.params.id]);
  assert(a, "文件不存在", 404);
  await access(a.request_id);
  await sendObject(
    res,
    a.object_key,
    a.name,
    a.mime_type,
    req.query.download === "1",
  );
});
finishHttp(app);
if (process.argv[1] === fileURLToPath(import.meta.url))
  void (async () => {
    await initStorage();
    app.listen(
      Number(process.env.PORT || 3008),
      process.env.HOST || "127.0.0.1",
      () => console.log("印鉴申请服务已启动"),
    );
  })();
