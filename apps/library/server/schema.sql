CREATE TABLE IF NOT EXISTS folders (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 name VARCHAR(120) NOT NULL,
 restricted BOOLEAN NOT NULL DEFAULT FALSE,
 created_by CHAR(36) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,name)
);
CREATE TABLE IF NOT EXISTS folder_members (
 team_id CHAR(36) NOT NULL,
 folder_id CHAR(36) NOT NULL,
 user_id CHAR(36) NOT NULL,
 can_write BOOLEAN NOT NULL DEFAULT FALSE,
 INDEX fk_exact_0 (team_id,folder_id),
 PRIMARY KEY(team_id,folder_id,user_id),
 FOREIGN KEY(team_id,folder_id) REFERENCES folders(team_id,id)
);
CREATE TABLE IF NOT EXISTS files (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 folder_id CHAR(36) NOT NULL,
 name VARCHAR(255) NOT NULL,
 tags VARCHAR(255) NOT NULL DEFAULT '',
 official BOOLEAN NOT NULL DEFAULT FALSE,
 created_by CHAR(36) NOT NULL,
 deleted_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id,folder_id),
 INDEX(team_id,folder_id,deleted_at),
 PRIMARY KEY(team_id,id),
 FOREIGN KEY(team_id,folder_id) REFERENCES folders(team_id,id)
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
 UNIQUE(team_id,file_id,version),
 PRIMARY KEY(team_id,id),
 UNIQUE(team_id,object_key),
 FOREIGN KEY(team_id,file_id) REFERENCES files(team_id,id)
);
CREATE TABLE IF NOT EXISTS audit_log (
 team_id CHAR(36) NOT NULL,
 id CHAR(36) NOT NULL,
 actor_id CHAR(36) NOT NULL,
 entity_id CHAR(36) NOT NULL,
 action VARCHAR(80) NOT NULL,
 detail TEXT NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(team_id,id)
);
