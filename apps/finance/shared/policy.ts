export type FinanceActor = {
  id: string;
  role: string;
};
export type ExpenseAccess = {
  applicant_id: string;
  status: string;
  payment_date?: string | null;
};
export const expenseStates = {
  draft: {
    label: "草稿",
    tone: "neutral",
  },
  submitted: {
    label: "待审核",
    tone: "blue",
  },
  supplement: {
    label: "待补充材料",
    tone: "amber",
  },
  approved: {
    label: "待财务报销",
    tone: "blue",
  },
  posted: {
    label: "待确认到账",
    tone: "amber",
  },
  archived: {
    label: "已归档",
    tone: "green",
  },
} as const;
export const canAccount = (u: FinanceActor) => u.role === "accountant";
export const canReview = (u: FinanceActor) => u.role === "admin";
export const canApply = (u: FinanceActor) =>
  ["member", "admin", "accountant"].includes(u.role);
export const canReadCompanyExpense = (u: FinanceActor, e: ExpenseAccess) =>
  canReview(u)
    ? e.status !== "draft"
    : canAccount(u) &&
      ["supplement", "approved", "posted", "archived"].includes(e.status);
export function canReadExpense(u: FinanceActor, e: ExpenseAccess) {
  return (
    (canApply(u) && e.applicant_id === u.id) || canReadCompanyExpense(u, e)
  );
}
export function expenseActions(u: FinanceActor, e: ExpenseAccess) {
  const own = e.applicant_id === u.id;
  const applicant = own && canApply(u);
  return {
    edit: applicant && e.status === "draft",
    submit: applicant && e.status === "draft",
    supplement: applicant && e.status === "supplement",
    review: canReview(u) && e.status === "submitted",
    post: canAccount(u) && e.status === "approved",
    return: canAccount(u) && ["approved", "supplement"].includes(e.status),
    confirm: applicant && e.status === "posted" && !!e.payment_date,
  };
}
export function financeViews(role: string) {
  const views = [
    { id: "expenses", label: "垫付报销" },
    { id: "payments", label: "对公支付" },
  ];
  if (role === "admin" || role === "accountant")
    views.push({ id: "ledger", label: "支出台账" });
  return views;
}
export function financeStatusOptions(role: string) {
  return Object.entries(expenseStates)
    .filter(
      ([status]) =>
        canApply({ id: "", role }) ||
        canReadCompanyExpense({ id: "", role }, { applicant_id: "", status }),
    )
    .map(([id, state]) => ({ id, label: state.label }));
}
