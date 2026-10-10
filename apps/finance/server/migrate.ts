// Upgrade existing finance databases without rewriting ledger or history entries.
export async function upgradeFinance(db: {
  one: (sql: string, values?: any[]) => Promise<any>;
  run: (sql: string, values?: any[]) => Promise<any>;
}) {
  const columns: Record<string, Record<string, string>> = {
    expenses: {
      reviewed_by: "CHAR(36) NULL",
      supplement_round: "INT NOT NULL DEFAULT 0",
      supplement_note: "VARCHAR(4000) NOT NULL DEFAULT ''",
      return_reason: "VARCHAR(1000) NOT NULL DEFAULT ''",
      legacy_status: "VARCHAR(20) NOT NULL DEFAULT ''",
      payment_date: "DATE NULL",
      payment_reference: "VARCHAR(240) NOT NULL DEFAULT ''",
      paid_at: "DATETIME NULL",
      paid_by: "CHAR(36) NULL",
      confirmed_at: "DATETIME NULL",
    },
    receipts: {
      expense_item_id: "CHAR(36) NULL",
      kind: "ENUM('original','supplement') NOT NULL DEFAULT 'original'",
      supplement_round: "INT NOT NULL DEFAULT 0",
    },
  };
  for (const [table, fields] of Object.entries(columns))
    for (const [name, type] of Object.entries(fields))
      if (
        !(await db.one(
          "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?",
          [table, name],
        ))
      )
        await db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  const oldReviewer = await db.one(
    "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='expenses' AND COLUMN_NAME='reviewer_id'",
  );
  if (oldReviewer?.IS_NULLABLE === "NO")
    await db.run("ALTER TABLE expenses MODIFY reviewer_id CHAR(36) NULL");
  if (oldReviewer)
    await db.run(
      "UPDATE expenses SET reviewed_by=reviewer_id WHERE reviewed_by IS NULL AND reviewed_at IS NOT NULL",
    );
  if (
    !(await db.one(
      "SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='expense_items' AND INDEX_NAME='item_expense'",
    ))
  )
    await db.run(
      "ALTER TABLE expense_items ADD UNIQUE KEY item_expense(id,expense_id)",
    );
  await db.run(
    "UPDATE receipts r JOIN (SELECT expense_id,MIN(id) AS item_id FROM expense_items GROUP BY expense_id HAVING COUNT(*)=1) i ON i.expense_id=r.expense_id SET r.expense_item_id=i.item_id WHERE r.expense_item_id IS NULL",
  );
  if (
    !(await db.one(
      "SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='receipts' AND CONSTRAINT_NAME='receipt_item_expense'",
    ))
  )
    await db.run(
      "ALTER TABLE receipts ADD CONSTRAINT receipt_item_expense FOREIGN KEY(expense_item_id,expense_id) REFERENCES expense_items(id,expense_id)",
    );
  const status = await db.one(
    "SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='expenses' AND COLUMN_NAME='status'",
  );
  if (status.COLUMN_TYPE.includes("'rejected'")) {
    await db.run(
      "ALTER TABLE expenses MODIFY status ENUM('draft','submitted','rejected','approved','posted','reversed','cancelled','supplement','archived') NOT NULL DEFAULT 'draft'",
    );
    await db.run(
      "UPDATE expenses SET legacy_status=status WHERE legacy_status='' AND status IN ('rejected','posted','reversed','cancelled')",
    );
    await db.run(
      "UPDATE expenses SET status='draft',reviewed_at=NULL WHERE status IN ('rejected','cancelled')",
    );
    await db.run(
      "UPDATE expenses SET status='archived' WHERE status='reversed'",
    );
    await db.run(
      "ALTER TABLE expenses MODIFY status ENUM('draft','submitted','supplement','approved','posted','archived') NOT NULL DEFAULT 'draft'",
    );
  }
}
