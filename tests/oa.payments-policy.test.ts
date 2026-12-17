import assert from "node:assert/strict";
import test from "node:test";
import {
  canReadPayment,
  paymentActions,
  paymentStates,
  paymentStatusOptions,
} from "../apps/finance/shared/payments.ts";
const actions: Record<string, Record<string, string[]>> = {
  member: {
    draft: ["edit", "submit", "remove"],
    supplement: ["supplement"],
    approved: [],
    invoice_pending: ["invoice"],
    writeoff: [],
    archived: [],
  },
  admin: {
    draft: [],
    supplement: [],
    approved: [],
    invoice_pending: [],
    writeoff: [],
    archived: [],
  },
  accountant: {
    draft: [],
    supplement: ["returnDraft"],
    approved: ["returnDraft", "returnSupplement", "pay"],
    invoice_pending: [],
    writeoff: ["writeoff"],
    archived: [],
  },
};
for (const role of Object.keys(actions))
  test(`对公支付六状态的可见范围和完整操作集合：${role}`, () => {
    const user = { id: "actor", role };
    for (const status of Object.keys(paymentStates)) {
      const own = { applicant_id: "actor", status },
        other = { applicant_id: "other", status };
      const company =
        role === "admin"
          ? status !== "draft"
          : role === "accountant"
            ? [
                "supplement",
                "approved",
                "invoice_pending",
                "writeoff",
                "archived",
              ].includes(status)
            : false;
      assert.equal(canReadPayment(user, own), true);
      assert.equal(canReadPayment(user, other), company);
      const p = role === "member" ? own : other;
      assert.deepEqual(
        Object.entries(paymentActions(user, p))
          .filter(([, v]) => v)
          .map(([k]) => k)
          .sort(),
        [...actions[role][status]].sort(),
      );
      const ownActions = paymentActions(user, own);
      assert.equal(ownActions.edit, status === "draft");
      assert.equal(ownActions.submit, status === "draft");
      assert.equal(ownActions.supplement, status === "supplement");
      assert.equal(ownActions.invoice, status === "invoice_pending");
      assert.equal(
        ownActions.pay,
        role === "accountant" && status === "approved",
      );
      assert.equal(
        ownActions.writeoff,
        role === "accountant" && status === "writeoff",
      );
    }
    assert.equal(
      canReadPayment(user, { applicant_id: user.id, status: "posted" }),
      false,
    );
    assert.deepEqual(
      paymentStatusOptions(role).map((s) => s.id),
      Object.keys(paymentStates).filter((status) =>
        canReadPayment(user, { applicant_id: user.id, status }),
      ),
    );
  });
