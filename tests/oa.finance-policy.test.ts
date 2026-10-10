import test from "node:test";
import assert from "node:assert/strict";
import {
  canReadExpense,
  canReadCompanyExpense,
  expenseActions,
  expenseStates,
  financeViews,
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
      assert.equal(canReadExpense(actor, own), true);
      const actions = expenseActions(actor, own);
      assert.equal(actions.edit, status === "draft");
      assert.equal(actions.supplement, status === "supplement");
      assert.equal(actions.confirm, status === "posted");
      for (const key of [
        "review",
        "post",
        "return",
        "reassign",
        "verifyPayment",
      ] as const)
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
  });
}
test("历史未核对付款不能确认，非指定审核人不能审核", () => {
  const e = { applicant_id: "a", reviewer_id: "b", status: "posted" };
  assert.equal(expenseActions({ id: "a", role: "member" }, e).confirm, false);
  assert.equal(
    expenseActions({ id: "c", role: "accountant" }, e).verifyPayment,
    true,
  );
  assert.equal(
    expenseActions({ id: "c", role: "admin" }, { ...e, status: "submitted" })
      .review,
    false,
  );
});
