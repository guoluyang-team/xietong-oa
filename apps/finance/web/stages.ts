import type { Stage } from "../../../packages/web/WorkflowNotice";
export const expenseStages: Record<string, Stage> = {
  draft: { role: "applicant", label: "完善申请并上传凭证后提交审核" },
  submitted: { role: "admin", label: "等待审核人核对费用" },
  supplement: { role: "applicant", label: "按要求补充说明与凭证" },
  approved: { role: "accountant", label: "等待财务办理报销" },
  posted: { role: "applicant", label: "到账后由申请人确认并归档" },
};
export const paymentStages: Record<string, Stage> = {
  draft: { role: "applicant", label: "完善收款信息与合同后提交付款申请" },
  supplement: { role: "applicant", label: "按要求补充说明与文件" },
  approved: { role: "accountant", label: "等待财务付款并登记银行回单" },
  invoice_pending: { role: "applicant", label: "补交本期发票，交财务冲账" },
  writeoff: { role: "accountant", label: "核对发票并确认冲账，不再付款" },
};
