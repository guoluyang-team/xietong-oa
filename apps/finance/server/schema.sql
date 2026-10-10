CREATE TABLE IF NOT EXISTS categories (
 id CHAR(36) PRIMARY KEY, name VARCHAR(60) NOT NULL UNIQUE, active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS expenses (
 id CHAR(36) PRIMARY KEY, code VARCHAR(40) NOT NULL UNIQUE, title VARCHAR(160) NOT NULL, description TEXT NOT NULL,
 applicant_id CHAR(36) NOT NULL, reviewer_id CHAR(36), reviewed_by CHAR(36),
 project_id CHAR(36), project_name VARCHAR(160) NOT NULL DEFAULT '', project_code VARCHAR(40) NOT NULL DEFAULT '',
 status ENUM('draft','submitted','supplement','approved','posted','archived') NOT NULL DEFAULT 'draft',
 supplement_round INT NOT NULL DEFAULT 0, supplement_note VARCHAR(4000) NOT NULL DEFAULT '',
 return_reason VARCHAR(1000) NOT NULL DEFAULT '', legacy_status VARCHAR(20) NOT NULL DEFAULT '',
 payment_date DATE, payment_reference VARCHAR(240) NOT NULL DEFAULT '', paid_at DATETIME, paid_by CHAR(36), confirmed_at DATETIME,
 total DECIMAL(14,2) NOT NULL, submitted_at DATETIME, reviewed_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK(applicant_id <> reviewer_id), CHECK(total > 0), INDEX(applicant_id,status), INDEX(reviewer_id,status)
);
CREATE TABLE IF NOT EXISTS expense_items (
 id CHAR(36) PRIMARY KEY, expense_id CHAR(36) NOT NULL, category_id CHAR(36) NOT NULL, category_name VARCHAR(60) NOT NULL,
 expense_date DATE NOT NULL, description VARCHAR(300) NOT NULL, amount DECIMAL(14,2) NOT NULL, position INT NOT NULL,
 UNIQUE KEY item_expense (id,expense_id), FOREIGN KEY(expense_id) REFERENCES expenses(id), FOREIGN KEY(category_id) REFERENCES categories(id), CHECK(amount > 0)
);
CREATE TABLE IF NOT EXISTS receipts (
 id CHAR(36) PRIMARY KEY, expense_id CHAR(36) NOT NULL, expense_item_id CHAR(36), name VARCHAR(240) NOT NULL, object_key VARCHAR(500) NOT NULL UNIQUE,
 mime_type VARCHAR(160) NOT NULL, size BIGINT NOT NULL, uploaded_by CHAR(36) NOT NULL,
 kind ENUM('original','supplement') NOT NULL DEFAULT 'original', supplement_round INT NOT NULL DEFAULT 0,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(expense_id) REFERENCES expenses(id),
 CONSTRAINT receipt_item_expense FOREIGN KEY(expense_item_id,expense_id) REFERENCES expense_items(id,expense_id)
);
CREATE TABLE IF NOT EXISTS expense_history (
 id CHAR(36) PRIMARY KEY, sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE, expense_id CHAR(36) NOT NULL, actor_id CHAR(36) NOT NULL,
 action VARCHAR(80) NOT NULL, note VARCHAR(1000) NOT NULL DEFAULT '', snapshot JSON,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(expense_id) REFERENCES expenses(id)
);
CREATE TABLE IF NOT EXISTS ledger (
 id CHAR(36) PRIMARY KEY, expense_id CHAR(36) NOT NULL, kind ENUM('posting','reversal') NOT NULL,
 amount DECIMAL(14,2) NOT NULL, posting_date DATE NOT NULL, actor_id CHAR(36) NOT NULL, reason VARCHAR(1000) NOT NULL DEFAULT '',
 reversal_of CHAR(36) UNIQUE, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(expense_id,kind), FOREIGN KEY(expense_id) REFERENCES expenses(id), FOREIGN KEY(reversal_of) REFERENCES ledger(id),
 CHECK((kind='posting' AND amount>0 AND reversal_of IS NULL) OR (kind='reversal' AND amount<0 AND reversal_of IS NOT NULL))
);
CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ledger entries are immutable';
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ledger entries are immutable';
CREATE TRIGGER IF NOT EXISTS history_no_update BEFORE UPDATE ON expense_history FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Expense history is immutable';
CREATE TRIGGER IF NOT EXISTS history_no_delete BEFORE DELETE ON expense_history FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Expense history is immutable';
