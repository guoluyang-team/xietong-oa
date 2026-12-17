CREATE TABLE IF NOT EXISTS tasks (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 code VARCHAR(40) NOT NULL,
 title VARCHAR(160) NOT NULL,
 project_name VARCHAR(160) NOT NULL DEFAULT '',
 description TEXT NOT NULL,
 creator_id CHAR(36) NOT NULL,
 owner_id CHAR(36) NOT NULL,
 reviewer_id CHAR(36) NOT NULL,
 status ENUM('todo','doing','review','done','cancelled') NOT NULL DEFAULT 'todo',
 priority ENUM('normal','high','urgent') NOT NULL DEFAULT 'normal',
 start_date DATE NOT NULL,
 due_date DATE NOT NULL,
 revision INT UNSIGNED NOT NULL DEFAULT 1,
 submitted_at DATETIME,
 completed_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK(owner_id <> reviewer_id),
 CHECK(start_date <= due_date),
 INDEX(team_id,owner_id,status,due_date),
 INDEX(team_id,reviewer_id,status),
 INDEX(team_id,creator_id,status),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,code)
);
CREATE TABLE IF NOT EXISTS checklist_items (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 task_id CHAR(36) NOT NULL,
 title VARCHAR(300) NOT NULL,
 done BOOLEAN NOT NULL DEFAULT FALSE,
 position INT NOT NULL,
 INDEX fk_exact_0 (team_id,task_id),
 INDEX(team_id,task_id,position),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,task_id) REFERENCES tasks(team_id,id)
);
CREATE TABLE IF NOT EXISTS attachments (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 task_id CHAR(36) NOT NULL,
 name VARCHAR(240) NOT NULL,
 purpose ENUM('requirement','result') NOT NULL,
 object_key VARCHAR(500) NOT NULL,
 preview_key VARCHAR(520),
 mime_type VARCHAR(160) NOT NULL,
 size BIGINT NOT NULL,
 uploaded_by CHAR(36) NOT NULL,
 deleted_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,task_id),
 INDEX(team_id,task_id,deleted_at),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,object_key),
 FOREIGN KEY(team_id,task_id) REFERENCES tasks(team_id,id)
);
CREATE TABLE IF NOT EXISTS comments (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 task_id CHAR(36) NOT NULL,
 author_id CHAR(36) NOT NULL,
 body TEXT NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,task_id),
 INDEX(team_id,task_id,sequence),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,task_id) REFERENCES tasks(team_id,id)
);
CREATE TABLE IF NOT EXISTS history (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 task_id CHAR(36) NOT NULL,
 actor_id CHAR(36) NOT NULL,
 action VARCHAR(80) NOT NULL,
 note VARCHAR(2000) NOT NULL DEFAULT '',
 snapshot JSON,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,task_id),
 INDEX(team_id,task_id,sequence),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,task_id) REFERENCES tasks(team_id,id)
);
CREATE TRIGGER IF NOT EXISTS task_history_no_update BEFORE UPDATE ON history FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Task history is immutable';
CREATE TRIGGER IF NOT EXISTS task_history_no_delete BEFORE DELETE ON history FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Task history is immutable';
 END IF;
END;
