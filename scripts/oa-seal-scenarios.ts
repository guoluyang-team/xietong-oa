import { localDay } from "../packages/server/core.ts";
import { putObject } from "../packages/server/storage.ts";
import { teamObjectKey } from "../packages/server/team-context.ts";
import { stableId } from "./oa-seed-utils.ts";
export type SealSeedContext = {
  applicants: any[];
  reviewers: any[];
  operator: any;
};
const states = ["draft", "submitted", "stamping", "confirming", "archived"];
export const sealScenarios = ["purchase", "sale", "other"].flatMap((type) =>
  states.flatMap((status) =>
    [0, 1, 2].map((n) => ({ key: `${type}-${status}-${n}`, type, status, n })),
  ),
);
export function buildSealScenario(
  s: (typeof sealScenarios)[number],
  index: number,
  c: SealSeedContext,
  day = localDay(),
) {
  const owner = c.applicants[s.n % c.applicants.length],
    reviewer = c.reviewers[s.n % c.reviewers.length];
  const pid = stableId(s.key);
  const time = (n: number) => {
    const d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - 14 + n);
    return d.toISOString().slice(0, 10) + " 10:00:00";
  };
  const approved = states.indexOf(s.status) >= 2,
    scanned = states.indexOf(s.status) >= 3,
    archived = s.status === "archived";
  const titles: any = {
    purchase: [
      ["试验设备采购合同", "研发材料采购合同", "年度技术服务采购合同"],
      ["环境试验箱采购合同", "传感器外壳加工合同", "计量校准服务合同"],
      ["高精度采集仪采购合同", "样机板卡加工合同", "现场检测服务合同"],
      ["实验室电源采购合同", "工装配件采购合同", "设备安装服务合同"],
      ["试验平台采购合同", "结构件加工合同", "联合调试服务合同"],
    ],
    sale: [
      ["数据采集设备销售合同", "检测服务销售合同", "工业控制产品销售合同"],
      ["传感器模组销售合同", "振动检测服务合同", "控制柜销售合同"],
      ["监测系统销售合同", "可靠性检测服务合同", "测试台架销售合同"],
      ["采集板卡销售合同", "设备校准服务合同", "配电产品销售合同"],
      ["环境监测设备销售合同", "联合测试服务合同", "工业终端销售合同"],
    ],
    other: [
      ["项目验收报告", "产品资质申报材料", "对外授权委托书"],
      ["设备交付清单", "投标资质证明", "客户合作确认函"],
      ["检测结果报告", "供应商入库材料", "业务办理授权书"],
      ["项目结项说明", "产品认证申请书", "售后服务承诺书"],
      ["客户验收证明", "年度资质复审材料", "技术合作备忘录"],
    ],
  };
  const r: any = {
    id: pid,
    code:
      ({ purchase: "CG", sale: "XS", other: "CL" } as any)[s.type] +
      "-" +
      day.replaceAll("-", "") +
      "-" +
      String(index + 1).padStart(4, "0"),
    type: s.type,
    title: titles[s.type][states.indexOf(s.status)][s.n],
    project_name: ["实验室设备更新", "研发样机试制", ""][s.n],
    applicant_id: owner.id,
    partner:
      s.type === "purchase"
        ? [
            "华东测控设备有限公司",
            "苏州精工制造有限公司",
            "长三角技术服务有限公司",
          ][s.n]
        : s.type === "sale"
          ? ["远景智能装备有限公司", "江南检测有限公司", "新辰工业有限公司"][
              s.n
            ]
          : s.n === 0
            ? ""
            : owner.name + "项目合作方",
    amount:
      s.type === "other" ? null : ["200000.00", "85000.50", "160000.00"][s.n],
    bank_name: s.type === "purchase" ? "中国工商银行科技园支行" : "",
    bank_account:
      s.type === "purchase" ? "1001020304050607" + String(index + 101) : "",
    purpose:
      s.type === "other"
        ? ["用于客户验收签收", "提交产品认证申请", "授权办理项目备案手续"][s.n]
        : "",
    seal_type: s.type === "other" ? "company" : "contract",
    copies: s.n + 1,
    signature_required: s.n !== 2,
    status: s.status,
    revision: 1,
    return_reason:
      s.status === "draft" && s.n === 1
        ? "请核对合同交付条款"
        : s.status === "stamping" && s.n === 1
          ? "扫描件缺少签章页，请重新上传"
          : "",
    stamp_note: scanned && s.n ? "已核对签章页与附件页齐全" : "",
    scan_round: approved ? (s.status === "stamping" && s.n === 1 ? 2 : 1) : 0,
    submitted_at: s.status === "draft" ? null : time(1),
    reviewed_at: approved ? time(2) : null,
    reviewed_by: approved ? reviewer.id : null,
    stamped_at: scanned ? time(3) : null,
    stamped_by: scanned ? c.operator.id : null,
    confirmed_at: archived ? time(4) : null,
    archived_at: archived ? time(4) : null,
    created_at: time(0),
    updated_at: time(archived ? 4 : scanned ? 3 : approved ? 2 : 1),
  };
  const attachments: any[] = [],
    objects: any[] = [],
    history: any[] = [];
  function file(kind: string, n: number, round = 0) {
    const aid = stableId(s.key + "/file/" + kind + "/" + n);
    const name =
        (kind === "original"
          ? r.title + "电子稿"
          : r.title + "签字盖章扫描件") +
        (n ? "-附件页" : "") +
        ".txt",
      body = Buffer.from(
        `${r.code}\n${r.title}\n${r.partner}\n${kind === "scan" ? "签字盖章完整，页面清晰" : "合同/材料正文，供审核核对"}\n金额：${r.amount || "无"}\n`,
      ),
      key = teamObjectKey("seals", `${pid}/${aid}/${name}`);
    attachments.push({
      id: aid,
      request_id: pid,
      kind,
      round,
      name,
      object_key: key,
      mime_type: "text/plain",
      size: body.length,
      uploaded_by: kind === "original" ? owner.id : c.operator.id,
      created_at: time(kind === "original" ? 0 : 3),
    });
    objects.push({ key, body, type: "text/plain" });
  }
  if (!(s.status === "draft" && s.n === 0)) {
    file("original", 0);
    if (s.n === 2) file("original", 1);
  }
  if (scanned) {
    file("scan", 0, 1);
    if (s.n === 2) file("scan", 1, 1);
  } else if (s.status === "stamping" && s.n === 1) file("scan", 0, 1);
  function event(actor: string, action: string, n: number, note = "") {
    history.push({
      id: stableId(s.key + "/history/" + history.length),
      request_id: pid,
      actor_id: actor,
      action,
      note,
      snapshot: JSON.stringify(r),
      created_at: time(n),
    });
  }
  if (s.status === "draft" && s.n === 1) {
    event(owner.id, "提交审核", 0);
    event(reviewer.id, "退回修改", 1, r.return_reason);
  } else if (s.status !== "draft") event(owner.id, "提交审核", 1);
  if (approved) event(reviewer.id, "审核通过", 2);
  if (scanned) event(c.operator.id, "提交用印扫描件", 3, r.stamp_note);
  if (s.status === "stamping" && s.n === 1) {
    event(c.operator.id, "提交用印扫描件", 3);
    event(owner.id, "扫描件退回重做", 4, r.return_reason);
  }
  if (archived) event(owner.id, "确认并归档", 4);
  r.revision = Math.max(1, history.length + 2);
  return { request: r, attachments, history, objects };
}
async function insert(db: any, table: string, value: any) {
  const keys = Object.keys(value);
  await db.run(
    `INSERT INTO ${table}(${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")})`,
    Object.values(value),
  );
}
export async function seedSealScenarios(seals: any, c: SealSeedContext) {
  for (const [i, s] of sealScenarios.entries()) {
    if (
      await seals.one("SELECT id FROM requests WHERE id=?", [stableId(s.key)])
    )
      continue;
    const d = buildSealScenario(s, i, c);
    for (const o of d.objects) await putObject(o.key, o.body, o.type);
    await insert(seals, "requests", d.request);
    for (const a of d.attachments) await insert(seals, "attachments", a);
    for (const h of d.history) await insert(seals, "history", h);
  }
}
