import assert from "node:assert/strict";
import test from "node:test";
import { inTeam } from "../packages/server/team-context.ts";
import {
  paymentScenarios,
  buildPaymentScenario as rawbuildPaymentScenario,
} from "../scripts/oa-payment-scenarios.ts";
import {
  buildSealScenario as rawbuildSealScenario,
  sealScenarios,
} from "../scripts/oa-seal-scenarios.ts";
const scenarioTeam = <T>(fn: () => T) =>
  inTeam(
    {
      teamId: "10000000-0000-4000-8000-000000000001",
      actorId: "scenario-test",
    },
    fn,
  );
const applicants = [
  { id: "a", name: "甲" },
  { id: "b", name: "乙" },
  { id: "c", name: "丙" },
];
const seals = scenarioTeam(() =>
  sealScenarios.map((s, i) =>
    buildSealScenario(
      s,
      i,
      { applicants, reviewers: [{ id: "r" }], operator: { id: "op" } },
      "2026-10-11",
    ),
  ),
);
const context = {
  applicants,
  accountant: { id: "f" },
  categories: [{ id: "cat", name: "设备费" }],
};
const payments = scenarioTeam(() =>
  paymentScenarios.map((s, i) =>
    buildPaymentScenario(s, i, context, "2026-10-11"),
  ),
);
test("独立印鉴示例覆盖三类五状态，原稿、扫描件和退回重做仅归属本应用", () => {
  for (const type of ["purchase", "sale", "other"])
    for (const status of [
      "draft",
      "submitted",
      "stamping",
      "confirming",
      "archived",
    ])
      assert.equal(
        seals.filter(
          (d) => d.request.type === type && d.request.status === status,
        ).length,
        3,
      );
  assert.ok(seals.some((d) => d.request.scan_round === 2));
  for (const d of seals) {
    assert.ok(!("document" in d));
    assert.ok(!("project_id" in d.request));
    for (const o of d.objects) assert.ok(o.key.startsWith("seals/"));
  }
});
test("独立对公示例覆盖六状态、独立多页合同和发票，付款只生成一条台账", () => {
  for (const status of [
    "draft",
    "supplement",
    "approved",
    "invoice_pending",
    "writeoff",
    "archived",
  ])
    assert.equal(payments.filter((d) => d.payment.status === status).length, 6);
  assert.ok(
    payments.some(
      (d) =>
        d.attachments.filter((a) => a.document_type === "contract").length > 1,
    ),
  );
  for (const d of payments) {
    assert.ok(!("contract_id" in d.payment));
    assert.ok(!("project_id" in d.payment));
    assert.equal(!!d.ledger, !!d.payment.paid_at);
    if (d.payment.status !== "draft")
      assert.ok(d.attachments.some((a) => a.document_type === "contract"));
    for (const a of d.attachments)
      assert.ok(
        d.objects.some(
          (o) => o.key === a.object_key && o.body.length === a.size,
        ),
      );
  }
});
test("独立示例标识稳定，文件按支付单隔离", () => {
  payments.forEach((d, i) =>
    assert.equal(
      buildPaymentScenario(paymentScenarios[i], i, context, "2027-01-01")
        .payment.id,
      d.payment.id,
    ),
  );
  const keys = payments.flatMap((d) => d.objects.map((o) => o.key));
  assert.equal(new Set(keys).size, keys.length);
});

function buildPaymentScenario(
  ...args: Parameters<typeof rawbuildPaymentScenario>
) {
  return scenarioTeam(() => rawbuildPaymentScenario(...args));
}

function buildSealScenario(...args: Parameters<typeof rawbuildSealScenario>) {
  return scenarioTeam(() => rawbuildSealScenario(...args));
}
