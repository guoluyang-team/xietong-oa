export const feedbackTypes = {
  suggestion: "功能与改进建议",
  issue: "程序异常",
} as const;
export function feedbackScopes(
  applications: { id: string; name: string }[],
): Record<string, string> {
  return {
    platform: "账号与团队",
    ...Object.fromEntries(applications.map((m) => [m.id, m.name])),
    other: "其他／不确定",
  };
}
export const feedbackStates = {
  pending: { label: "待处理", tone: "blue" },
  processing: { label: "处理中", tone: "blue" },
  waiting: { label: "待补充", tone: "amber" },
  closed: { label: "已结束", tone: "green" },
} as const;
export const feedbackResults = {
  resolved: "已解决",
  explained: "已说明",
  deferred: "暂不处理",
  duplicate: "重复反馈",
  withdrawn: "用户撤回",
} as const;
export const feedbackEvents = {
  created: "提交反馈",
  reply: "回复",
  start: "开始处理",
  claim: "认领处理",
  release: "释放认领",
  takeover: "接手处理",
  request_info: "要求补充",
  close: "结束处理",
  withdraw: "撤回反馈",
  reopen: "重新打开",
} as const;
export type FeedbackActor = { id: string; role: string };
export type FeedbackAccess = {
  creator_id: string;
  status: string;
  handler_id?: string | null;
};
export function canReadFeedback(u: FeedbackActor, f: FeedbackAccess) {
  return (
    Object.hasOwn(feedbackStates, f.status) &&
    (["admin", "support"].includes(u.role) ||
      (u.role === "member" && f.creator_id === u.id))
  );
}
export function feedbackActions(u: FeedbackActor, f: FeedbackAccess) {
  const read = canReadFeedback(u, f),
    own = read && u.role !== "support" && u.id === f.creator_id;
  const open = f.status !== "closed",
    ops = read && ["admin", "support"].includes(u.role);
  const assignedElsewhere = !!f.handler_id && f.handler_id !== u.id;
  const handle = ops && !assignedElsewhere;
  return {
    claim: ops && open && !f.handler_id,
    release: ops && open && f.handler_id === u.id,
    takeover: ops && open && assignedElsewhere,
    reply: read && open && (own || !ops || !assignedElsewhere),
    start: handle && f.status === "pending",
    request_info: handle && ["pending", "processing"].includes(f.status),
    close: handle && open,
    withdraw: own && open,
    reopen: read && !open,
  };
}
