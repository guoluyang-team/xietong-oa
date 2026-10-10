export type FinanceActor = { id: string; role: string };
export type ExpenseAccess = {
  applicant_id: string;
  reviewer_id: string;
  status: string;
  payment_date?: string | null;
};
export const expenseStates = {
  draft: {
    label: "草稿",
    tone: "neutral",
    step: 0,
    hint: "申请人完善申请后提交审核",
  },
  submitted: {
    label: "待审核",
    tone: "blue",
    step: 1,
    hint: "等待指定审核人审核",
  },
  supplement: {
    label: "待补充材料",
    tone: "amber",
    step: 2,
    hint: "申请人补充材料后，直接交财务办理",
  },
  approved: {
    label: "待财务报销",
    tone: "blue",
    step: 2,
    hint: "审核已通过，等待财务办理报销",
  },
  posted: {
    label: "待确认到账",
    tone: "amber",
    step: 3,
    hint: "报销及记账已完成，等待申请人确认到账",
  },
  archived: {
    label: "已归档",
    tone: "green",
    step: 4,
    hint: "申请人已确认到账，流程结束",
  },
} as const;
export const canAccount = (u: FinanceActor) => u.role === "accountant";
export const canReview = (u: FinanceActor) => u.role === "admin";
export const canReadCompanyExpense = (u: FinanceActor, e: ExpenseAccess) =>
  canReview(u)
    ? e.status !== "draft"
    : canAccount(u) &&
      ["supplement", "approved", "posted", "archived"].includes(e.status);
export function canReadExpense(u: FinanceActor, e: ExpenseAccess) {
  return e.applicant_id === u.id || canReadCompanyExpense(u, e);
}
export function expenseActions(u: FinanceActor, e: ExpenseAccess) {
  const own = e.applicant_id === u.id;
  return {
    edit: own && e.status === "draft",
    submit: own && e.status === "draft",
    supplement: own && e.status === "supplement",
    review:
      !own &&
      canReview(u) &&
      e.reviewer_id === u.id &&
      e.status === "submitted",
    post: !own && canAccount(u) && e.status === "approved",
    return:
      !own && canAccount(u) && ["approved", "supplement"].includes(e.status),
    confirm: own && e.status === "posted" && !!e.payment_date,
    report: own && e.status === "posted" && !!e.payment_date,
    verifyPayment:
      !own && canAccount(u) && e.status === "posted" && !e.payment_date,
    reassign: !own && canReview(u) && e.status === "submitted",
  };
}
export function financeViews(role: string) {
  const mine = { id: "mine", label: "我的申请" };
  if (role === "admin")
    return [
      { id: "review", label: "待我审核" },
      { id: "all", label: "公司报销查询" },
      { id: "ledger", label: "费用台账" },
      mine,
    ];
  if (role === "accountant")
    return [
      { id: "posting", label: "待财务报销" },
      { id: "supplement", label: "补充材料跟进" },
      { id: "confirmation", label: "待确认到账" },
      { id: "all", label: "公司报销查询" },
      { id: "ledger", label: "费用台账" },
      mine,
    ];
  return [mine];
}
