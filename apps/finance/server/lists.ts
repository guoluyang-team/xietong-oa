import type { Express } from "express";
import { z } from "zod";
import { directory, identity } from "../../../packages/server/identity.ts";
import { canAccount, canApply, canReview } from "../shared/policy.ts";
import { one, rows, transaction, type DB } from "./db.ts";
const base = "/api/finance/v1/teams/:teamId";
const querySchema = z
  .object({
    q: z.string().trim().max(160).default(""),
    status: z.string().max(30).default(""),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    size: z.coerce.number().int().min(1).max(100).default(20),
    scope: z.enum(["all", "mine", "actionable", "blocked"]).default("all"),
    sort: z
      .enum(["updated", "oldest", "amount_desc", "amount_asc"])
      .default("updated"),
    late: z.enum(["0", "1"]).default("0"),
  })
  .strict();
const states = {
  expenses: [
    "draft",
    "submitted",
    "supplement",
    "approved",
    "posted",
    "archived",
  ],
  payments: [
    "draft",
    "supplement",
    "approved",
    "invoice_pending",
    "writeoff",
    "archived",
  ],
};
export function registerFinanceLists(app: Express) {
  for (const kind of ["expenses", "payments"] as const)
    app.get(base + "/" + kind, async (req, res) => {
      const q = querySchema.parse(req.query),
        u = identity(),
        payment = kind === "payments";
      const table = payment ? "payment_requests" : "expenses",
        history = payment ? "payment_history" : "expense_history",
        fk = payment ? "payment_id" : "expense_id";
      const permission: string[] = [],
        params: any[] = [];
      if (canApply(u)) {
        permission.push("p.applicant_id=?");
        params.push(u.id);
      }
      if (canReview(u)) permission.push("p.status<>'draft'");
      if (canAccount(u))
        permission.push(
          payment
            ? "p.status IN ('supplement','approved','invoice_pending','writeoff','archived')"
            : "p.status IN ('supplement','approved','posted','archived')",
        );
      const access =
        "(" +
        (permission.join(" OR ") || "FALSE") +
        ")" +
        (payment ? " AND p.deleted_at IS NULL" : "");
      const where = [access],
        values = [...params];
      if (q.status) {
        where.push("p.status=?");
        values.push(states[kind].includes(q.status) ? q.status : "invalid");
      }
      if (q.scope === "mine") {
        where.push("p.applicant_id=?");
        values.push(u.id);
      }
      if (q.scope === "actionable") {
        const actions: string[] = [];
        if (canApply(u)) {
          actions.push(
            `(p.applicant_id=? AND p.status IN (${payment ? "'draft','supplement','invoice_pending'" : "'draft','supplement','posted'"}))`,
          );
          values.push(u.id);
        }
        if (canReview(u) && !payment) {
          actions.push("p.status='submitted'");
        }
        if (canAccount(u)) {
          actions.push(
            `p.status IN (${payment ? "'approved','writeoff'" : "'approved'"})`,
          );
        }
        where.push("(" + (actions.join(" OR ") || "FALSE") + ")");
      }
      if (q.scope === "blocked") {
        const blocked: string[] = [];
        const roles = payment
          ? [["accountant", "'approved','writeoff'"]]
          : [
              ["admin", "'submitted'"],
              ["accountant", "'approved'"],
            ];
        for (const [role, status] of roles) {
          const ids = directory()
            .filter((p) => p.active && p.role === role)
            .map((p) => p.id);
          if (!ids.length) blocked.push(`p.status IN (${status})`);
        }
        const applicants = directory()
          .filter((p) => p.active && canApply(p))
          .map((p) => p.id);
        blocked.push(
          `(p.status IN (${payment ? "'supplement','invoice_pending'" : "'supplement','posted'"})${applicants.length ? ` AND p.applicant_id NOT IN (${applicants.map(() => "?").join(",")})` : ""})`,
        );
        values.push(...applicants);
        where.push("(" + blocked.join(" OR ") + ")");
      }
      if (q.late === "1")
        where.push(
          payment
            ? "p.expected_date<CURRENT_DATE() AND p.status NOT IN ('draft','archived')"
            : "p.status NOT IN ('draft','archived') AND p.updated_at<DATE_SUB(NOW(),INTERVAL 7 DAY)",
        );
      if (q.q) {
        const ids = directory()
          .filter((p) => p.name.toLowerCase().includes(q.q.toLowerCase()))
          .map((p) => p.id);
        where.push(
          `(CONCAT_WS(' ',p.code,p.project_name,${payment ? "p.purpose,p.payee_name" : "p.title"}) LIKE ?${ids.length ? ` OR p.applicant_id IN (${ids.map(() => "?").join(",")})` : ""})`,
        );
        values.push("%" + q.q + "%", ...ids);
      }
      const order = {
        updated: "p.updated_at DESC",
        oldest: "p.created_at ASC",
        amount_desc: "p.total DESC",
        amount_asc: "p.total ASC",
      }[q.sort];
      res.json(
        await transaction(async (db: DB) => {
          const count = Number(
            (
              await one(
                `SELECT COUNT(*) AS n FROM ${table} p WHERE ${where.join(" AND ")}`,
                values,
                db,
              )
            ).n,
          );
          const page = Math.min(q.page, Math.max(1, Math.ceil(count / q.size)));
          const items = await rows(
            `SELECT p.*,COALESCE((SELECT MAX(h.sequence) FROM ${history} h WHERE h.${fk}=p.id),0) AS revision FROM ${table} p WHERE ${where.join(" AND ")} ORDER BY ${order},p.id LIMIT ? OFFSET ?`,
            [...values, q.size, (page - 1) * q.size],
            db,
          );
          const grouped = await rows(
            `SELECT p.status,COUNT(*) AS n FROM ${table} p WHERE ${access} GROUP BY p.status`,
            params,
            db,
          );
          return {
            items,
            total: count,
            page,
            size: q.size,
            counts: Object.fromEntries(
              grouped.map((r) => [r.status, Number(r.n)]),
            ),
          };
        }),
      );
    });
}
