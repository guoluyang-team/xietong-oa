import test from "node:test";
import assert from "node:assert/strict";
import {
  canReadExpense,
  expenseActions,
  financeViews,
} from "../apps/finance/shared/policy.ts";
const states = [
  "draft",
  "submitted",
  "rejected",
  "approved",
  "posted",
  "reversed",
  "cancelled",
];
for (const role of ["member", "reviewer", "accountant", "admin"]) {
  test(`财务界面与服务权限一致：${role}`, () => {
    const actor = { id: "actor", role };
    const tabs = financeViews(role).map((v) => v.id);
    assert.ok(tabs.includes("mine"));
    assert.equal(tabs.includes("review"), ["reviewer", "admin"].includes(role));
    assert.equal(
      tabs.includes("reviewed"),
      ["reviewer", "admin"].includes(role),
    );
    assert.equal(
      tabs.includes("posting"),
      ["accountant", "admin"].includes(role),
    );
    assert.equal(
      tabs.includes("ledger"),
      ["accountant", "admin"].includes(role),
    );
    for (const status of states) {
      const own = { applicant_id: "actor", reviewer_id: "other", status };
      assert.equal(canReadExpense(actor, own), true);
      const ownActions = expenseActions(actor, own);
      assert.equal(ownActions.edit, ["draft", "rejected"].includes(status));
      assert.equal(ownActions.withdraw, status === "submitted");
      for (const key of [
        "review",
        "post",
        "return",
        "reverse",
        "reassign",
      ] as const)
        assert.equal(ownActions[key], false);
      const others = { applicant_id: "other", reviewer_id: "actor", status };
      const actions = expenseActions(actor, others);
      assert.equal(
        canReadExpense(actor, others),
        !["draft", "cancelled"].includes(status) && role !== "member",
      );
      assert.equal(actions.edit, false);
      assert.equal(
        actions.review,
        ["reviewer", "admin"].includes(role) && status === "submitted",
      );
      assert.equal(
        actions.post,
        ["accountant", "admin"].includes(role) && status === "approved",
      );
      assert.equal(
        actions.return,
        ["accountant", "admin"].includes(role) && status === "approved",
      );
      assert.equal(
        actions.reverse,
        ["accountant", "admin"].includes(role) && status === "posted",
      );
      assert.equal(
        actions.reassign,
        role === "admin" && status === "submitted",
      );
      assert.equal(
        canReadExpense(actor, { ...others, reviewer_id: "unassigned" }),
        !["draft", "cancelled"].includes(status) &&
          ["admin", "accountant"].includes(role),
      );
    }
  });
}
