export type FinanceActor = { id: string; role: string };
export type ExpenseAccess = { applicant_id: string; reviewer_id: string; status: string };
export const canAccount = (u: FinanceActor) => ["admin", "accountant"].includes(u.role);
export const canReview = (u: FinanceActor) => ["admin", "reviewer"].includes(u.role);
export function canReadExpense(u: FinanceActor, e: ExpenseAccess) {
  if (e.applicant_id === u.id) return true;
  if (["draft", "cancelled"].includes(e.status)) return false;
  return canAccount(u) || (canReview(u) && e.reviewer_id === u.id);
}
export function expenseActions(u: FinanceActor, e: ExpenseAccess) {
  const own = e.applicant_id === u.id;
  const editable = own && ["draft", "rejected"].includes(e.status);
  return {
    edit: editable, submit: editable, cancel: editable,
    withdraw: own && e.status === "submitted",
    review: !own && canReview(u) && e.reviewer_id === u.id && e.status === "submitted",
    post: !own && canAccount(u) && e.status === "approved",
    return: !own && canAccount(u) && e.status === "approved",
    reverse: !own && canAccount(u) && e.status === "posted",
    reassign: u.role === "admin" && !own && e.status === "submitted",
  };
}
export function financeViews(role: string) {
  const mine = { id: "mine", label: "我的报销" };
  const review = [{ id: "review", label: "待我审核" }, { id: "reviewed", label: "审核记录" }];
  const accounting = [{ id: "posting", label: "待记账" }, { id: "ledger", label: "费用台账" }, { id: "all", label: "报销查询" }];
  if (role === "admin") return [{ id: "all", label: "报销管理" }, ...review, ...accounting.filter(v => v.id !== "all"), mine];
  if (role === "reviewer") return [...review, mine];
  if (role === "accountant") return [...accounting, mine];
  return [mine];
}
