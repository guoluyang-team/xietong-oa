CREATE TABLE IF NOT EXISTS users (
 id CHAR(36) PRIMARY KEY, name VARCHAR(80) NOT NULL, email VARCHAR(190) NOT NULL UNIQUE,
 password_hash VARCHAR(255) NOT NULL, color VARCHAR(20) NOT NULL DEFAULT '#176453',
 account_type ENUM('user','operator') NOT NULL DEFAULT 'user',
 revision INT UNSIGNED NOT NULL DEFAULT 1,
 active BOOLEAN NOT NULL DEFAULT TRUE, email_verified_at DATETIME,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sessions (
 id CHAR(64) PRIMARY KEY, user_id CHAR(36) NOT NULL, expires_at DATETIME NOT NULL,
 INDEX fk_exact_0 (user_id),
 FOREIGN KEY(user_id) REFERENCES users(id), INDEX(expires_at)
);
CREATE TABLE IF NOT EXISTS email_verifications (
 token_hash CHAR(64) PRIMARY KEY, user_id CHAR(36) NOT NULL, expires_at DATETIME NOT NULL,
 consumed_at DATETIME, FOREIGN KEY(user_id) REFERENCES users(id), INDEX(user_id),
 INDEX fk_exact_0 (user_id)
);
CREATE TABLE IF NOT EXISTS teams (
 id CHAR(36) PRIMARY KEY, code CHAR(10) NOT NULL, UNIQUE KEY uq_team_code (code),
 name VARCHAR(100) NOT NULL, created_by CHAR(36) NOT NULL,
 create_key CHAR(36), create_hash CHAR(64), UNIQUE KEY uq_team_creation (created_by,create_key),
 owner_user_id CHAR(36) NOT NULL, revision INT UNSIGNED NOT NULL DEFAULT 1,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (created_by),
 INDEX fk_exact_1 (owner_user_id),
 FOREIGN KEY(created_by) REFERENCES users(id), FOREIGN KEY(owner_user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS team_memberships (
 id CHAR(36) PRIMARY KEY, team_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL,
 role ENUM('admin','member') NOT NULL DEFAULT 'member',
 status ENUM('active','left','removed') NOT NULL DEFAULT 'active', title VARCHAR(100) NOT NULL DEFAULT '',
 joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, left_at DATETIME,
 INDEX fk_exact_0 (team_id),
 INDEX fk_exact_1 (user_id),
 UNIQUE(team_id,user_id), FOREIGN KEY(team_id) REFERENCES teams(id), FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS team_module_grants (
 team_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL, module_id VARCHAR(64) NOT NULL, installation_id CHAR(36) NOT NULL, role VARCHAR(30) NOT NULL,
 INDEX fk_exact_0 (team_id,user_id),
 PRIMARY KEY(team_id,user_id,module_id), FOREIGN KEY(team_id,user_id) REFERENCES team_memberships(team_id,user_id)
);
CREATE TABLE IF NOT EXISTS team_home_preferences (
 team_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL, application_groups JSON NOT NULL, catalog JSON NOT NULL, revision INT UNSIGNED NOT NULL DEFAULT 1,
 PRIMARY KEY(team_id,user_id),
 FOREIGN KEY(team_id,user_id) REFERENCES team_memberships(team_id,user_id)
);
CREATE TABLE IF NOT EXISTS team_invitations (
 id CHAR(36) PRIMARY KEY, team_id CHAR(36) NOT NULL, email VARCHAR(190) NOT NULL,
 token_hash CHAR(64) NOT NULL UNIQUE, grants JSON NOT NULL, grant_versions JSON NOT NULL, invited_by CHAR(36) NOT NULL,
 status ENUM('pending','accepted','declined','cancelled','expired') NOT NULL DEFAULT 'pending',
 accepted_by CHAR(36), expires_at DATETIME NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 delivery_status ENUM('not_sent','sent','failed') NOT NULL DEFAULT 'not_sent',
 delivery_attempt_at DATETIME,
 INDEX fk_exact_0 (team_id),
 INDEX fk_exact_1 (invited_by),
 FOREIGN KEY(team_id) REFERENCES teams(id), FOREIGN KEY(invited_by) REFERENCES users(id),
 INDEX(team_id,email,status)
);
CREATE TABLE IF NOT EXISTS team_owner_transfers (
 id CHAR(36) PRIMARY KEY, team_id CHAR(36) NOT NULL, from_user_id CHAR(36) NOT NULL, to_user_id CHAR(36) NOT NULL,
 status ENUM('pending','accepted','cancelled','expired') NOT NULL DEFAULT 'pending',
 expires_at DATETIME NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (team_id),
 INDEX fk_exact_1 (from_user_id),
 INDEX fk_exact_2 (to_user_id),
 FOREIGN KEY(team_id) REFERENCES teams(id), FOREIGN KEY(from_user_id) REFERENCES users(id),
 FOREIGN KEY(to_user_id) REFERENCES users(id), INDEX(team_id,status)
);
CREATE TABLE IF NOT EXISTS platform_grants (
 user_id CHAR(36) NOT NULL, capability VARCHAR(128) NOT NULL,
 INDEX fk_exact_0 (user_id),
 PRIMARY KEY(user_id,capability), FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS audit_log (
 id CHAR(36) PRIMARY KEY, actor_id CHAR(36) NOT NULL, team_id CHAR(36), action VARCHAR(100) NOT NULL,
 entity_id CHAR(36), detail JSON NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX(team_id,created_at)
);
CREATE TABLE IF NOT EXISTS password_resets (
 token_hash CHAR(64) PRIMARY KEY, user_id CHAR(36) NOT NULL, expires_at DATETIME NOT NULL,
 consumed_at DATETIME, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0 (user_id), FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS login_events (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 user_id CHAR(36), email VARCHAR(190) NOT NULL,
 result ENUM('success','failed','limited') NOT NULL,
 address VARCHAR(64) NOT NULL, agent VARCHAR(300) NOT NULL,
 created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX(user_id,created_at), INDEX(created_at)
);
CREATE TABLE IF NOT EXISTS operations_audit (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, module_id VARCHAR(30) NOT NULL,
 actor_id CHAR(36) NOT NULL, target VARCHAR(190) NOT NULL DEFAULT '',
 action VARCHAR(80) NOT NULL, reason VARCHAR(500) NOT NULL DEFAULT '',
 result ENUM('success','failed') NOT NULL, detail JSON NOT NULL,
 created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 INDEX(module_id,created_at), INDEX(actor_id,created_at)
);
CREATE TABLE IF NOT EXISTS monitor_samples (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, check_id VARCHAR(80) NOT NULL,
 status ENUM('healthy','unhealthy','unknown') NOT NULL, detail VARCHAR(200) NOT NULL,
 metrics JSON NOT NULL, checked_at DATETIME(3) NOT NULL,
 INDEX(check_id,checked_at), INDEX(checked_at)
);
CREATE TABLE IF NOT EXISTS monitor_alerts (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, check_id VARCHAR(80) NOT NULL,
 detail VARCHAR(200) NOT NULL, opened_at DATETIME(3) NOT NULL, resolved_at DATETIME(3),
 INDEX(check_id,resolved_at), INDEX(opened_at)
);

CREATE TABLE IF NOT EXISTS app_publishers (
 id CHAR(36) PRIMARY KEY, team_id CHAR(36) NOT NULL UNIQUE,
 namespace VARCHAR(30) NOT NULL UNIQUE, name VARCHAR(100) NOT NULL,
 official BOOLEAN NOT NULL DEFAULT FALSE, suspended BOOLEAN NOT NULL DEFAULT FALSE,
 created_by CHAR(36) NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0(team_id), FOREIGN KEY(team_id) REFERENCES teams(id)
);
CREATE TABLE IF NOT EXISTS publisher_keys (
 id CHAR(36) PRIMARY KEY, publisher_id CHAR(36) NOT NULL,
 name VARCHAR(80) NOT NULL, public_key TEXT NOT NULL, fingerprint CHAR(64) NOT NULL,
 revoked_at DATETIME, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(publisher_id,fingerprint), INDEX fk_exact_0(publisher_id), FOREIGN KEY(publisher_id) REFERENCES app_publishers(id)
);
CREATE TABLE IF NOT EXISTS marketplace_apps (
 id VARCHAR(64) PRIMARY KEY, publisher_id CHAR(36) NOT NULL,
 name VARCHAR(40) NOT NULL, description VARCHAR(240) NOT NULL, category VARCHAR(30) NOT NULL,
 listed BOOLEAN NOT NULL DEFAULT TRUE, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 INDEX fk_exact_0(publisher_id), FOREIGN KEY(publisher_id) REFERENCES app_publishers(id)
);
CREATE TABLE IF NOT EXISTS app_releases (
 id CHAR(36) PRIMARY KEY, app_id VARCHAR(64) NOT NULL, version VARCHAR(40) NOT NULL,
 manifest JSON NOT NULL, digest CHAR(64) NOT NULL, key_id CHAR(36) NOT NULL, bytes BIGINT UNSIGNED NOT NULL,
 validation ENUM('pending','running','passed','failed') NOT NULL DEFAULT 'pending', validation_report JSON,
 review ENUM('private','pending','approved','rejected','withdrawn') NOT NULL DEFAULT 'private',
 review_note VARCHAR(2000) NOT NULL DEFAULT '', extensions_approved BOOLEAN NOT NULL DEFAULT FALSE,
 quarantined BOOLEAN NOT NULL DEFAULT FALSE, created_by CHAR(36) NOT NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, reviewed_by CHAR(36), reviewed_at DATETIME,
 UNIQUE(app_id,version), INDEX fk_exact_0(app_id), INDEX fk_exact_1(key_id),
 FOREIGN KEY(app_id) REFERENCES marketplace_apps(id), FOREIGN KEY(key_id) REFERENCES publisher_keys(id)
);
CREATE TABLE IF NOT EXISTS app_installations (
 id CHAR(36) PRIMARY KEY, team_id CHAR(36) NOT NULL, app_id VARCHAR(64) NOT NULL,
 release_id CHAR(36) NOT NULL, state ENUM('installing','ready','updating','clearing','cleared','uninstalling','failed','quarantined','removed') NOT NULL,
 generation INT UNSIGNED NOT NULL DEFAULT 1, revision INT UNSIGNED NOT NULL DEFAULT 1,
 active_slot TINYINT GENERATED ALWAYS AS (IF(state='removed',NULL,1)) STORED,
 runtime JSON, previous_runtime JSON, initial_role VARCHAR(30) NOT NULL, created_by CHAR(36) NOT NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(team_id,app_id,active_slot), INDEX fk_exact_0(team_id), INDEX fk_exact_1(release_id),
 FOREIGN KEY(team_id) REFERENCES teams(id), FOREIGN KEY(release_id) REFERENCES app_releases(id)
);
CREATE TABLE IF NOT EXISTS app_operations (
 id CHAR(36) PRIMARY KEY, installation_id CHAR(36) NOT NULL, team_id CHAR(36) NOT NULL,
 action ENUM('install','update','inspect','clear','uninstall','initialize') NOT NULL,
 status ENUM('queued','running','succeeded','failed') NOT NULL DEFAULT 'queued',
 phase VARCHAR(40) NOT NULL DEFAULT 'queued', request_key CHAR(36) NOT NULL, request_hash CHAR(64) NOT NULL,
 requested_by CHAR(36) NOT NULL, target_release_id CHAR(36), generation INT UNSIGNED NOT NULL,
 payload JSON NOT NULL, result JSON, error VARCHAR(2000), lease_owner CHAR(36), lease_until DATETIME,
 attempts INT UNSIGNED NOT NULL DEFAULT 0, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at DATETIME,
 active_slot TINYINT GENERATED ALWAYS AS (IF(status IN ('queued','running'),1,NULL)) STORED,
 UNIQUE(team_id,request_key), UNIQUE(installation_id,active_slot), INDEX(status,lease_until,created_at),
 INDEX fk_exact_0(installation_id), FOREIGN KEY(installation_id) REFERENCES app_installations(id)
);
CREATE TABLE IF NOT EXISTS app_access_tokens (
 token_hash CHAR(64) PRIMARY KEY, installation_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL,
 generation INT UNSIGNED NOT NULL, session_id CHAR(64) NOT NULL, extension_id VARCHAR(30),
 expires_at DATETIME NOT NULL, INDEX(installation_id), INDEX(expires_at)
);
CREATE TABLE IF NOT EXISTS marketplace_audit (
 id CHAR(36) PRIMARY KEY, actor_id CHAR(36), team_id CHAR(36), app_id VARCHAR(64), release_id CHAR(36),
 installation_id CHAR(36), action VARCHAR(100) NOT NULL, detail JSON NOT NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX(team_id,created_at), INDEX(app_id,created_at)
);
CREATE TABLE IF NOT EXISTS app_worker_heartbeat (
 id VARCHAR(40) PRIMARY KEY, updated_at DATETIME NOT NULL, driver VARCHAR(40) NOT NULL, healthy BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS app_runtime_health (
 installation_id CHAR(36) PRIMARY KEY, generation INT UNSIGNED NOT NULL,
 healthy BOOLEAN NOT NULL, detail VARCHAR(300) NOT NULL, metrics JSON NOT NULL, checked_at DATETIME NOT NULL
);
