CREATE TABLE IF NOT EXISTS requests (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 code VARCHAR(40) NOT NULL,
 type ENUM('purchase','sale','other') NOT NULL,
 title VARCHAR(160) NOT NULL,
 project_name VARCHAR(160) NOT NULL DEFAULT '',
 applicant_id CHAR(36) NOT NULL,
 partner VARCHAR(160) NOT NULL DEFAULT '',
 amount DECIMAL(14,2),
 bank_name VARCHAR(200) NOT NULL DEFAULT '',
 bank_account VARCHAR(60) NOT NULL DEFAULT '',
 purpose VARCHAR(1000) NOT NULL DEFAULT '',
 seal_type ENUM('company','contract','finance') NOT NULL DEFAULT 'contract',
 copies INT NOT NULL DEFAULT 1,
 signature_required BOOLEAN NOT NULL DEFAULT TRUE,
 status ENUM('draft','submitted','stamping','confirming','archived') NOT NULL DEFAULT 'draft',
 revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
 return_reason VARCHAR(1000) NOT NULL DEFAULT '',
 stamp_note VARCHAR(1000) NOT NULL DEFAULT '',
 scan_round INT NOT NULL DEFAULT 0,
 submitted_at DATETIME,
 reviewed_at DATETIME,
 reviewed_by CHAR(36),
 stamped_at DATETIME,
 stamped_by CHAR(36),
 confirmed_at DATETIME,
 archived_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK(amount IS NULL OR amount>0),
 CHECK(copies BETWEEN 1 AND 100),
 INDEX(team_id,applicant_id,status),
 INDEX(team_id,type,status),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,code)
);
CREATE TABLE IF NOT EXISTS attachments (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 request_id CHAR(36) NOT NULL,
 kind ENUM('original','scan') NOT NULL,
 round INT NOT NULL DEFAULT 0,
 name VARCHAR(240) NOT NULL,
 object_key VARCHAR(500) NOT NULL,
 mime_type VARCHAR(160) NOT NULL,
 size BIGINT NOT NULL,
 uploaded_by CHAR(36) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,request_id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,object_key),
 FOREIGN KEY(team_id,request_id) REFERENCES requests(team_id,id)
);
CREATE TABLE IF NOT EXISTS history (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 request_id CHAR(36) NOT NULL,
 sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 actor_id CHAR(36) NOT NULL,
 action VARCHAR(80) NOT NULL,
 note VARCHAR(1000) NOT NULL DEFAULT '',
 snapshot JSON,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,request_id),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,request_id) REFERENCES requests(team_id,id)
);
CREATE TRIGGER IF NOT EXISTS seal_history_no_update BEFORE UPDATE ON history FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Seal history is immutable';
CREATE TRIGGER IF NOT EXISTS seal_history_no_delete BEFORE DELETE ON history FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Seal history is immutable';
 END IF;
END;
