import assert from "node:assert/strict";
import test from "node:test";
import {
  canReadSeal,
  sealActions,
  sealStates,
} from "../apps/seals/shared/policy.ts";
const allowed: any = {
  member: {
    draft: ["edit", "submit"],
    submitted: [],
    stamping: [],
    confirming: ["confirm"],
    archived: [],
  },
  admin: {
    draft: [],
    submitted: ["review"],
    stamping: [],
    confirming: [],
    archived: [],
  },
  operator: {
    draft: [],
    submitted: [],
    stamping: ["stamp"],
    confirming: [],
    archived: [],
  },
};
for (const role of Object.keys(allowed))
  test("印鉴三类申请的五状态可见范围及动作集合：" + role, () => {
    const actor = { id: "self", role };
    for (const status of Object.keys(sealStates)) {
      const own = { applicant_id: "self", status },
        other = { applicant_id: "other", status };
      const visible =
        role === "admin"
          ? status !== "draft"
          : role === "operator"
            ? ["stamping", "confirming", "archived"].includes(status)
            : false;
      assert.equal(canReadSeal(actor, own), true);
      assert.equal(canReadSeal(actor, other), visible);
      const p = role === "member" ? own : other;
      assert.deepEqual(
        Object.entries(sealActions(actor, p))
          .filter(([, v]) => v)
          .map(([k]) => k)
          .sort(),
        allowed[role][status].sort(),
      );
      const ownActions = sealActions(actor, own);
      assert.equal(ownActions.edit, status === "draft");
      assert.equal(ownActions.submit, status === "draft");
      assert.equal(ownActions.confirm, status === "confirming");
      assert.equal(
        ownActions.review,
        role === "admin" && status === "submitted",
      );
      assert.equal(
        ownActions.stamp,
        role === "operator" && status === "stamping",
      );
    }
    assert.equal(
      canReadSeal(actor, { applicant_id: "self", status: "unknown" }),
      false,
    );
  });
