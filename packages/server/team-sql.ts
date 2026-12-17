import sqlParser from "node-sql-parser";
import { validTeamId } from "./team-context.ts";

const parser = new sqlParser.Parser();
const statementTypes = new Set(["select", "insert", "update", "delete"]);
const cache = new Map<string, any>();
const deny = (reason: string): never => {
  throw new Error(`Tenant SQL rejected: ${reason}`);
};
function and(left: any, right: any) {
  return left
    ? {
        type: "binary_expr",
        operator: "AND",
        left: { ...left, parentheses: true },
        right,
      }
    : right;
}

/** Parse and scope every table occurrence, including nested queries. Unsupported SQL fails closed. */
export function scopeTeamSql(sql: string, teamId: string): string {
  if (!validTeamId(teamId)) deny("invalid team id");
  let source = cache.get(sql);
  if (!source) {
    source = parser.astify(sql, { database: "MySQL" });
    if (Array.isArray(source)) deny("multiple statements");
    if (cache.size >= 1000) cache.clear();
    cache.set(sql, source);
  }
  const ast = structuredClone(source);
  const predicate = (table: string) => ({
    type: "binary_expr",
    operator: "=",
    left: { type: "column_ref", table, column: "team_id" },
    right: { type: "single_quote_string", value: teamId },
  });
  function tableName(table: any): string {
    if (table.db || !table.table || typeof table.table !== "string")
      deny("qualified or computed table");
    if (!/^[a-z][a-z_]*$/.test(table.table)) deny("invalid table");
    return table.as || table.table;
  }
  function walk(node: any) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (statementTypes.has(node.type)) {
      statement(node);
      return;
    }
    Object.values(node).forEach(walk);
  }
  function statement(node: any) {
    if (
      !statementTypes.has(node.type) ||
      node.with ||
      node._next ||
      node.set_op ||
      node.into?.position
    )
      deny("unsupported statement");
    if (node.type === "insert") {
      if (node.table?.length !== 1) deny("insert target");
      tableName(node.table[0]);
      if (
        !Array.isArray(node.columns) ||
        node.columns.some((c: string) => c.toLowerCase() === "team_id")
      )
        deny("explicit columns required; team id is server-owned");
      if (node.values?.type !== "values") deny("insert-select");
      if (
        node.on_duplicate_update?.set?.some(
          (s: any) => s.column?.toLowerCase() === "team_id",
        )
      )
        deny("team mutation");
      node.columns.push("team_id");
      for (const tuple of node.values.values) {
        if (tuple.type !== "expr_list") deny("insert tuple");
        tuple.value.push({ type: "single_quote_string", value: teamId });
      }
    } else {
      if (node.set?.some((s: any) => s.column?.toLowerCase() === "team_id"))
        deny("team mutation");
      const tables = node.type === "update" ? node.table : node.from;
      for (const table of tables || []) {
        if (table.expr) {
          if (
            !table.expr.ast ||
            (table.join &&
              table.join !== "INNER JOIN" &&
              table.join !== "LEFT JOIN")
          )
            deny("derived table");
          continue; // Nested SELECT is scoped by walk below.
        }
        const name = tableName(table);
        if (
          table.join &&
          table.join !== "INNER JOIN" &&
          table.join !== "LEFT JOIN" &&
          table.join !== "CROSS JOIN"
        )
          deny("unsupported join");
        if (table.using) deny("USING join");
        if (table.join === "LEFT JOIN") {
          if (!table.on) deny("outer join without ON");
          table.on = and(table.on, predicate(name));
        } else node.where = and(node.where, predicate(name));
      }
    }
    // A nested statement can occur in columns, predicates, assignments or a derived table.
    for (const [key, child] of Object.entries(node)) {
      if (key !== "type") walk(child);
    }
  }
  statement(ast);
  return parser.sqlify(ast, { database: "MySQL" });
}
