CREATE TABLE IF NOT EXISTS project_templates (
 id CHAR(36) PRIMARY KEY, name VARCHAR(80) NOT NULL UNIQUE,
 created_by CHAR(36) NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS template_versions (
 id CHAR(36) PRIMARY KEY, template_id CHAR(36) NOT NULL, version_number INT NOT NULL,
 description VARCHAR(2000) NOT NULL DEFAULT '', notes VARCHAR(1000) NOT NULL DEFAULT '',
 color CHAR(7) NOT NULL, sealed BOOLEAN NOT NULL DEFAULT FALSE,
 created_by CHAR(36) NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(template_id,version_number), FOREIGN KEY(template_id) REFERENCES project_templates(id), CHECK(version_number > 0)
);
CREATE TABLE IF NOT EXISTS template_statuses (
 id CHAR(36) PRIMARY KEY, version_id CHAR(36) NOT NULL, name VARCHAR(40) NOT NULL,
 kind ENUM('active','completed','cancelled') NOT NULL, color CHAR(7) NOT NULL, position INT NOT NULL,
 UNIQUE(version_id,id), UNIQUE(version_id,name), UNIQUE(version_id,position),
 FOREIGN KEY(version_id) REFERENCES template_versions(id)
);
CREATE TABLE IF NOT EXISTS template_tasks (
 id CHAR(36) PRIMARY KEY, version_id CHAR(36) NOT NULL, title VARCHAR(200) NOT NULL,
 description TEXT NOT NULL, priority ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium',
 position INT NOT NULL, UNIQUE(version_id,position), FOREIGN KEY(version_id) REFERENCES template_versions(id)
);
CREATE TABLE IF NOT EXISTS projects (
 id CHAR(36) PRIMARY KEY, code VARCHAR(40) NOT NULL UNIQUE, name VARCHAR(160) NOT NULL,
 template_version_id CHAR(36) NOT NULL, status_id CHAR(36) NOT NULL,
 description TEXT NOT NULL, organization VARCHAR(160) NOT NULL DEFAULT '', owner_id CHAR(36) NOT NULL,
 start_date DATE NOT NULL, due_date DATE NOT NULL, actual_end DATE, archived_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 FOREIGN KEY(template_version_id) REFERENCES template_versions(id),
 FOREIGN KEY(template_version_id,status_id) REFERENCES template_statuses(version_id,id),
 CHECK(due_date >= start_date)
);
CREATE TABLE IF NOT EXISTS project_members (
 project_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL, PRIMARY KEY (project_id,user_id),
 FOREIGN KEY (project_id) REFERENCES projects(id)
);
CREATE TABLE IF NOT EXISTS tasks (
 id CHAR(36) PRIMARY KEY, project_id CHAR(36) NOT NULL,
 title VARCHAR(200) NOT NULL, description TEXT NOT NULL, owner_id CHAR(36) NOT NULL, reviewer_id CHAR(36) NOT NULL,
 status ENUM('todo','doing','review','done','cancelled') NOT NULL DEFAULT 'todo',
 priority ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium',
 start_date DATE NOT NULL, due_date DATE NOT NULL, blocked BOOLEAN NOT NULL DEFAULT FALSE, blocked_reason TEXT,
 created_by CHAR(36) NOT NULL, completed_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 FOREIGN KEY (project_id) REFERENCES projects(id),
 CONSTRAINT task_distinct_people CHECK (owner_id <> reviewer_id),
 CONSTRAINT task_date_order CHECK (due_date >= start_date),
 INDEX (project_id,status), INDEX (owner_id,due_date)
);
CREATE TABLE IF NOT EXISTS task_collaborators (
 task_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL, PRIMARY KEY (task_id,user_id),
 FOREIGN KEY (task_id) REFERENCES tasks(id)
);
CREATE TABLE IF NOT EXISTS checklist_items (
 id CHAR(36) PRIMARY KEY, task_id CHAR(36) NOT NULL, title VARCHAR(200) NOT NULL, done BOOLEAN NOT NULL DEFAULT FALSE,
 position INT NOT NULL DEFAULT 0, FOREIGN KEY (task_id) REFERENCES tasks(id)
);
CREATE TABLE IF NOT EXISTS folders (
 id CHAR(36) PRIMARY KEY, project_id CHAR(36) NOT NULL, name VARCHAR(120) NOT NULL,
 restricted BOOLEAN NOT NULL DEFAULT FALSE, position INT NOT NULL DEFAULT 0,
 FOREIGN KEY (project_id) REFERENCES projects(id)
);
CREATE TABLE IF NOT EXISTS folder_members (
 folder_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL, can_write BOOLEAN NOT NULL DEFAULT FALSE, PRIMARY KEY (folder_id,user_id),
 FOREIGN KEY (folder_id) REFERENCES folders(id)
);
CREATE TABLE IF NOT EXISTS files (
 id CHAR(36) PRIMARY KEY, project_id CHAR(36) NOT NULL, folder_id CHAR(36) NOT NULL,
 task_id CHAR(36), name VARCHAR(255) NOT NULL, tags VARCHAR(255) NOT NULL DEFAULT '',
 official BOOLEAN NOT NULL DEFAULT FALSE, created_by CHAR(36) NOT NULL, deleted_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 FOREIGN KEY (project_id) REFERENCES projects(id), FOREIGN KEY (folder_id) REFERENCES folders(id),
 FOREIGN KEY (task_id) REFERENCES tasks(id), INDEX (project_id,folder_id)
);
CREATE TABLE IF NOT EXISTS file_versions (
 id CHAR(36) PRIMARY KEY, file_id CHAR(36) NOT NULL, version INT NOT NULL,
 object_key VARCHAR(500) NOT NULL UNIQUE, mime_type VARCHAR(160) NOT NULL, size BIGINT NOT NULL,
 note VARCHAR(500) NOT NULL DEFAULT '', uploaded_by CHAR(36) NOT NULL, preview_key VARCHAR(500),
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE (file_id,version),
 FOREIGN KEY (file_id) REFERENCES files(id)
);
CREATE TABLE IF NOT EXISTS comments (
 id CHAR(36) PRIMARY KEY, project_id CHAR(36) NOT NULL, entity_type ENUM('project','task','file') NOT NULL,
 entity_id CHAR(36) NOT NULL, version_id CHAR(36), author_id CHAR(36) NOT NULL, body TEXT NOT NULL,
 sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE, attachment_id CHAR(36),
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY (project_id) REFERENCES projects(id), FOREIGN KEY (version_id) REFERENCES file_versions(id),
 INDEX (entity_type,entity_id), INDEX chat_order (project_id,entity_type,sequence)
);
CREATE TABLE IF NOT EXISTS activities (
 id CHAR(36) PRIMARY KEY, project_id CHAR(36) NOT NULL, actor_id CHAR(36) NOT NULL,
 action VARCHAR(100) NOT NULL, detail TEXT NOT NULL, entity_type VARCHAR(30) NOT NULL DEFAULT 'project', entity_id CHAR(36),
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY (project_id) REFERENCES projects(id), INDEX (project_id,created_at)
);

CREATE TRIGGER IF NOT EXISTS template_category_no_update BEFORE UPDATE ON project_templates FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Project categories are immutable';
CREATE TRIGGER IF NOT EXISTS template_category_no_delete BEFORE DELETE ON project_templates FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Project categories are immutable';
CREATE TRIGGER IF NOT EXISTS template_version_seal BEFORE UPDATE ON template_versions FOR EACH ROW
BEGIN
 IF OLD.sealed = 1 OR NEW.sealed <> 1 OR NEW.id <> OLD.id OR NEW.template_id <> OLD.template_id OR NEW.version_number <> OLD.version_number OR NEW.description <> OLD.description OR NEW.notes <> OLD.notes OR NEW.color <> OLD.color OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template versions are immutable';
 END IF;
END;
CREATE TRIGGER IF NOT EXISTS template_version_no_delete BEFORE DELETE ON template_versions FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template versions are immutable';
CREATE TRIGGER IF NOT EXISTS template_status_insert BEFORE INSERT ON template_statuses FOR EACH ROW
 SET NEW.version_id = (SELECT id FROM template_versions WHERE id=NEW.version_id AND sealed=0);
CREATE TRIGGER IF NOT EXISTS template_task_insert BEFORE INSERT ON template_tasks FOR EACH ROW
 SET NEW.version_id = (SELECT id FROM template_versions WHERE id=NEW.version_id AND sealed=0);
CREATE TRIGGER IF NOT EXISTS template_status_no_update BEFORE UPDATE ON template_statuses FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template statuses are immutable';
CREATE TRIGGER IF NOT EXISTS template_status_no_delete BEFORE DELETE ON template_statuses FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template statuses are immutable';
CREATE TRIGGER IF NOT EXISTS template_task_no_update BEFORE UPDATE ON template_tasks FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template tasks are immutable';
CREATE TRIGGER IF NOT EXISTS template_task_no_delete BEFORE DELETE ON template_tasks FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template tasks are immutable';
CREATE TRIGGER IF NOT EXISTS project_template_no_change BEFORE UPDATE ON projects FOR EACH ROW
BEGIN
 IF NEW.template_version_id <> OLD.template_version_id THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Project template version cannot change';
 END IF;
END;
