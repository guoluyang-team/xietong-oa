CREATE TABLE IF NOT EXISTS project_templates (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 name VARCHAR(80) NOT NULL,
 created_by CHAR(36) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,name)
);
CREATE TABLE IF NOT EXISTS template_versions (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 template_id CHAR(36) NOT NULL,
 version_number INT NOT NULL,
 description VARCHAR(2000) NOT NULL DEFAULT '',
 notes VARCHAR(1000) NOT NULL DEFAULT '',
 color CHAR(7) NOT NULL,
 sealed BOOLEAN NOT NULL DEFAULT FALSE,
 created_by CHAR(36) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,template_id),
 UNIQUE(team_id,template_id,version_number),
 CHECK(version_number > 0),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,template_id) REFERENCES project_templates(team_id,id)
);
CREATE TABLE IF NOT EXISTS template_statuses (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 version_id CHAR(36) NOT NULL,
 name VARCHAR(40) NOT NULL,
 kind ENUM('active','completed','cancelled') NOT NULL,
 color CHAR(7) NOT NULL,
 position INT NOT NULL,
 INDEX fk_exact_0 (team_id,version_id),
 UNIQUE(team_id,version_id,id),
 UNIQUE(team_id,version_id,name),
 UNIQUE(team_id,version_id,position),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,version_id) REFERENCES template_versions(team_id,id)
);
CREATE TABLE IF NOT EXISTS template_tasks (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 version_id CHAR(36) NOT NULL,
 title VARCHAR(200) NOT NULL,
 description TEXT NOT NULL,
 priority ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium',
 position INT NOT NULL,
 INDEX fk_exact_0 (team_id,version_id),
 UNIQUE(team_id,version_id,position),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,version_id) REFERENCES template_versions(team_id,id)
);
CREATE TABLE IF NOT EXISTS projects (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 code VARCHAR(40) NOT NULL,
 name VARCHAR(160) NOT NULL,
 template_version_id CHAR(36) NOT NULL,
 status_id CHAR(36) NOT NULL,
 description TEXT NOT NULL,
 organization VARCHAR(160) NOT NULL DEFAULT '',
 owner_id CHAR(36) NOT NULL,
 start_date DATE NOT NULL,
 due_date DATE NOT NULL,
 actual_end DATE,
 archived_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 CHECK(due_date >= start_date),
 INDEX fk_exact_0 (team_id,template_version_id),
 INDEX fk_exact_1 (team_id,template_version_id,status_id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,code),
 FOREIGN KEY(team_id,template_version_id) REFERENCES template_versions(team_id,id),
 FOREIGN KEY(team_id,template_version_id,status_id) REFERENCES template_statuses(team_id,version_id,id)
);
CREATE TABLE IF NOT EXISTS project_members (
 team_id CHAR(36) NOT NULL,
 project_id CHAR(36) NOT NULL,
 user_id CHAR(36) NOT NULL,
 INDEX fk_exact_0 (team_id,project_id),
 PRIMARY KEY (team_id,project_id,user_id),
 FOREIGN KEY (team_id,project_id) REFERENCES projects(team_id,id)
);
CREATE TABLE IF NOT EXISTS tasks (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 project_id CHAR(36) NOT NULL,
 title VARCHAR(200) NOT NULL,
 description TEXT NOT NULL,
 owner_id CHAR(36) NOT NULL,
 reviewer_id CHAR(36) NOT NULL,
 status ENUM('todo','doing','review','done','cancelled') NOT NULL DEFAULT 'todo',
 priority ENUM('low','medium','high','urgent') NOT NULL DEFAULT 'medium',
 start_date DATE NOT NULL,
 due_date DATE NOT NULL,
 blocked BOOLEAN NOT NULL DEFAULT FALSE,
 blocked_reason TEXT,
 created_by CHAR(36) NOT NULL,
 completed_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,project_id),
 CONSTRAINT task_distinct_people CHECK (owner_id <> reviewer_id),
 CONSTRAINT task_date_order CHECK (due_date >= start_date),
 INDEX (team_id,project_id,status),
 INDEX (team_id,owner_id,due_date),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY (team_id,project_id) REFERENCES projects(team_id,id)
);
CREATE TABLE IF NOT EXISTS task_collaborators (
 team_id CHAR(36) NOT NULL,
 task_id CHAR(36) NOT NULL,
 user_id CHAR(36) NOT NULL,
 INDEX fk_exact_0 (team_id,task_id),
 PRIMARY KEY (team_id,task_id,user_id),
 FOREIGN KEY (team_id,task_id) REFERENCES tasks(team_id,id)
);
CREATE TABLE IF NOT EXISTS checklist_items (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 task_id CHAR(36) NOT NULL,
 title VARCHAR(200) NOT NULL,
 done BOOLEAN NOT NULL DEFAULT FALSE,
 position INT NOT NULL DEFAULT 0,
 INDEX fk_exact_0 (team_id,task_id),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY (team_id,task_id) REFERENCES tasks(team_id,id)
);
CREATE TABLE IF NOT EXISTS folders (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 project_id CHAR(36) NOT NULL,
 name VARCHAR(120) NOT NULL,
 restricted BOOLEAN NOT NULL DEFAULT FALSE,
 position INT NOT NULL DEFAULT 0,
 INDEX fk_exact_0 (team_id,project_id),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY (team_id,project_id) REFERENCES projects(team_id,id)
);
CREATE TABLE IF NOT EXISTS folder_members (
 team_id CHAR(36) NOT NULL,
 folder_id CHAR(36) NOT NULL,
 user_id CHAR(36) NOT NULL,
 INDEX fk_exact_0 (team_id,folder_id),
 PRIMARY KEY (team_id,folder_id,user_id),
 FOREIGN KEY (team_id,folder_id) REFERENCES folders(team_id,id)
);
CREATE TABLE IF NOT EXISTS files (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 project_id CHAR(36) NOT NULL,
 folder_id CHAR(36) NOT NULL,
 task_id CHAR(36),
 name VARCHAR(255) NOT NULL,
 tags VARCHAR(255) NOT NULL DEFAULT '',
 official BOOLEAN NOT NULL DEFAULT FALSE,
 created_by CHAR(36) NOT NULL,
 deleted_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,project_id),
 INDEX fk_exact_1 (team_id,folder_id),
 INDEX fk_exact_2 (team_id,task_id),
 INDEX (team_id,project_id,folder_id),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY (team_id,project_id) REFERENCES projects(team_id,id),
 FOREIGN KEY (team_id,folder_id) REFERENCES folders(team_id,id),
 FOREIGN KEY (team_id,task_id) REFERENCES tasks(team_id,id)
);
CREATE TABLE IF NOT EXISTS file_versions (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 file_id CHAR(36) NOT NULL,
 version INT NOT NULL,
 object_key VARCHAR(500) NOT NULL,
 mime_type VARCHAR(160) NOT NULL,
 size BIGINT NOT NULL,
 note VARCHAR(500) NOT NULL DEFAULT '',
 uploaded_by CHAR(36) NOT NULL,
 preview_key VARCHAR(500),
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,file_id),
 UNIQUE (team_id,file_id,version),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,object_key),
 FOREIGN KEY (team_id,file_id) REFERENCES files(team_id,id)
);
CREATE TABLE IF NOT EXISTS comments (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 project_id CHAR(36) NOT NULL,
 entity_type ENUM('project','task','file') NOT NULL,
 entity_id CHAR(36) NOT NULL,
 version_id CHAR(36),
 author_id CHAR(36) NOT NULL,
 body TEXT NOT NULL,
 sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 attachment_id CHAR(36),
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,project_id),
 INDEX fk_exact_1 (team_id,version_id),
 INDEX (team_id,entity_type,entity_id),
 INDEX chat_order (team_id,project_id,entity_type,sequence),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY (team_id,project_id) REFERENCES projects(team_id,id),
 FOREIGN KEY (team_id,version_id) REFERENCES file_versions(team_id,id)
);
CREATE TABLE IF NOT EXISTS activities (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 project_id CHAR(36) NOT NULL,
 actor_id CHAR(36) NOT NULL,
 action VARCHAR(100) NOT NULL,
 detail TEXT NOT NULL,
 entity_type VARCHAR(30) NOT NULL DEFAULT 'project',
 entity_id CHAR(36),
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,project_id),
 INDEX (team_id,project_id,created_at),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY (team_id,project_id) REFERENCES projects(team_id,id)
);

CREATE TRIGGER IF NOT EXISTS template_category_no_update BEFORE UPDATE ON project_templates FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Project categories are immutable';
CREATE TRIGGER IF NOT EXISTS template_category_no_delete BEFORE DELETE ON project_templates FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Project categories are immutable';
 END IF;
END;
CREATE TRIGGER IF NOT EXISTS template_version_seal BEFORE UPDATE ON template_versions FOR EACH ROW
BEGIN
 IF NEW.team_id <> OLD.team_id OR OLD.sealed = 1 OR NEW.sealed <> 1 OR NEW.id <> OLD.id OR NEW.template_id <> OLD.template_id OR NEW.version_number <> OLD.version_number OR NEW.description <> OLD.description OR NEW.notes <> OLD.notes OR NEW.color <> OLD.color OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template versions are immutable';
 END IF;
END;
CREATE TRIGGER IF NOT EXISTS template_version_no_delete BEFORE DELETE ON template_versions FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template versions are immutable';
 END IF;
END;
CREATE TRIGGER IF NOT EXISTS template_status_insert BEFORE INSERT ON template_statuses FOR EACH ROW
 SET NEW.version_id = (SELECT id FROM template_versions WHERE team_id=NEW.team_id AND id=NEW.version_id AND sealed=0);
CREATE TRIGGER IF NOT EXISTS template_task_insert BEFORE INSERT ON template_tasks FOR EACH ROW
 SET NEW.version_id = (SELECT id FROM template_versions WHERE team_id=NEW.team_id AND id=NEW.version_id AND sealed=0);
CREATE TRIGGER IF NOT EXISTS template_status_no_update BEFORE UPDATE ON template_statuses FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template statuses are immutable';
CREATE TRIGGER IF NOT EXISTS template_status_no_delete BEFORE DELETE ON template_statuses FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template statuses are immutable';
 END IF;
END;
CREATE TRIGGER IF NOT EXISTS template_task_no_update BEFORE UPDATE ON template_tasks FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template tasks are immutable';
CREATE TRIGGER IF NOT EXISTS template_task_no_delete BEFORE DELETE ON template_tasks FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Template tasks are immutable';
 END IF;
END;
CREATE TRIGGER IF NOT EXISTS project_template_no_change BEFORE UPDATE ON projects FOR EACH ROW
BEGIN
 IF NEW.template_version_id <> OLD.template_version_id THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Project template version cannot change';
 END IF;
END;
CREATE TABLE IF NOT EXISTS initialization (
 team_id CHAR(36) NOT NULL, id VARCHAR(64) NOT NULL, PRIMARY KEY(team_id,id)
);
