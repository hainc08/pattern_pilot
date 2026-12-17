CREATE TABLE IF NOT EXISTS plans (
  code VARCHAR(32) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  monthly_quota INT NOT NULL,
  price_vnd INT NOT NULL DEFAULT 0,
  is_trial TINYINT(1) NOT NULL DEFAULT 0,
  active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO plans (code, name, monthly_quota, price_vnd, is_trial, sort_order) VALUES
  ('trial', 'Dùng thử', 50, 0, 1, 0),
  ('basic', 'Cơ bản', 500, 0, 0, 1),
  ('pro', 'Chuyên nghiệp', 2000, 0, 0, 2);

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  full_name VARCHAR(120) NOT NULL DEFAULT '',
  company VARCHAR(160) NOT NULL DEFAULT '',
  phone VARCHAR(40) NOT NULL DEFAULT '',
  role ENUM('user','admin') NOT NULL DEFAULT 'user',
  status ENUM('active','locked') NOT NULL DEFAULT 'active',
  email_verified_at DATETIME NULL,
  plan_code VARCHAR(32) NOT NULL DEFAULT 'trial',
  paid_until DATETIME NULL,
  trial_used TINYINT(1) NOT NULL DEFAULT 0,
  bonus_quota INT NOT NULL DEFAULT 0,
  bonus_month CHAR(7) NULL,
  admin_note TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_plan FOREIGN KEY (plan_code) REFERENCES plans(code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS email_tokens (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  purpose ENUM('verify','reset') NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_et_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS web_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id INT NOT NULL,
  csrf CHAR(43) NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ws_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One machine per account: active_user_id is set only while the binding is active,
-- and the UNIQUE index lets each account hold at most one active binding.
CREATE TABLE IF NOT EXISTS devices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  active_user_id INT NULL UNIQUE,
  machine_hash CHAR(64) NOT NULL,
  machine_name VARCHAR(120) NOT NULL DEFAULT '',
  bound_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  unbound_at DATETIME NULL,
  unbound_by ENUM('self','admin') NULL,
  CONSTRAINT fk_dev_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_dev_machine (machine_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One signed-in account per machine: active_machine is set only while the session is live.
CREATE TABLE IF NOT EXISTS api_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  device_id INT NOT NULL,
  machine_hash CHAR(64) NOT NULL,
  active_machine CHAR(64) NULL UNIQUE,
  access_hash CHAR(64) NOT NULL UNIQUE,
  access_expires_at DATETIME NOT NULL,
  refresh_expires_at DATETIME NOT NULL,
  revoked_at DATETIME NULL,
  revoke_reason VARCHAR(40) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME NULL,
  CONSTRAINT fk_as_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_as_dev FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash CHAR(64) PRIMARY KEY,
  session_id INT NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rt_session FOREIGN KEY (session_id) REFERENCES api_sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A machine gets one free trial, whichever account uses it first.
CREATE TABLE IF NOT EXISTS trial_machines (
  machine_hash CHAR(64) PRIMARY KEY,
  user_id INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS ai_usage (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  turn_id VARCHAR(64) NULL,
  model VARCHAR(80) NOT NULL,
  prompt_tokens INT NOT NULL DEFAULT 0,
  completion_tokens INT NOT NULL DEFAULT 0,
  ok TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_usage_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_usage_user_time (user_id, created_at),
  INDEX idx_usage_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS payments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  plan_code VARCHAR(32) NOT NULL,
  months INT NOT NULL DEFAULT 0,
  days INT NOT NULL DEFAULT 0,
  amount_vnd INT NOT NULL DEFAULT 0,
  method ENUM('manual','payos') NOT NULL DEFAULT 'manual',
  note VARCHAR(255) NOT NULL DEFAULT '',
  created_by INT NULL,
  paid_until_after DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pay_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
