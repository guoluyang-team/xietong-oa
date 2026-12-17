import assert from "node:assert/strict";
import test from "node:test";
import { cents } from "../apps/finance/server/money.ts";
import { inTeam } from "../packages/server/team-context.ts";
import {
  financeScenarios,
  buildFinanceScenario as rawbuildFinanceScenario,
} from "../scripts/oa-finance-scenarios.ts";
const scenarioTeam = <T>(fn: () => T) =>
  inTeam(
    {
      teamId: "10000000-0000-4000-8000-000000000001",
      actorId: "scenario-test",
    },
    fn,
  );
const context = {
  applicants: [
    { id: "applicant-a", name: "申请人甲" },
    { id: "applicant-b", name: "申请人乙" },
    { id: "applicant-c", name: "申请人丙" },
  ],
  reviewers: [
    { id: "reviewer-a", name: "审核甲" },
    { id: "reviewer-b", name: "审核乙" },
  ],
  accountant: { id: "accountant", name: "财务" },
  categories: ["材料费", "设备费", "差旅费", "办公费", "其他费用"].map(
    (name) => ({ id: name, name }),
  ),
};
const data = scenarioTeam(() =>
  financeScenarios.map((example, index) =>
    buildFinanceScenario(example, index, context, "2026-10-10"),
  ),
);
test("追加示例涵盖六状态、多申请人、空值和复杂处理过程", () => {
  for (const status of [
    "draft",
    "submitted",
    "supplement",
    "approved",
    "posted",
    "archived",
  ])
    assert.equal(
      data.filter((d) => d.expense.status === status).length,
      4,
      status,
    );
  assert.equal(new Set(data.map((d) => d.expense.applicant_id)).size, 3);
  assert.equal(new Set(data.map((d) => d.expense.id)).size, 24);
  assert.ok(
    data.some((d) => !d.expense.description && d.receipts.length === 0),
  );
  assert.ok(data.some((d) => d.expense.description.length > 500));
  assert.ok(data.some((d) => d.items.length >= 6));
  assert.ok(data.some((d) => d.expense.supplement_round === 2));
  for (const d of data.filter((d) => d.expense.status === "posted")) {
    assert.equal(d.history.at(-1)?.action, "完成报销并记账");
    assert.equal(d.expense.confirmed_at, null);
  }
  assert.ok(
    data.some((d) =>
      d.history.some(
        (h) => h.action === "提交补充材料，交财务办理" && h.note === "",
      ),
    ),
  );
  assert.ok(
    data.some(
      (d) =>
        d.expense.supplement_note &&
        d.receipts.every((r) => r.kind === "original"),
    ),
  );
});
test("每张示例的金额、凭证归属、日期、状态和台账一致", () => {
  for (const d of data) {
    assert.equal(
      d.items.reduce((sum, i) => sum + cents(i.amount), 0n),
      cents(d.expense.total),
      d.expense.title,
    );
    for (const receipt of d.receipts) {
      assert.ok(d.items.some((i) => i.id === receipt.expense_item_id));
      assert.ok(receipt.supplement_round <= d.expense.supplement_round);
      assert.ok(
        d.objects.some(
          (o) => o.key === receipt.object_key && o.body.length === receipt.size,
        ),
      );
    }
    if (d.expense.status !== "draft")
      for (const item of d.items)
        assert.ok(
          d.receipts.some(
            (r) => r.expense_item_id === item.id && r.kind === "original",
          ),
        );
    const paid = ["posted", "archived"].includes(d.expense.status);
    assert.equal(Boolean(d.ledger), paid);
    assert.equal(
      Boolean(
        d.expense.payment_date &&
        d.expense.paid_by &&
        d.expense.payment_reference,
      ),
      paid,
    );
    if (paid) {
      assert.equal(d.ledger.amount, d.expense.total);
      assert.equal(d.ledger.posting_date, d.expense.payment_date);
    }
    assert.equal(
      Boolean(d.expense.confirmed_at),
      d.expense.status === "archived",
    );
    if (
      ["supplement", "approved", "posted", "archived"].includes(
        d.expense.status,
      )
    )
      assert.ok(d.expense.reviewed_by && d.expense.reviewed_at);
    if (d.expense.status === "supplement") assert.ok(d.expense.return_reason);
    assert.equal(d.history[0].action, "创建报销单");
    for (let i = 0; i < d.history.length; i++) {
      assert.ok(d.history[i].created_at < "2026-10-11");
      if (i) assert.ok(d.history[i].created_at >= d.history[i - 1].created_at);
    }
    for (const h of d.history.filter((h) => h.action === "提交审核")) {
      const snapshot = JSON.parse(h.snapshot);
      assert.equal(snapshot.status, "draft");
      assert.equal(snapshot.id, d.expense.id);
    }
  }
});
test("追加示例使用稳定标识，重复生成不会换单号身份", () => {
  for (const [i, example] of financeScenarios.entries())
    assert.equal(
      buildFinanceScenario(example, i, context, "2026-11-10").expense.id,
      data[i].expense.id,
    );
});

function buildFinanceScenario(
  ...args: Parameters<typeof rawbuildFinanceScenario>
) {
  return scenarioTeam(() => rawbuildFinanceScenario(...args));
}
