import { createHash } from "node:crypto";
import { cents, money } from "../apps/finance/server/money.ts";
import { localDay } from "../packages/server/core.ts";
import { teamContext, teamObjectKey } from "../packages/server/team-context.ts";

type StepKind =
  | "submit"
  | "approve"
  | "reject"
  | "return-draft"
  | "return-supplement"
  | "supplement"
  | "post"
  | "confirm";
type Step = { kind: StepKind; note: string; reviewer?: number };
type Attachment = { name: string; round: number };
type Item = {
  category: string;
  description: string;
  amount: string;
  attachments: Attachment[];
};
type Scenario = {
  key: string;
  title: string;
  status: string;
  description: string;
  items: Item[];
  flow: Step[];
  applicant: number;
  age: number;
};
type Person = { id: string; name: string };
type Context = {
  applicants: Person[];
  reviewers: Person[];
  accountant: Person;
  categories: { id: string; name: string }[];
};
const step = (kind: StepKind, note = "", reviewer?: number): Step => ({
  kind,
  note,
  reviewer,
});
const line = (
  category: string,
  description: string,
  amount: string,
  names = ["费用凭证.txt"],
  supplements: Attachment[] = [],
): Item => ({
  category,
  description,
  amount,
  attachments: [...names.map((name) => ({ name, round: 0 })), ...supplements],
});
const approved = () => [
  step("submit"),
  step("approve", "费用用途明确，金额及凭证已核对。"),
];
const needSupplement = (note: string) => [
  ...approved(),
  step("return-supplement", note),
];
const scenario = (
  key: string,
  title: string,
  status: string,
  description: string,
  items: Item[],
  flow: Step[],
  age: number,
  applicant = 0,
): Scenario => ({
  key,
  title,
  status,
  description,
  items,
  flow,
  age,
  applicant,
});
const travel = (name: string, fare: string, hotel: string) => [
  line("差旅费", `${name}往返高铁`, fare, ["去程车票.txt", "返程车票.txt"]),
  line("差旅费", `${name}住宿`, hotel, [
    "住宿费用明细.csv",
    "酒店付款记录.txt",
  ]),
];

export const financeScenarios: Scenario[] = [
  scenario(
    "draft-new",
    "研发样机电源配件采购",
    "draft",
    "",
    [line("材料费", "电源接线端子", "6.80", [])],
    [],
    1,
  ),
  scenario(
    "draft-review-return",
    "智能传感器现场测试差旅",
    "draft",
    "前往苏州测试现场开展传感器温漂测试。需按审核意见补充现场任务关联说明。",
    travel("苏州现场测试", "318.50", "690.00"),
    [
      step("submit"),
      step("reject", "请在申请说明中补充测试任务名称、现场人员及住宿日期。"),
    ],
    8,
  ),
  scenario(
    "draft-finance-return",
    "实验室工装材料采购",
    "draft",
    "采购试验工装及连接材料，财务复核发现部分费用类别需要调整。",
    [
      line("材料费", "铝型材与连接角件", "1280.30"),
      line("材料费", "试验接线与屏蔽材料", "486.50"),
      line("设备费", "台钳及夹持工装", "1342.10", [
        "工装采购清单.csv",
        "付款记录.txt",
      ]),
    ],
    [
      ...approved(),
      step(
        "return-draft",
        "台钳应归入设备费，请核对类别和明细后重新提交审核。",
      ),
    ],
    10,
  ),
  scenario(
    "draft-ready-other",
    "行政用品季度采购",
    "draft",
    "补充前台、会议室和文印区日常耗材。凭证已整理，待提交。",
    [
      line("办公费", "档案盒、便签及打印纸", "468.90", [
        "办公用品清单.csv",
        "销售凭证.txt",
        "支付记录.txt",
      ]),
    ],
    [],
    2,
    1,
  ),

  scenario(
    "submitted-first",
    "南京客户技术交流差旅",
    "submitted",
    "参与客户技术交流，费用包含交通、住宿和资料打印。",
    [
      ...travel("南京客户交流", "552.00", "860.00"),
      line("办公费", "交流资料打印装订", "86.40"),
    ],
    [step("submit")],
    3,
  ),
  scenario(
    "submitted-revised",
    "采集板卡小批量打样",
    "submitted",
    "采购采集板卡及连接器用于样机验证。\n供应商分两次交付，分别提供销售凭证和付款记录。\n" +
      "费用按研发任务归集，板卡用于信号采集验证，连接器用于可靠性测试。\n".repeat(
        18,
      ),
    [
      line("材料费", "四层采集板卡打样", "2380.50", [
        "板卡打样费用凭证.txt",
        "板卡数量与单价核对清单.csv",
      ]),
      line("材料费", "连接器与端子", "416.08", ["连接器采购明细.csv"]),
    ],
    [
      step("submit"),
      step("reject", "请补充两批交付材料的用途与费用归属。"),
      step("submit"),
    ],
    12,
  ),
  scenario(
    "submitted-finance-revised",
    "数据平台投标资料印制",
    "submitted",
    "按财务要求拆分标书印制与快递费用后重新申请。",
    [
      line("办公费", "投标文件印制及装订", "980.00"),
      line("其他费用", "投标资料快递", "48.50", [
        "快递电子凭证.txt",
        "运单费用清单.csv",
      ]),
    ],
    [
      ...approved(),
      step("return-draft", "请将资料印制和快递拆分为两条明细后重新审核。"),
      step("submit"),
    ],
    9,
  ),
  scenario(
    "submitted-other",
    "客户现场设备巡检交通",
    "submitted",
    "前往客户现场进行设备巡检和采样接线核查。",
    [
      line("差旅费", "市内交通与停车", "176.30", [
        "网约车行程单.csv",
        "停车支付记录.txt",
        "公交费用凭证.txt",
      ]),
    ],
    [step("submit")],
    2,
    2,
  ),

  scenario(
    "supplement-waiting",
    "杭州设备安装支持差旅",
    "supplement",
    "赴杭州客户现场完成设备安装及联调，交通与住宿金额已审核。",
    travel("杭州设备安装", "384.00", "1120.00"),
    needSupplement("请补充酒店住宿人员名单与完整出差行程，不需调整费用金额。"),
    7,
  ),
  scenario(
    "supplement-partial",
    "样机测试耗材集中采购",
    "supplement",
    "集中采购传感器测试耗材，已补上传部分材料，剩余资料待整理。",
    [
      line(
        "材料费",
        "测试探针及连接线",
        "768.25",
        ["采购凭证.txt"],
        [{ name: "已补充_耗材用途说明.txt", round: 1 }],
      ),
      line("材料费", "屏蔽材料及绝缘套管", "356.80", ["材料清单.csv"]),
    ],
    needSupplement("请补充耗材领用用途说明，并提供第二项材料的支付记录。"),
    6,
  ),
  scenario(
    "supplement-second-round",
    "客户验收支持差旅",
    "supplement",
    "客户验收支持的交通与住宿已核对，第一轮补件已完成，财务正在核对第二轮材料。",
    [
      line(
        "差旅费",
        "往返交通",
        "628.00",
        ["去程车票.txt", "返程车票.txt"],
        [{ name: "第一轮_出差行程.txt", round: 1 }],
      ),
      line(
        "差旅费",
        "两晚住宿",
        "960.00",
        ["住宿费用清单.csv"],
        [{ name: "第二轮_入住人员说明.txt", round: 2 }],
      ),
    ],
    [
      ...needSupplement("请补充出差行程。"),
      step("supplement", "已补充第一轮出差行程。"),
      step("return-supplement", "请继续补充住宿人员名单及入住日期说明。"),
    ],
    14,
  ),
  scenario(
    "supplement-other",
    "部门培训场地及资料费用",
    "supplement",
    "组织部门培训，场地和资料费用已审核。",
    [
      line("其他费用", "培训场地使用费", "1600.00", ["场地费用凭证.txt"]),
      line("办公费", "培训资料印制", "248.50", ["印制费用明细.csv"]),
    ],
    needSupplement("请补充培训签到表及场地支付记录。"),
    11,
    1,
  ),

  scenario(
    "approved-equipment",
    "高精度数据采集设备采购",
    "approved",
    "采购高精度数据采集设备，用于实验室多通道同步采样验证。三项费用分开列明。",
    [
      line("设备费", "多通道数据采集主机", "89999.99", [
        "设备费用凭证.txt",
        "设备型号及数量清单.csv",
        "付款申请依据.txt",
      ]),
      line("设备费", "信号调理应用", "12860.50", ["应用费用凭证.txt"]),
      line("材料费", "专用接线及屏蔽配件", "1468.15", ["配件清单.csv"]),
    ],
    approved(),
    5,
  ),
  scenario(
    "approved-note-supplement",
    "研发会议资料与快递费用",
    "approved",
    "",
    [
      line("办公费", "研发会议资料装订", "196.00", ["装订费用凭证.txt"]),
      line("其他费用", "试验材料快递", "37.60", ["快递费用凭证.txt"]),
    ],
    [
      ...needSupplement("请说明快递用途及收件项目。"),
      step(
        "supplement",
        "快递内容为研发样品，收件方为测试合作实验室，费用归属智能传感器研发项目。",
      ),
    ],
    8,
  ),
  scenario(
    "approved-files-supplement",
    "上海联合调试差旅",
    "approved",
    "联合调试任务的金额已审核，本轮只补交凭证文件。",
    [
      line(
        "差旅费",
        "上海往返交通",
        "468.50",
        ["交通费用凭证.txt"],
        [
          {
            name: "补交_上海联合调试出差行程及现场联调任务说明_含往返日期与参加人员明细.txt",
            round: 1,
          },
          { name: "补交_现场任务安排.csv", round: 1 },
        ],
      ),
      line(
        "差旅费",
        "上海住宿",
        "738.00",
        ["住宿费用凭证.txt"],
        [{ name: "补交_酒店支付记录.txt", round: 1 }],
      ),
    ],
    [
      ...needSupplement("请补交完整出差行程、现场任务安排和酒店支付记录。"),
      step("supplement"),
    ],
    10,
  ),
  scenario(
    "approved-other",
    "现场仪器校准服务",
    "approved",
    "完成现场仪器校准，按校准项目分别列示费用。",
    [
      line("其他费用", "温度传感器校准", "1850.00"),
      line("其他费用", "压力传感器校准", "1260.00", [
        "压力传感器校准费用.txt",
        "校准项目清单.csv",
      ]),
    ],
    [step("submit"), step("approve", "校准内容与服务费用已核对。", 1)],
    7,
    2,
  ),

  scenario(
    "posted-waiting",
    "现场调试工具及配件采购",
    "posted",
    "现场调试工具及配件已完成财务报销，等待确认到账。",
    [
      line("设备费", "便携调试工具套装", "1286.80"),
      line("材料费", "临时接线配件", "186.35"),
    ],
    [...approved(), step("post", "款项已按申请金额转出。")],
    4,
  ),
  scenario(
    "posted-joint-test",
    "客户联合试验差旅",
    "posted",
    "联合试验差旅已报销，等待申请人确认收到款项。",
    travel("联合试验", "486.00", "856.00"),
    [...approved(), step("post")],
    6,
  ),
  scenario(
    "posted-service",
    "实验室检测服务费用",
    "posted",
    "第三方检测服务费已完成转账，等待申请人确认到账。",
    [
      line("其他费用", "电磁兼容预测试", "3600.00", [
        "检测费用凭证.txt",
        "检测服务项目清单.csv",
      ]),
    ],
    [...approved(), step("post")],
    38,
  ),
  scenario(
    "posted-other",
    "月度办公耗材采购",
    "posted",
    "本月办公耗材费用已处理，待申请人确认。",
    [
      line("办公费", "打印耗材与标签纸", "642.70", [
        "办公耗材清单.csv",
        "采购费用凭证.txt",
      ]),
    ],
    [
      ...needSupplement("请补充办公耗材领用部门。"),
      step("supplement", "耗材由行政部、研发部共同领用，按清单列示。"),
      step("post"),
    ],
    9,
    1,
  ),

  scenario(
    "archived-normal",
    "试验台小型连接件采购",
    "archived",
    "少量连接件采购，报销款已收到并归档。",
    [line("材料费", "试验台连接件", "28.60", ["连接件采购凭证.txt"])],
    [...approved(), step("post"), step("confirm")],
    18,
  ),
  scenario(
    "archived-travel",
    "供应商技术交流差旅",
    "archived",
    "供应商技术交流差旅，申请人已确认收到报销款。",
    travel("供应商交流", "396.00", "680.00"),
    [...approved(), step("post"), step("confirm")],
    25,
  ),
  scenario(
    "archived-complex",
    "跨城市现场联调与验收支出",
    "archived",
    "分两次赴苏州、无锡现场完成联调和验收，包含交通、住宿、材料、打印和快递。各项凭证分别挂在对应费用明细下。",
    [
      line(
        "差旅费",
        "苏州往返高铁",
        "326.00",
        ["苏州去程车票.txt", "苏州返程车票.txt", "苏州车票付款记录.txt"],
        [{ name: "第一轮_苏州行程说明.txt", round: 1 }],
      ),
      line("差旅费", "无锡往返高铁", "288.50", [
        "无锡去程车票.txt",
        "无锡返程车票.txt",
      ]),
      line(
        "差旅费",
        "三晚住宿",
        "1380.00",
        ["住宿费用明细.csv", "酒店支付记录.txt"],
        [{ name: "第二轮_入住人员及日期清单.csv", round: 2 }],
      ),
      line("材料费", "现场接线与屏蔽耗材", "268.35"),
      line("办公费", "验收资料打印", "76.80"),
      line("其他费用", "样品与测试件快递", "59.40"),
    ],
    [
      step("submit"),
      step("reject", "请将苏州、无锡的交通分项列示。"),
      step("submit"),
      step("approve", "分项费用已重新审核。"),
      step("return-draft", "请核对第三项住宿金额后重新提交。"),
      step("submit"),
      step("approve", "住宿金额和出差安排一致。", 1),
      step("return-supplement", "请补充苏州出差行程。"),
      step("supplement", "已补充苏州现场安排。"),
      step("return-supplement", "请继续补充入住人员及日期明细。"),
      step("supplement"),
      step("post"),
      step("confirm"),
    ],
    70,
  ),
  scenario(
    "archived-other",
    "设备巡检与保养材料",
    "archived",
    "完成设备季度巡检和保养，款项已收到。",
    [
      line("材料费", "清洁与润滑材料", "316.90", ["保养材料采购清单.csv"]),
      line("设备费", "替换密封件", "528.40"),
    ],
    [
      step("submit"),
      step("approve", "巡检与保养费用核对通过。", 1),
      step("post"),
      step("confirm"),
    ],
    48,
    2,
  ),
];

const stableId = (key: string) => {
  const h = createHash("sha256")
    .update("oa-finance-scenarios/" + teamContext().teamId + "/" + key)
    .digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const timestamp = (time: number) =>
  new Date(time).toISOString().slice(0, 19).replace("T", " ");
export function buildFinanceScenario(
  example: Scenario,
  index: number,
  context: Context,
  day = localDay(),
) {
  const base = Date.parse(day + "T09:00:00Z") - example.age * 86400000;
  const applicant = context.applicants[example.applicant];
  if (!applicant) throw new Error("Missing applicant for " + example.title);
  const eid = stableId(example.key);
  const expense: any = {
    id: eid,
    code: `BX-${day.replaceAll("-", "")}-${String(index + 101).padStart(3, "0")}`,
    title: example.title,
    project_name: [
      "华东客户现场交付",
      "",
      "实验室设备更新",
      "研发样机试制",
      "",
    ][index % 5],
    description: example.description,
    applicant_id: applicant.id,
    status: "draft",
    supplement_round: 0,
    supplement_note: "",
    return_reason: "",
    reviewed_by: null,
    submitted_at: null,
    reviewed_at: null,
    payment_date: null,
    payment_reference: "",
    paid_at: null,
    paid_by: null,
    confirmed_at: null,
    total: money(
      example.items.reduce((sum, item) => sum + cents(item.amount), 0n),
    ),
    created_at: timestamp(base),
    updated_at: timestamp(base),
  };
  const items = example.items.map((item, position) => {
    const category = context.categories.find((c) => c.name === item.category);
    if (!category) throw new Error("Missing category " + item.category);
    return {
      id: stableId(example.key + "/item/" + position),
      expense_id: eid,
      category_id: category.id,
      category_name: category.name,
      expense_date: timestamp(base - (position % 3) * 86400000).slice(0, 10),
      description: item.description,
      amount: item.amount,
      position,
    };
  });
  const receipts: any[] = [];
  const history: any[] = [];
  const objects: { key: string; body: Buffer; type: string }[] = [];
  let ledger: any = null;
  const record = (
    actor: string,
    action: string,
    note: string,
    time: number,
    snapshot: any = null,
  ) =>
    history.push({
      id: stableId(example.key + "/history/" + history.length),
      expense_id: eid,
      actor_id: actor,
      action,
      note,
      snapshot: snapshot ? JSON.stringify(snapshot) : null,
      created_at: timestamp(time),
    });
  const addRound = (round: number, time: number) => {
    for (const [position, item] of example.items.entries())
      for (const [fileIndex, file] of item.attachments.entries()) {
        if (file.round !== round) continue;
        const rid = stableId(
            example.key + "/receipt/" + position + "/" + fileIndex,
          ),
          key = teamObjectKey("finance", `${eid}/${rid}/${file.name}`);
        const created = time + (position * 20 + fileIndex) * 1000;
        const body = Buffer.from(
          file.name.endsWith(".csv")
            ? `费用事项,费用说明,金额（元）,发生日期\n${example.title},${item.description},${item.amount},${items[position].expense_date}\n`
            : `${file.name}\n申请事项：${example.title}\n费用说明：${item.description}\n金额：${item.amount} 元\n发生日期：${items[position].expense_date}\n申请人：${applicant.name}\n`,
        );
        const type = file.name.endsWith(".csv") ? "text/csv" : "text/plain";
        objects.push({ key, body, type });
        receipts.push({
          id: rid,
          expense_id: eid,
          expense_item_id: items[position].id,
          name: file.name,
          object_key: key,
          mime_type: type,
          size: body.length,
          uploaded_by: applicant.id,
          kind: round ? "supplement" : "original",
          supplement_round: round,
          created_at: timestamp(created),
        });
        record(
          applicant.id,
          round ? "上传补充材料" : "上传凭证",
          file.name,
          created,
        );
      }
  };
  record(applicant.id, "创建报销单", "", base);
  addRound(0, base + 600000);
  const uploadedRounds = new Set([0]);
  for (const [i, event] of example.flow.entries()) {
    const time = base + (i + 1) * 10800000,
      at = timestamp(time);
    const reviewer = context.reviewers[event.reviewer || 0];
    const requireState = (state: string) => {
      if (expense.status !== state)
        throw new Error(`${example.key}: ${event.kind} from ${expense.status}`);
    };
    let actor = applicant.id,
      action = "",
      snapshot: any = null;
    if (event.kind === "submit") {
      requireState("draft");
      snapshot = { ...expense, items, receipts: [...receipts] };
      Object.assign(expense, {
        status: "submitted",
        submitted_at: at,
        reviewed_at: null,
        reviewed_by: null,
        return_reason: "",
      });
      action = "提交审核";
    }
    if (event.kind === "approve" || event.kind === "reject") {
      requireState("submitted");
      actor = reviewer.id;
      Object.assign(expense, {
        status: event.kind === "approve" ? "approved" : "draft",
        reviewed_by: actor,
        reviewed_at: event.kind === "approve" ? at : null,
        return_reason: event.kind === "reject" ? event.note : "",
      });
      action = event.kind === "approve" ? "审核通过" : "退回修改";
    }
    if (event.kind === "return-draft" || event.kind === "return-supplement") {
      requireState("approved");
      actor = context.accountant.id;
      expense.status = event.kind === "return-draft" ? "draft" : "supplement";
      expense.return_reason = event.note;
      expense.supplement_note = "";
      if (event.kind === "return-draft") expense.reviewed_at = null;
      else expense.supplement_round++;
      action =
        event.kind === "return-draft"
          ? "财务退回草稿（需重新审核）"
          : "财务退回补充材料（无需重审）";
    }
    if (event.kind === "supplement") {
      requireState("supplement");
      addRound(expense.supplement_round, time - 1800000);
      uploadedRounds.add(expense.supplement_round);
      const added = receipts.filter(
        (r) => r.supplement_round === expense.supplement_round,
      );
      if (!event.note && !added.length) throw new Error("Empty supplement");
      expense.status = "approved";
      expense.return_reason = "";
      expense.supplement_note = event.note;
      snapshot = { receipts: added, round: expense.supplement_round };
      action = "提交补充材料，交财务办理";
    }
    if (event.kind === "post") {
      requireState("approved");
      actor = context.accountant.id;
      Object.assign(expense, {
        status: "posted",
        payment_date: at.slice(0, 10),
        payment_reference: `网银转账回单 FK-${at.slice(0, 10).replaceAll("-", "")}-${index + 101}`,
        paid_at: at,
        paid_by: actor,
        return_reason: "",
      });
      ledger = {
        id: stableId(example.key + "/ledger"),
        expense_id: eid,
        amount: expense.total,
        posting_date: expense.payment_date,
        actor_id: actor,
        reason: event.note,
        created_at: at,
      };
      snapshot = {
        payment_date: expense.payment_date,
        posting_date: expense.payment_date,
        payment_reference: expense.payment_reference,
        amount: expense.total,
      };
      action = "完成报销并记账";
    }
    if (event.kind === "confirm") {
      requireState("posted");
      expense.status = "archived";
      expense.confirmed_at = at;
      action = "申请人确认到账，单据归档";
    }
    expense.updated_at = at;
    record(actor, action, event.note, time, snapshot);
  }
  if (
    expense.status === "supplement" &&
    !uploadedRounds.has(expense.supplement_round)
  )
    addRound(
      expense.supplement_round,
      base + (example.flow.length + 0.5) * 10800000,
    );
  if (expense.status !== example.status)
    throw new Error("Final state mismatch: " + example.key);
  history.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return { expense, items, receipts, history, ledger, objects };
}
