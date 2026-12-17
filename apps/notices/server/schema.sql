CREATE TABLE IF NOT EXISTS notices (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 title VARCHAR(160) NOT NULL,
 body MEDIUMTEXT NOT NULL,
 author_id CHAR(36) NOT NULL,
 status ENUM('draft','published','withdrawn') NOT NULL DEFAULT 'draft',
 audience ENUM('all','selected') NOT NULL DEFAULT 'all',
 pinned BOOLEAN NOT NULL DEFAULT FALSE,
 revision INT NOT NULL DEFAULT 0,
 published_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 INDEX(team_id,status,published_at),
 PRIMARY KEY(team_id,id)
);
CREATE TABLE IF NOT EXISTS recipients (
 team_id CHAR(36) NOT NULL,
 notice_id CHAR(36) NOT NULL,
 user_id CHAR(36) NOT NULL,
 INDEX fk_exact_0 (team_id,notice_id),
 PRIMARY KEY(team_id,notice_id,user_id),
 FOREIGN KEY(team_id,notice_id) REFERENCES notices(team_id,id)
);
CREATE TABLE IF NOT EXISTS readings (
 team_id CHAR(36) NOT NULL,
 notice_id CHAR(36) NOT NULL,
 revision INT NOT NULL,
 user_id CHAR(36) NOT NULL,
 read_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,notice_id),
 PRIMARY KEY(team_id,notice_id,revision,user_id),
 FOREIGN KEY(team_id,notice_id) REFERENCES notices(team_id,id)
);
CREATE TABLE IF NOT EXISTS attachments (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 notice_id CHAR(36) NOT NULL,
 name VARCHAR(240) NOT NULL,
 object_key VARCHAR(500) NOT NULL,
 mime_type VARCHAR(160) NOT NULL,
 size BIGINT NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,notice_id),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,object_key),
 FOREIGN KEY(team_id,notice_id) REFERENCES notices(team_id,id)
);
CREATE TABLE IF NOT EXISTS publications (
 team_id CHAR(36) NOT NULL,
 notice_id CHAR(36) NOT NULL,
 revision INT NOT NULL,
 snapshot JSON NOT NULL,
 actor_id CHAR(36) NOT NULL,
 published_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,notice_id),
 PRIMARY KEY(team_id,notice_id,revision),
 FOREIGN KEY(team_id,notice_id) REFERENCES notices(team_id,id)
);
CREATE TABLE IF NOT EXISTS audit_log (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 notice_id CHAR(36) NOT NULL,
 actor_id CHAR(36) NOT NULL,
 action VARCHAR(80) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,notice_id),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,notice_id) REFERENCES notices(team_id,id)
);
