CREATE TABLE IF NOT EXISTS feedback (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 code VARCHAR(40) NOT NULL,
 team_name VARCHAR(100) NOT NULL DEFAULT '',
 team_code CHAR(10) NOT NULL,
 creator_name VARCHAR(80) NOT NULL DEFAULT '',
 creator_id CHAR(36) NOT NULL,
 type ENUM('suggestion','issue') NOT NULL,
 scope VARCHAR(40) NOT NULL,
 title VARCHAR(160) NOT NULL,
 description TEXT NOT NULL,
 occurred_at DATETIME,
 status ENUM('pending','processing','waiting','closed') NOT NULL DEFAULT 'pending',
 handler_id CHAR(36),
 handler_name VARCHAR(80),
 handler_role ENUM('admin','support'),
 handled_at TIMESTAMP(3) NULL,
 result ENUM('resolved','explained','deferred','duplicate','withdrawn'),
 revision INT UNSIGNED NOT NULL DEFAULT 1,
 create_key CHAR(36) NOT NULL,
 create_hash CHAR(64) NOT NULL,
 created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 UNIQUE(team_id,creator_id,create_key),
 INDEX(team_id,creator_id,status,updated_at),
 INDEX(team_id,status,updated_at),
 INDEX(team_id,handler_id,status,updated_at),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,code)
);
CREATE TABLE IF NOT EXISTS messages (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 sequence BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
 feedback_id CHAR(36) NOT NULL,
 author_id CHAR(36) NOT NULL,
 author_name VARCHAR(80) NOT NULL DEFAULT '',
 author_role ENUM('member','admin','support') NOT NULL,
 perspective ENUM('submitter','operator') NOT NULL,
 action VARCHAR(30) NOT NULL,
 body TEXT NOT NULL,
 result VARCHAR(30),
 resulting_status VARCHAR(30) NOT NULL,
 revision INT UNSIGNED NOT NULL,
 request_key CHAR(36) NOT NULL,
 request_hash CHAR(64) NOT NULL,
 created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX fk_exact_0 (team_id,feedback_id),
 UNIQUE(team_id,feedback_id,author_id,request_key),
 UNIQUE(team_id,id,feedback_id),
 INDEX(team_id,feedback_id,sequence),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,feedback_id) REFERENCES feedback(team_id,id)
);
CREATE TABLE IF NOT EXISTS attachments (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 uploaded_by CHAR(36) NOT NULL,
 feedback_id CHAR(36),
 message_id CHAR(36),
 name VARCHAR(240) NOT NULL,
 object_key VARCHAR(500) NOT NULL,
 preview_key VARCHAR(520),
 mime_type VARCHAR(160) NOT NULL,
 size BIGINT UNSIGNED NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 expires_at DATETIME,
 CHECK((feedback_id IS NULL AND message_id IS NULL AND expires_at IS NOT NULL) OR
       (feedback_id IS NOT NULL AND message_id IS NOT NULL AND expires_at IS NULL)),
 INDEX fk_exact_0 (team_id,feedback_id),
 INDEX fk_exact_1 (team_id,message_id,feedback_id),
 INDEX(team_id,expires_at),
 INDEX(team_id,feedback_id,message_id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,object_key),
 FOREIGN KEY(team_id,feedback_id) REFERENCES feedback(team_id,id),
 FOREIGN KEY(team_id,message_id,feedback_id) REFERENCES messages(team_id,id,feedback_id)
);
CREATE TABLE IF NOT EXISTS history (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 feedback_id CHAR(36) NOT NULL,
 message_id CHAR(36) NOT NULL,
 actor_name VARCHAR(80) NOT NULL DEFAULT '',
 actor_id CHAR(36) NOT NULL,
 from_status VARCHAR(30),
 to_status VARCHAR(30) NOT NULL,
 created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX fk_exact_0 (team_id,feedback_id),
 INDEX fk_exact_1 (team_id,message_id,feedback_id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,message_id),
 FOREIGN KEY(team_id,feedback_id) REFERENCES feedback(team_id,id),
 FOREIGN KEY(team_id,message_id,feedback_id) REFERENCES messages(team_id,id,feedback_id)
);
CREATE TABLE IF NOT EXISTS readers (
 team_id CHAR(36) NOT NULL,
 feedback_id CHAR(36) NOT NULL,
 user_id CHAR(36) NOT NULL,
 last_sequence BIGINT UNSIGNED NOT NULL DEFAULT 0,
 INDEX fk_exact_0 (team_id,feedback_id),
 PRIMARY KEY(team_id,feedback_id,user_id),
 FOREIGN KEY(team_id,feedback_id) REFERENCES feedback(team_id,id)
);
CREATE TRIGGER IF NOT EXISTS feedback_message_no_update BEFORE UPDATE ON messages FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Feedback messages are immutable';
CREATE TRIGGER IF NOT EXISTS feedback_message_no_delete BEFORE DELETE ON messages FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Feedback messages are immutable';
 END IF;
END;
CREATE TRIGGER IF NOT EXISTS feedback_history_no_update BEFORE UPDATE ON history FOR EACH ROW
 SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Feedback history is immutable';
CREATE TRIGGER IF NOT EXISTS feedback_history_no_delete BEFORE DELETE ON history FOR EACH ROW
BEGIN
 IF NOT ((BINARY COALESCE(@oa_reset_team,'') = BINARY OLD.team_id AND SUBSTRING_INDEX(USER(),'@',1) = 'root') OR (BINARY COALESCE(@oa_clear_team,'') = BINARY OLD.team_id AND EXISTS(SELECT 1 FROM module_lifecycle g WHERE g.team_id=OLD.team_id AND g.enabled=0 AND g.action='clear' AND g.completed=0))) THEN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Feedback history is immutable';
 END IF;
END;

CREATE TABLE IF NOT EXISTS support_audit (
 team_id CHAR(36) NOT NULL, id CHAR(36) NOT NULL, actor_id CHAR(36) NOT NULL,
 action VARCHAR(100) NOT NULL, resource_id CHAR(36), created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(team_id,id), INDEX(team_id,created_at)
);
