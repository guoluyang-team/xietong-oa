CREATE TABLE IF NOT EXISTS tasks (
 id CHAR(36) PRIMARY KEY, code VARCHAR(40) NOT NULL UNIQUE,
 title VARCHAR(160) NOT NULL, description TEXT NOT NULL,
 creator_id CHAR(36) NOT NULL, owner_id CHAR(36) NOT NULL, reviewer_id CHAR(36) NOT NULL,
 status ENUM('todo','doing','review','done','cancelled') NOT NULL DEFAULT 'todo',
 priority ENUM('normal','high','urgent') NOT NULL DEFAULT 'normal',
 start_date DATE NOT NULL, due_date DATE NOT NULL, revision INT UNSIGNED NOT NULL DEFAULT 1,
 submitted_at DATETIME, completed_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK(owner_id <> reviewer_id), CHECK(start_date <= due_date),
 INDEX(owner_id,status,due_date), INDEX(reviewer_id,status), INDEX(creator_id,status)
);
CREATE TABLE IF NOT EXISTS checklist_items (
 id CHAR(36) PRIMARY KEY, task_id CHAR(36) NOT NULL, title VARCHAR(300) NOT NULL,
 done BOOLEAN NOT NULL DEFAULT FALSE, position INT NOT NULL,
 FOREIGN KEY(task_id) REFERENCES tasks(id), INDEX(task_id,position)
);
CREATE TABLE IF NOT EXISTS attachments (
 id CHAR(36) PRIMARY KEY, task_id CHAR(36) NOT NULL, name VARCHAR(240) NOT NULL,
 purpose ENUM('requirement','result') NOT NULL, object_key VARCHAR(500) NOT NULL UNIQUE, preview_key VARCHAR(520),
 mime_type VARCHAR(160) NOT NULL, size BIGINT NOT NULL, uploaded_by CHAR(36) NOT NULL,
 deleted_at DATETIME, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(task_id) REFERENCES tasks(id), INDEX(task_id,deleted_at)
);
CREATE TABLE IF NOT EXISTS comments (
 id CHAR(36) PRIMARY KEY, sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 task_id CHAR(36) NOT NULL, author_id CHAR(36) NOT NULL, body TEXT NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(task_id) REFERENCES tasks(id), INDEX(task_id,sequence)
);
CREATE TABLE IF NOT EXISTS history (
 id CHAR(36) PRIMARY KEY, sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 task_id CHAR(36) NOT NULL, actor_id CHAR(36) NOT NULL, action VARCHAR(80) NOT NULL,
 note VARCHAR(2000) NOT NULL DEFAULT '', snapshot JSON,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(task_id) REFERENCES tasks(id), INDEX(task_id,sequence)
);
CREATE TRIGGER IF NOT EXISTS task_history_no_update BEFORE UPDATE ON history FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Task history is immutable';
CREATE TRIGGER IF NOT EXISTS task_history_no_delete BEFORE DELETE ON history FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Task history is immutable';
