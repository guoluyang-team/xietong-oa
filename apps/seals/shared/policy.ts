export const sealTypes = {
  purchase: "采购合同申请",
  sale: "销售合同申请",
  other: "其他材料申请",
} as const;
export const sealStates = {
  draft: { label: "草稿", tone: "neutral" },
  submitted: { label: "待审核", tone: "blue" },
  stamping: { label: "待用印", tone: "amber" },
  confirming: { label: "待申请人确认", tone: "blue" },
  archived: { label: "已归档", tone: "green" },
} as const;
export type SealActor = {
  id: string;
  role: string;
};
export const canApplySeal = (u: SealActor) =>
  ["member", "admin", "operator"].includes(u.role);
export type SealAccess = { applicant_id: string; status: string };
export function canReadSeal(u: SealActor, p: SealAccess) {
  return (
    Object.hasOwn(sealStates, p.status) &&
    ((canApplySeal(u) && p.applicant_id === u.id) ||
      (u.role === "admin" && p.status !== "draft") ||
      (u.role === "operator" &&
        ["stamping", "confirming", "archived"].includes(p.status)))
  );
}
export function sealActions(u: SealActor, p: SealAccess) {
  const own = canApplySeal(u) && u.id === p.applicant_id;
  return {
    edit: own && p.status === "draft",
    submit: own && p.status === "draft",
    review: u.role === "admin" && p.status === "submitted",
    stamp: u.role === "operator" && p.status === "stamping",
    confirm: own && p.status === "confirming",
  };
}
