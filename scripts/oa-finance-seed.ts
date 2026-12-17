import { cents, money } from "../apps/finance/server/money.ts";
import { id, localDay } from "../packages/server/core.ts";
import { createDatabase } from "../packages/server/db.ts";
import { putObject } from "../packages/server/storage.ts";
import { teamObjectKey } from "../packages/server/team-context.ts";

export async function seedFinance(
  db: Pick<ReturnType<typeof createDatabase>, "one" | "rows" | "run">,
  actors: { applicant: string; reviewer: string; accountant: string },
) {
  if (await db.one("SELECT id FROM expenses LIMIT 1")) return;
  for (const name of ["材料费", "设备费", "差旅费", "办公费", "其他费用"])
    await db.run("INSERT IGNORE INTO categories(id,name) VALUES(?,?)", [
      id(),
      name,
    ]);
  const categories = await db.rows("SELECT id,name FROM categories");
  const examples = [
    {
      status: "draft",
      title: "研发试验材料采购",
      category: "材料费",
      amount: "286.50",
      items: ["传感器接插件", "试验连接线"],
    },
    {
      status: "submitted",
      title: "项目调研差旅报销",
      category: "差旅费",
      amount: "936.80",
      items: ["往返高铁车票", "酒店住宿"],
    },
    {
      status: "supplement",
      title: "客户现场技术服务差旅",
      category: "差旅费",
      amount: "680.30",
      items: ["现场往返交通", "住宿费用"],
    },
    {
      status: "approved",
      title: "实验室办公用品采购",
      category: "办公费",
      amount: "420.00",
      items: ["档案资料盒", "标签纸及耗材"],
    },
    {
      status: "posted",
      title: "设备维护配件采购",
      category: "设备费",
      amount: "1580.00",
      items: ["设备替换配件", "安装辅材"],
    },
    {
      status: "archived",
      title: "会议材料及用品采购",
      category: "办公费",
      amount: "320.00",
      items: ["会议材料印制", "会议用品"],
    },
  ];
  for (const [index, example] of examples.entries()) {
    const eid = id(),
      day = localDay(),
      category = categories.find((c) => c.name === example.category)!;
    await db.run(
      "INSERT INTO expenses(id,code,title,project_name,description,applicant_id,status,total) VALUES(?,?,?,?,?,?,'draft',?)",
      [
        eid,
        `BX-${day.replaceAll("-", "")}-${String(index + 1).padStart(3, "0")}`,
        example.title,
        [
          "研发样机试制",
          "华东客户现场交付",
          "华东客户现场交付",
          "",
          "实验室设备更新",
          "",
        ][index],
        "",
        actors.applicant,
        example.amount,
      ],
    );
    const total = cents(example.amount),
      first = total / 2n;
    for (const [position, description] of example.items.entries()) {
      const itemId = id(),
        amount = money(position === 0 ? first : total - first);
      await db.run(
        "INSERT INTO expense_items(id,expense_id,category_id,category_name,expense_date,description,amount,position) VALUES(?,?,?,?,?,?,?,?)",
        [
          itemId,
          eid,
          category.id,
          category.name,
          day,
          description,
          amount,
          position,
        ],
      );
      const names =
        position === 0 ? ["费用发票.txt", "支付记录.txt"] : ["费用发票.txt"];
      for (const name of names) {
        const rid = id(),
          key = teamObjectKey("finance", `${eid}/${rid}/${name}`);
        const body = Buffer.from(
          `${description}\n金额：${amount} 元\n日期：${day}\n`,
        );
        await putObject(key, body, "text/plain");
        await db.run(
          "INSERT INTO receipts(id,expense_id,expense_item_id,name,object_key,mime_type,size,uploaded_by) VALUES(?,?,?,?,?,'text/plain',?,?)",
          [rid, eid, itemId, name, key, body.length, actors.applicant],
        );
      }
    }
    const record = async (actor: string, action: string, note = "") =>
      db.run(
        "INSERT INTO expense_history(id,expense_id,actor_id,action,note) VALUES(?,?,?,?,?)",
        [id(), eid, actor, action, note],
      );
    await record(actors.applicant, "创建报销单");
    if (index > 0) {
      await db.run(
        "UPDATE expenses SET status='submitted',submitted_at=NOW() WHERE id=?",
        [eid],
      );
      const snapshot = {
        ...(await db.one("SELECT * FROM expenses WHERE id=?", [eid])),
        status: "draft",
        items: await db.rows(
          "SELECT * FROM expense_items WHERE expense_id=? ORDER BY position",
          [eid],
        ),
        receipts: await db.rows("SELECT * FROM receipts WHERE expense_id=?", [
          eid,
        ]),
      };
      await db.run(
        "INSERT INTO expense_history(id,expense_id,actor_id,action,snapshot) VALUES(?,?,?,'提交审核',?)",
        [id(), eid, actors.applicant, JSON.stringify(snapshot)],
      );
    }
    if (index >= 2) {
      await db.run(
        "UPDATE expenses SET status='approved',reviewed_by=?,reviewed_at=NOW() WHERE id=?",
        [actors.reviewer, eid],
      );
      await record(actors.reviewer, "审核通过", "费用与凭证已核对");
    }
    if (example.status === "supplement") {
      await db.run(
        "UPDATE expenses SET status='supplement',supplement_round=1,return_reason='请补充出差行程说明' WHERE id=?",
        [eid],
      );
      await record(
        actors.accountant,
        "财务退回补充材料（无需重审）",
        "请补充出差行程说明",
      );
    }
    if (index >= 4) {
      await db.run(
        "INSERT INTO ledger(id,expense_id,amount,posting_date,actor_id,reason) VALUES(?,?,?,?,?,'费用已核对')",
        [id(), eid, example.amount, day, actors.accountant],
      );
      await db.run(
        "UPDATE expenses SET status='posted',payment_date=?,payment_reference=?,paid_at=NOW(),paid_by=? WHERE id=?",
        [
          day,
          `FK-${day.replaceAll("-", "")}-${index + 1}`,
          actors.accountant,
          eid,
        ],
      );
      await record(actors.accountant, "完成报销并记账");
    }
    if (example.status === "archived") {
      await db.run(
        "UPDATE expenses SET status='archived',confirmed_at=NOW() WHERE id=?",
        [eid],
      );
      await record(actors.applicant, "申请人确认到账，单据归档");
    }
  }
}
