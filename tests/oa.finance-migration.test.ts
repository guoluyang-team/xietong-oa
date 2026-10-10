import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import mysql from "mysql2/promise";
import { upgradeFinance } from "../apps/finance/server/migrate.ts";
test("旧财务六状态迁移可重复执行，保留凭证、台账与历史且不伪造到账确认", async () => {
  const socket =
    "/tmp/projectflow-" +
    createHash("sha256").update(process.cwd()).digest("hex").slice(0, 10) +
    ".sock";
  const root = await mysql.createConnection(
    process.env.TEST_MYSQL_ROOT_PASSWORD
      ? {
          host: process.env.MYSQL_HOST,
          port: Number(process.env.MYSQL_PORT),
          user: "root",
          password: process.env.TEST_MYSQL_ROOT_PASSWORD,
        }
      : {
          socketPath: socket,
          user: "root",
          password: await readFile(".runtime/mysql-root-secret", "utf8"),
        },
  );
  const name = "fm_" + randomBytes(6).toString("hex");
  try {
    await root.query("CREATE DATABASE " + mysql.escapeId(name));
    await root.query("USE " + mysql.escapeId(name));
    await root.query(
      "CREATE TABLE expenses(id VARCHAR(30) PRIMARY KEY,status ENUM('draft','submitted','rejected','approved','posted','reversed','cancelled') NOT NULL DEFAULT 'draft',reviewed_at DATETIME)",
    );
    await root.query(
      "CREATE TABLE expense_items(id CHAR(36) PRIMARY KEY,expense_id VARCHAR(30))",
    );
    await root.query(
      "CREATE TABLE receipts(id INT PRIMARY KEY,expense_id VARCHAR(30),object_key VARCHAR(100))",
    );
    await root.query(
      "CREATE TABLE ledger(id INT PRIMARY KEY,expense_id VARCHAR(30),amount DECIMAL(14,2))",
    );
    await root.query(
      "CREATE TABLE expense_history(id INT PRIMARY KEY,note VARCHAR(100))",
    );
    for (const status of [
      "draft",
      "submitted",
      "rejected",
      "approved",
      "posted",
      "reversed",
      "cancelled",
    ])
      await root.query("INSERT INTO expenses VALUES(?,?,NOW())", [
        status,
        status,
      ]);
    const singleItem = "11111111-1111-4111-8111-111111111111";
    const draftItem = "22222222-2222-4222-8222-222222222222";
    await root.query(
      "INSERT INTO expense_items VALUES(?, 'posted'),(?, 'draft'),('33333333-3333-4333-8333-333333333333','draft')",
      [singleItem, draftItem],
    );
    await root.query(
      "INSERT INTO receipts VALUES(1,'posted','finance/original-file'),(2,'draft','finance/unknown-line')",
    );
    await root.query(
      "INSERT INTO ledger VALUES(1,'posted',128.50),(2,'reversed',100),(3,'reversed',-100)",
    );
    await root.query("INSERT INTO expense_history VALUES(1,'原始历史')");
    const db = {
      one: async (sql: string, values: any[] = []) =>
        ((await root.query(sql, values))[0] as any[])[0],
      run: async (sql: string, values: any[] = []) => root.query(sql, values),
    };
    const before = JSON.stringify(
      (await root.query("SELECT * FROM ledger"))[0],
    );
    for (let i = 0; i < 3; i++) await upgradeFinance(db);
    const rows = (await root.query("SELECT * FROM expenses"))[0] as any[];
    const get = (id: string) => rows.find((r) => r.id === id);
    assert.equal(get("rejected").status, "draft");
    assert.equal(get("cancelled").status, "draft");
    assert.equal(get("reversed").status, "archived");
    assert.equal(get("reversed").legacy_status, "reversed");
    assert.equal(get("posted").status, "posted");
    assert.equal(get("posted").payment_date, null);
    for (const r of rows) assert.equal(r.confirmed_at, null);
    assert.equal(
      JSON.stringify((await root.query("SELECT * FROM ledger"))[0]),
      before,
    );
    assert.equal(
      (await db.one("SELECT * FROM receipts WHERE id=1")).object_key,
      "finance/original-file",
    );
    assert.equal(
      (await db.one("SELECT * FROM expense_history")).note,
      "原始历史",
    );
    assert.equal(
      (await db.one("SELECT expense_item_id FROM receipts WHERE id=1"))
        .expense_item_id,
      singleItem,
    );
    assert.equal(
      (await db.one("SELECT expense_item_id FROM receipts WHERE id=2"))
        .expense_item_id,
      null,
    );
    await assert.rejects(
      root.query("UPDATE receipts SET expense_item_id=? WHERE id=1", [
        draftItem,
      ]),
    );
    await assert.rejects(
      root.query("UPDATE expenses SET status='rejected' WHERE id='draft'"),
    );
  } finally {
    await root.query("DROP DATABASE IF EXISTS " + mysql.escapeId(name));
    await root.end();
  }
});
