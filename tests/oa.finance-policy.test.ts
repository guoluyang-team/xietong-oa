import assert from "node:assert/strict";
import test from "node:test";
import {
  canApply,
  canReadCompanyExpense,
  canReadExpense,
  expenseActions,
  expenseStates,
  financeStatusOptions,
  financeViews,
} from "../apps/finance/shared/policy.ts";
for (const role of ["member", "admin", "accountant"]) {
  test(`财务六状态可见性和岗位处理：${role}`, () => {
    const actor = { id: "actor", role };
    for (const status of Object.keys(expenseStates)) {
      const other = {
        applicant_id: "other",
        status,
        payment_date: "2026-01-01",
      };
      const expected =
        role === "admin"
          ? status !== "draft"
          : role === "accountant"
            ? ["supplement", "approved", "posted", "archived"].includes(status)
            : false;
      assert.equal(canReadExpense(actor, other), expected);
      assert.equal(canReadCompanyExpense(actor, other), expected);
      const own = { ...other, applicant_id: "actor" };
      assert.equal(canReadExpense(actor, own), true);
      assert.equal(canApply(actor), true);
      const actions = expenseActions(actor, own);
      assert.equal(actions.edit, status === "draft");
      assert.equal(actions.supplement, status === "supplement");
      assert.equal(actions.confirm, status === "posted");
      assert.equal(actions.review, role === "admin" && status === "submitted");
      assert.equal(
        actions.post,
        role === "accountant" && status === "approved",
      );
      assert.equal(
        actions.return,
        role === "accountant" && ["approved", "supplement"].includes(status),
      );
      assert.equal(
        expenseActions(actor, other).review,
        role === "admin" && status === "submitted",
      );
      assert.equal(
        expenseActions(actor, other).post,
        role === "accountant" && status === "approved",
      );
    }
    assert.deepEqual(
      financeViews(role).map((view) => view.id),
      role === "member"
        ? ["expenses", "payments"]
        : ["expenses", "payments", "ledger"],
    );
    assert.deepEqual(
      financeStatusOptions(role).map((option) => option.id),
      Object.keys(expenseStates).filter((status) =>
        canReadExpense(actor, { applicant_id: actor.id, status }),
      ),
    );
  });
}
test("只有申请人可确认到账，任一审核人可审核待审核单据", () => {
  const e = { applicant_id: "a", status: "posted", payment_date: "2026-01-01" };
  assert.equal(expenseActions({ id: "a", role: "member" }, e).confirm, true);
  assert.equal(
    expenseActions({ id: "c", role: "accountant" }, e).confirm,
    false,
  );
  assert.equal(
    expenseActions({ id: "c", role: "admin" }, { ...e, status: "submitted" })
      .review,
    true,
  );
});

const expectedActions: Record<string, Record<string, string[]>> = {
  member: {
    draft: ["edit", "submit"],
    submitted: [],
    supplement: ["supplement"],
    approved: [],
    posted: ["confirm"],
    archived: [],
  },
  admin: {
    draft: [],
    submitted: ["review"],
    supplement: [],
    approved: [],
    posted: [],
    archived: [],
  },
  accountant: {
    draft: [],
    submitted: [],
    supplement: ["return"],
    approved: ["post", "return"],
    posted: [],
    archived: [],
  },
};
for (const [role, statuses] of Object.entries(expectedActions)) {
  test(`当前状态的操作集合，不包含其他阶段的入口：${role}`, () => {
    for (const [status, expected] of Object.entries(statuses)) {
      const actual = expenseActions(
        { id: "actor", role },
        {
          applicant_id: role === "member" ? "actor" : "applicant",
          status,
          payment_date:
            status === "posted" || status === "archived" ? "2026-10-10" : null,
        },
      );
      assert.deepEqual(
        Object.entries(actual)
          .filter(([, allowed]) => allowed)
          .map(([key]) => key)
          .sort(),
        [...expected].sort(),
        status,
      );
    }
  });
}
