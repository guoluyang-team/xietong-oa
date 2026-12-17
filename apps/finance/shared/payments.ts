import {
  canAccount,
  canApply,
  canReview,
  type FinanceActor,
} from "./policy.ts";

export const paymentStates = {
  draft: { label: "草稿", tone: "neutral" },
  supplement: { label: "待补充材料", tone: "amber" },
  approved: { label: "待财务支付", tone: "blue" },
  invoice_pending: { label: "待补发票", tone: "amber" },
  writeoff: { label: "待财务冲账", tone: "blue" },
  archived: { label: "已归档", tone: "green" },
} as const;
export type PaymentAccess = { applicant_id: string; status: string };
export function canReadPayment(user: FinanceActor, payment: PaymentAccess) {
  return (
    Object.hasOwn(paymentStates, payment.status) &&
    ((canApply(user) && payment.applicant_id === user.id) ||
      (canReview(user) && payment.status !== "draft") ||
      (canAccount(user) &&
        [
          "supplement",
          "approved",
          "invoice_pending",
          "writeoff",
          "archived",
        ].includes(payment.status)))
  );
}
export function paymentActions(user: FinanceActor, payment: PaymentAccess) {
  const own = canApply(user) && payment.applicant_id === user.id;
  const finance = canAccount(user);
  return {
    edit: own && payment.status === "draft",
    submit: own && payment.status === "draft",
    remove: own && payment.status === "draft",
    supplement: own && payment.status === "supplement",
    returnDraft: finance && ["approved", "supplement"].includes(payment.status),
    returnSupplement: finance && payment.status === "approved",
    pay: finance && payment.status === "approved",
    invoice: own && payment.status === "invoice_pending",
    writeoff: finance && payment.status === "writeoff",
  };
}
export function paymentStatusOptions(role: string) {
  return Object.entries(paymentStates)
    .filter(([status]) =>
      canReadPayment({ id: "self", role }, { applicant_id: "self", status }),
    )
    .map(([id, value]) => ({ id, ...value }));
}
