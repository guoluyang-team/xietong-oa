CREATE TABLE IF NOT EXISTS categories (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 name VARCHAR(60) NOT NULL,
 active BOOLEAN NOT NULL DEFAULT TRUE,
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,name)
);
CREATE TABLE IF NOT EXISTS expenses (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 code VARCHAR(40) NOT NULL,
 title VARCHAR(160) NOT NULL,
 project_name VARCHAR(160) NOT NULL DEFAULT '',
 description TEXT NOT NULL,
 applicant_id CHAR(36) NOT NULL,
 reviewed_by CHAR(36),
 status ENUM('draft','submitted','supplement','approved','posted','archived') NOT NULL DEFAULT 'draft',
 supplement_round INT NOT NULL DEFAULT 0,
 supplement_note VARCHAR(4000) NOT NULL DEFAULT '',
 return_reason VARCHAR(1000) NOT NULL DEFAULT '',
 payment_date DATE,
 payment_reference VARCHAR(240) NOT NULL DEFAULT '',
 paid_at DATETIME,
 paid_by CHAR(36),
 confirmed_at DATETIME,
 total DECIMAL(14,2) NOT NULL,
 submitted_at DATETIME,
 reviewed_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK(total > 0),
 INDEX(team_id,applicant_id,status),
 INDEX(team_id,status,updated_at,id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,code)
);
CREATE TABLE IF NOT EXISTS expense_items (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 expense_id CHAR(36) NOT NULL,
 category_id CHAR(36) NOT NULL,
 category_name VARCHAR(60) NOT NULL,
 expense_date DATE NOT NULL,
 description VARCHAR(300) NOT NULL,
 amount DECIMAL(14,2) NOT NULL,
 position INT NOT NULL,
 INDEX fk_exact_0 (team_id,expense_id),
 INDEX fk_exact_1 (team_id,category_id),
 UNIQUE KEY item_expense (team_id,id,expense_id),
 CHECK(amount > 0),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,expense_id) REFERENCES expenses(team_id,id),
 FOREIGN KEY(team_id,category_id) REFERENCES categories(team_id,id)
);
CREATE TABLE IF NOT EXISTS receipts (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 expense_id CHAR(36) NOT NULL,
 expense_item_id CHAR(36) NOT NULL,
 name VARCHAR(240) NOT NULL,
 object_key VARCHAR(500) NOT NULL,
 mime_type VARCHAR(160) NOT NULL,
 size BIGINT NOT NULL,
 uploaded_by CHAR(36) NOT NULL,
 kind ENUM('original','supplement') NOT NULL DEFAULT 'original',
 supplement_round INT NOT NULL DEFAULT 0,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,expense_id),
 INDEX fk_exact_1 (team_id,expense_item_id,expense_id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,object_key),
 FOREIGN KEY(team_id,expense_id) REFERENCES expenses(team_id,id),
 CONSTRAINT receipt_item_expense FOREIGN KEY(team_id,expense_item_id,expense_id) REFERENCES expense_items(team_id,id,expense_id)
);
CREATE TABLE IF NOT EXISTS expense_history (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 expense_id CHAR(36) NOT NULL,
 actor_id CHAR(36) NOT NULL,
 action VARCHAR(80) NOT NULL,
 note VARCHAR(1000) NOT NULL DEFAULT '',
 snapshot JSON,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,expense_id),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,expense_id) REFERENCES expenses(team_id,id)
);
CREATE TABLE IF NOT EXISTS ledger (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 expense_id CHAR(36) NOT NULL,
 amount DECIMAL(14,2) NOT NULL,
 posting_date DATE NOT NULL,
 actor_id CHAR(36) NOT NULL,
 reason VARCHAR(1000) NOT NULL DEFAULT '',
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(amount>0),
 INDEX fk_exact_0 (team_id,expense_id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,expense_id),
 FOREIGN KEY(team_id,expense_id) REFERENCES expenses(team_id,id)
);
CREATE TRIGGER IF NOT EXISTS ledger_no_update BEFORE UPDATE ON ledger FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ledger entries are immutable';
CREATE TRIGGER IF NOT EXISTS ledger_no_delete BEFORE DELETE ON ledger FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ledger entries are immutable';
 END IF;
END;
CREATE TRIGGER IF NOT EXISTS history_no_update BEFORE UPDATE ON expense_history FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Expense history is immutable';
CREATE TRIGGER IF NOT EXISTS history_no_delete BEFORE DELETE ON expense_history FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Expense history is immutable';
 END IF;
END;
CREATE TABLE IF NOT EXISTS payment_requests (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 code VARCHAR(40) NOT NULL,
 purpose VARCHAR(1000) NOT NULL,
 project_name VARCHAR(160) NOT NULL DEFAULT '',
 applicant_id CHAR(36) NOT NULL,
 expected_date DATE,
 invoice_number VARCHAR(120) NOT NULL DEFAULT '',
 category_id CHAR(36) NOT NULL,
 category_name VARCHAR(60) NOT NULL,
 payee_name VARCHAR(160) NOT NULL DEFAULT '',
 bank_name VARCHAR(200) NOT NULL DEFAULT '',
 bank_account VARCHAR(60) NOT NULL DEFAULT '',
 invoice_mode ENUM('with_invoice','after_payment') NOT NULL DEFAULT 'with_invoice',
 status ENUM('draft','supplement','approved','invoice_pending','writeoff','archived') NOT NULL DEFAULT 'draft',
 total DECIMAL(14,2) NOT NULL,
 supplement_round INT NOT NULL DEFAULT 0,
 supplement_note VARCHAR(4000) NOT NULL DEFAULT '',
 return_reason VARCHAR(1000) NOT NULL DEFAULT '',
 submitted_at DATETIME,
 deleted_at DATETIME,
 payment_date DATE,
 payment_reference VARCHAR(240) NOT NULL DEFAULT '',
 paid_at DATETIME,
 paid_by CHAR(36),
 writeoff_at DATETIME,
 writeoff_by CHAR(36),
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK(total>0),
 INDEX fk_exact_0 (team_id,category_id),
 INDEX(team_id,applicant_id,status),
 INDEX(team_id,status,updated_at,id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,code),
 FOREIGN KEY(team_id,category_id) REFERENCES categories(team_id,id)
);
CREATE TABLE IF NOT EXISTS payment_attachments (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 payment_id CHAR(36) NOT NULL,
 document_type ENUM('contract','invoice','support','bank') NOT NULL,
 name VARCHAR(240) NOT NULL,
 object_key VARCHAR(500) NOT NULL,
 mime_type VARCHAR(160) NOT NULL,
 size BIGINT NOT NULL,
 uploaded_by CHAR(36) NOT NULL,
 kind ENUM('original','supplement','writeoff','bank') NOT NULL DEFAULT 'original',
 supplement_round INT NOT NULL DEFAULT 0,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK((kind='bank' AND document_type='bank') OR (kind<>'bank' AND document_type<>'bank')),
 INDEX fk_exact_0 (team_id,payment_id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,object_key),
 FOREIGN KEY(team_id,payment_id) REFERENCES payment_requests(team_id,id)
);
CREATE TABLE IF NOT EXISTS payment_history (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 payment_id CHAR(36) NOT NULL,
 actor_id CHAR(36) NOT NULL,
 action VARCHAR(80) NOT NULL,
 note VARCHAR(4000) NOT NULL DEFAULT '',
 snapshot JSON,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,payment_id),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,payment_id) REFERENCES payment_requests(team_id,id)
);
CREATE TABLE IF NOT EXISTS payment_ledger (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 payment_id CHAR(36) NOT NULL,
 amount DECIMAL(14,2) NOT NULL,
 posting_date DATE NOT NULL,
 actor_id CHAR(36) NOT NULL,
 reason VARCHAR(1000) NOT NULL DEFAULT '',
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK(amount>0),
 INDEX fk_exact_0 (team_id,payment_id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,payment_id),
 FOREIGN KEY(team_id,payment_id) REFERENCES payment_requests(team_id,id)
);
CREATE TRIGGER IF NOT EXISTS payment_ledger_no_update BEFORE UPDATE ON payment_ledger FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment ledger entries are immutable';
CREATE TRIGGER IF NOT EXISTS payment_ledger_no_delete BEFORE DELETE ON payment_ledger FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment ledger entries are immutable';
 END IF;
END;
CREATE TRIGGER IF NOT EXISTS payment_history_no_update BEFORE UPDATE ON payment_history FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment history is immutable';
CREATE TRIGGER IF NOT EXISTS payment_history_no_delete BEFORE DELETE ON payment_history FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment history is immutable';
 END IF;
END;
