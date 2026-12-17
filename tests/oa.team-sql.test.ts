import assert from "node:assert/strict";
import test from "node:test";
import {
  assertTeamObjectKey,
  inTeam,
  teamContext,
  teamObjectKey,
} from "../packages/server/team-context.ts";
import { scopeTeamSql } from "../packages/server/team-sql.ts";
const a = "10000000-0000-4000-8000-000000000001";
const b = "10000000-0000-4000-8000-000000000002";
test("team context is required and remains isolated across asynchronous requests", async () => {
  assert.throws(() => teamContext());
  await Promise.all(
    [a, b].map((teamId) =>
      inTeam({ teamId, actorId: "actor" }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal(teamContext().teamId, teamId);
        assert.equal(
          teamObjectKey("finance", "file.pdf"),
          `finance/teams/${teamId}/file.pdf`,
        );
        assertTeamObjectKey(`finance/teams/${teamId}/file.pdf`);
        assert.throws(() =>
          assertTeamObjectKey(`finance/teams/${teamId === a ? b : a}/file.pdf`),
        );
      }),
    ),
  );
});
test("SQL scopes OR predicates, subqueries, joins, aggregate and row locks without changing placeholders", () => {
  const sql = scopeTeamSql(
    "SELECT p.*, (SELECT COUNT(*) FROM children c WHERE c.parent_id=p.id) AS n FROM parents p LEFT JOIN children z ON z.parent_id=p.id WHERE p.id=? OR p.owner=? FOR UPDATE",
    a,
  );
  assert.equal((sql.match(/team_id/g) || []).length, 3);
  assert.match(sql, /LEFT JOIN.*ON.*`z`.`team_id`/);
  assert.match(
    sql,
    /WHERE \(`p`.`id` = \? OR `p`.`owner` = \?\) AND `p`.`team_id`/,
  );
  assert.ok(sql.endsWith("FOR UPDATE"));
  assert.equal((sql.match(/\?/g) || []).length, 2);
});
test("SQL scopes inserts, updates, joined deletes and upserts", () => {
  const insert = scopeTeamSql(
    "INSERT IGNORE INTO readers(feedback_id,user_id,last_sequence) VALUES(?,?,?),(?,?,?) ON DUPLICATE KEY UPDATE last_sequence=GREATEST(last_sequence,?)",
    a,
  );
  assert.match(insert, /team_id/);
  assert.equal(insert.split(a).length - 1, 2);
  assert.equal(insert.split("?").length - 1, 7);
  assert.match(
    scopeTeamSql("UPDATE files SET name=? WHERE id=?", a),
    /AND `files`.`team_id`/,
  );
  const del = scopeTeamSql(
    "DELETE fm FROM folder_members fm JOIN folders f ON f.id=fm.folder_id WHERE f.project_id=?",
    a,
  );
  assert.equal(del.split(a).length - 1, 2);
});
test("unsupported or team-mutating SQL fails closed", () => {
  for (const sql of [
    "TRUNCATE TABLE files",
    "SELECT * FROM other.files",
    "SELECT * FROM files; SELECT * FROM files",
    "UPDATE files SET team_id=? WHERE id=?",
    "INSERT INTO files(id,team_id) VALUES(?,?)",
    "INSERT INTO files SELECT * FROM files",
    "SELECT * FROM a RIGHT JOIN b ON b.id=a.id",
    "SELECT * FROM files UNION SELECT * FROM files",
  ])
    assert.throws(() => scopeTeamSql(sql, a), sql);
  assert.throws(() => scopeTeamSql("SELECT * FROM files", "*"));
});
