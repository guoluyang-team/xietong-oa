import test from "node:test";
import assert from "node:assert/strict";
import {
  canReadExpense,
  canReadCompanyExpense,
  expenseActions,
  expenseStates,
  financeViews,
  canApply,
} from "../apps/finance/shared/policy.ts";
for (const role of ["member", "admin", "accountant"]) {
  test(`财务六状态可见性和职责分离：${role}`, () => {
    const actor = { id: "actor", role };
    for (const status of Object.keys(expenseStates)) {
      const other = {
        applicant_id: "other",
        reviewer_id: "actor",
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
      const own = { ...other, applicant_id: "actor", reviewer_id: "other" };
      assert.equal(canReadExpense(actor, own), role === "member" || expected);
      assert.equal(canApply(actor), role === "member");
      const actions = expenseActions(actor, own);
      assert.equal(actions.edit, role === "member" && status === "draft");
      assert.equal(
        actions.supplement,
        role === "member" && status === "supplement",
      );
      assert.equal(actions.confirm, role === "member" && status === "posted");
      for (const key of ["review", "post", "return", "verifyPayment"] as const)
        assert.equal(actions[key], false);
      assert.equal(
        expenseActions(actor, other).review,
        role === "admin" && status === "submitted",
      );
      assert.equal(
        expenseActions(actor, other).post,
        role === "accountant" && status === "approved",
      );
    }
    assert.equal(
      financeViews(role).some((v) => v.id === "review"),
      role === "admin",
    );
    assert.equal(
      financeViews(role).some((v) => v.id === "posting"),
      role === "accountant",
    );
    assert.equal(
      financeViews(role).some((v) => v.id === "ledger"),
      role !== "member",
    );
    assert.equal(
      financeViews(role).some((v) => v.id === "mine"),
      role === "member",
    );
  });
}
test("历史未核对付款不能确认，任一审核人可审核待审核单据", () => {
  const e = { applicant_id: "a", reviewer_id: "b", status: "posted" };
  assert.equal(expenseActions({ id: "a", role: "member" }, e).confirm, false);
  assert.equal(
    expenseActions({ id: "c", role: "accountant" }, e).verifyPayment,
    true,
  );
  assert.equal(
    expenseActions({ id: "c", role: "admin" }, { ...e, status: "submitted" })
      .review,
    true,
  );
});
