import { money } from "../apps/finance/server/money.ts";
import { localDay } from "../packages/server/core.ts";
import { putObject } from "../packages/server/storage.ts";
import { teamObjectKey } from "../packages/server/team-context.ts";
import { stableId } from "./oa-seed-utils.ts";
export type PaymentSeedContext = {
  applicants: any[];
  accountant: any;
  categories: any[];
};
const statuses = [
  "draft",
  "supplement",
  "approved",
  "invoice_pending",
  "writeoff",
  "archived",
];
export const paymentScenarios = statuses.flatMap((status) =>
  [0, 1, 2, 3, 4, 5].map((n) => ({ key: `payment-${status}-${n}`, status, n })),
);
export function buildPaymentScenario(
  s: (typeof paymentScenarios)[number],
  index: number,
  c: PaymentSeedContext,
  day = localDay(),
) {
  const owner = c.applicants[s.n % c.applicants.length];
  const pid = stableId(s.key),
    time = (n: number) => {
      const d = new Date(day + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() - 12 + n);
      return d.toISOString().slice(0, 10) + " 11:00:00";
    };
  const paid = ["invoice_pending", "writeoff", "archived"].includes(s.status),
    after = ["invoice_pending", "writeoff"].includes(s.status) || s.n % 2 === 1;
  const category = c.categories[s.n % c.categories.length];
  const p: any = {
    id: pid,
    code:
      "DG-" +
      day.replaceAll("-", "") +
      "-" +
      String(index + 1).padStart(4, "0"),
    purpose: [
      "办公设备采购款",
      "研发材料首付款",
      "技术服务尾款",
      "实验室设备维护费",
      "生产耗材采购款",
      "样机加工款",
    ][s.n],
    project_name: [
      "办公设备更新",
      "研发样机试制",
      "华东客户现场交付",
      "",
      "",
      "检测工装采购",
    ][s.n],
    applicant_id: owner.id,
    expected_date: s.n % 3 ? day : null,
    invoice_number:
      after && !["writeoff", "archived"].includes(s.status)
        ? ""
        : "FP-" + String(index + 1).padStart(6, "0"),
    category_id: category.id,
    category_name: category.name,
    payee_name: [
      "华东测控设备有限公司",
      "苏州精工制造有限公司",
      "长三角技术服务有限公司",
    ][s.n % 3],
    bank_name: "中国工商银行科技园支行",
    bank_account: "1001020304050607" + String(s.n + 101),
    invoice_mode: after ? "after_payment" : "with_invoice",
    status: s.status,
    total: money([268000n, 450050n, 980000n, 356020n, 812040n, 1900000n][s.n]),
    supplement_round: s.status === "supplement" ? (s.n % 2) + 1 : 0,
    supplement_note: "",
    return_reason:
      s.status === "supplement"
        ? "请补充本期验收记录"
        : s.status === "draft" && s.n === 1
          ? "请核对本期付款金额"
          : "",
    submitted_at: s.status === "draft" ? (s.n === 1 ? time(1) : null) : time(1),
    deleted_at: null,
    payment_date: paid ? time(3).slice(0, 10) : null,
    payment_reference: paid ? "BANK-" + String(index + 1).padStart(6, "0") : "",
    paid_at: paid ? time(3) : null,
    paid_by: paid ? c.accountant.id : null,
    writeoff_at: s.status === "archived" && after ? time(5) : null,
    writeoff_by: s.status === "archived" && after ? c.accountant.id : null,
    created_at: time(0),
    updated_at: time(paid ? 4 : 2),
  };
  const attachments: any[] = [],
    objects: any[] = [],
    history: any[] = [];
  function attach(type: string, kind: string, n = 0) {
    const aid = stableId(s.key + "/file/" + type + "/" + n),
      name =
        (type === "contract"
          ? "采购合同"
          : type === "invoice"
            ? "本期付款发票"
            : type === "bank"
              ? "银行付款回单"
              : "本期验收材料") +
        (n ? "-第" + (n + 1) + "页" : "") +
        ".txt",
      body = Buffer.from(
        `${name}\n${p.code}\n${p.purpose}\n${p.payee_name}\n本次付款 ${p.total} 元\n`,
      ),
      key = teamObjectKey("finance", `payments/${pid}/${aid}/${name}`);
    attachments.push({
      id: aid,
      payment_id: pid,
      document_type: type,
      name,
      object_key: key,
      mime_type: "text/plain",
      size: body.length,
      uploaded_by: type === "bank" ? c.accountant.id : owner.id,
      kind,
      supplement_round: kind === "supplement" ? p.supplement_round : 0,
      created_at: time(2),
    });
    objects.push({ key, body, type: "text/plain" });
  }
  if (!(s.status === "draft" && s.n === 0)) {
    attach("contract", "original");
    if (s.n === 2) attach("contract", "original", 1);
  }
  if (!after && !(s.status === "draft" && s.n === 0))
    attach("invoice", "original");
  if (s.status === "supplement" && s.n !== 0) attach("support", "supplement");
  if (paid) {
    attach("bank", "bank");
    if (s.n === 2) attach("bank", "bank", 1);
  }
  if (after && ["writeoff", "archived"].includes(s.status)) {
    attach("invoice", "writeoff");
    if (s.n === 3) attach("invoice", "writeoff", 1);
  }
  function event(actor: string, action: string, n: number, note = "") {
    history.push({
      id: stableId(s.key + "/history/" + history.length),
      payment_id: pid,
      actor_id: actor,
      action,
      note,
      snapshot: JSON.stringify(p),
      created_at: time(n),
    });
  }
  event(owner.id, "创建付款申请", 0);
  if (p.submitted_at) event(owner.id, "提交付款申请", 1);
  if (s.status === "draft" && s.n === 1)
    event(c.accountant.id, "财务退回修改", 2, p.return_reason);
  if (s.status === "supplement")
    event(c.accountant.id, "财务要求补充材料", 2, p.return_reason);
  if (paid)
    event(c.accountant.id, after ? "付款记账，待补发票" : "付款记账并归档", 3);
  if (after && ["writeoff", "archived"].includes(s.status))
    event(owner.id, "提交冲账发票", 4);
  if (s.status === "archived" && after)
    event(c.accountant.id, "冲账完成并归档", 5);
  const ledger = paid
    ? {
        id: stableId(s.key + "/ledger"),
        payment_id: pid,
        amount: p.total,
        posting_date: p.payment_date,
        actor_id: c.accountant.id,
        reason: "",
        created_at: p.paid_at,
      }
    : null;
  return { payment: p, attachments, objects, history, ledger };
}
async function insert(db: any, table: string, value: any) {
  const keys = Object.keys(value);
  await db.run(
    `INSERT INTO ${table}(${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")})`,
    Object.values(value),
  );
}
export async function seedPaymentScenarios(
  finance: any,
  c: PaymentSeedContext,
) {
  for (const [i, s] of paymentScenarios.entries()) {
    const d = buildPaymentScenario(s, i, c);
    if (
      await finance.one("SELECT id FROM payment_requests WHERE id=?", [
        d.payment.id,
      ])
    )
      continue;
    for (const o of d.objects) await putObject(o.key, o.body, o.type);
    await insert(finance, "payment_requests", d.payment);
    for (const a of d.attachments)
      await insert(finance, "payment_attachments", a);
    for (const h of d.history) await insert(finance, "payment_history", h);
    if (d.ledger) await insert(finance, "payment_ledger", d.ledger);
  }
}
