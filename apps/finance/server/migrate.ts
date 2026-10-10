// Upgrade existing finance databases without rewriting ledger or history entries.
export async function upgradeFinance(db: {
  one: (sql: string, values?: any[]) => Promise<any>;
  run: (sql: string, values?: any[]) => Promise<any>;
}) {
  const columns: Record<string, Record<string, string>> = {
    expenses: {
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
