import { getPool } from './pool.js';
import { legacyEmailColumns, peopleFromLegacy } from './legacy-people.js';

const statements = [
  `CREATE TABLE IF NOT EXISTS users (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) NOT NULL DEFAULT '',
    encrypted_password VARCHAR(255) NOT NULL DEFAULT '',
    first_name VARCHAR(255) NOT NULL DEFAULT '',
    last_name VARCHAR(255) NOT NULL DEFAULT '',
    reset_password_token VARCHAR(255),
    reset_password_sent_at DATETIME,
    remember_created_at DATETIME,
    sign_in_count INT NOT NULL DEFAULT 0,
    current_sign_in_at DATETIME,
    last_sign_in_at DATETIME,
    current_sign_in_ip VARCHAR(255),
    last_sign_in_ip VARCHAR(255),
    created_at DATETIME,
    updated_at DATETIME,
    encrypted_otp_secret VARCHAR(255),
    encrypted_otp_secret_iv VARCHAR(255),
    encrypted_otp_secret_salt VARCHAR(255),
    consumed_timestep INT,
    otp_required_for_login BOOLEAN,
    google_token VARCHAR(255),
    UNIQUE INDEX users_email_unique (email),
    UNIQUE INDEX users_reset_password_token_unique (reset_password_token)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS user_sessions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_agent VARCHAR(512) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME NULL,
    expires_at DATETIME NOT NULL,
    revoked_at DATETIME NULL,
    CONSTRAINT user_sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX user_sessions_token_hash_unique (token_hash),
    INDEX user_sessions_user_active_idx (user_id, revoked_at, expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS api_keys (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    label VARCHAR(255) NOT NULL,
    key_value VARCHAR(255) NOT NULL,
    last_used_at DATETIME NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT api_keys_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX api_keys_key_value_unique (key_value),
    INDEX api_keys_user_idx (user_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS passkeys (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    credential_id TEXT NOT NULL,
    credential_id_hash BINARY(32) NOT NULL,
    public_key BLOB NOT NULL,
    counter BIGINT UNSIGNED NOT NULL DEFAULT 0,
    transports JSON NULL,
    name VARCHAR(255) NOT NULL DEFAULT 'Passkey',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT passkeys_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX passkeys_credential_hash_unique (credential_id_hash),
    INDEX passkeys_user_idx (user_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS webauthn_challenges (
    challenge_id CHAR(43) NOT NULL PRIMARY KEY,
    challenge VARCHAR(255) NOT NULL,
    purpose VARCHAR(32) NOT NULL,
    user_id INT NULL,
    expires_at DATETIME NOT NULL,
    INDEX webauthn_challenge_expiry_idx (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS clients (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    parent_id BIGINT UNSIGNED NULL,
    name VARCHAR(255), contact VARCHAR(255), site_url VARCHAR(255), logo VARCHAR(255),
    address1 VARCHAR(255), address2 VARCHAR(255), zipcode VARCHAR(32), city VARCHAR(255),
    state VARCHAR(255), international BOOLEAN, intinfo VARCHAR(255),
    email_accounting VARCHAR(255), email_accounting_2 VARCHAR(255), email_accounting_3 VARCHAR(255),
    preferred_paymenttype VARCHAR(255), currentrate INT, federalein VARCHAR(255),
    payment_terms VARCHAR(16) NOT NULL DEFAULT 'Net 15',
    gsheet_id VARCHAR(255), stripe_customer_id VARCHAR(255), access_token VARCHAR(255),
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT clients_parent_fk FOREIGN KEY (parent_id) REFERENCES clients(id) ON DELETE SET NULL,
    INDEX clients_parent_idx (parent_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS invoice_templates (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_id BIGINT UNSIGNED NULL,
    name VARCHAR(120) NOT NULL,
    description TEXT NOT NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT invoice_templates_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    INDEX invoice_templates_client_idx (client_id, name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS years (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    year SMALLINT UNSIGNED NOT NULL UNIQUE,
    taxrate DECIMAL(8, 4) NOT NULL DEFAULT 0,
    goal_year DECIMAL(12, 2) NOT NULL DEFAULT 0,
    goals_months JSON NOT NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS vendors (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255), category VARCHAR(255), notes TEXT,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS recurring_expense_rules (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    vendor_id BIGINT UNSIGNED NULL,
    date DATE NOT NULL,
    cost DECIMAL(12, 2) NOT NULL,
    notes TEXT,
    account VARCHAR(255) NOT NULL DEFAULT 'Business',
    interval_unit VARCHAR(16) NOT NULL,
    interval_count SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    start_date DATE NOT NULL,
    end_date DATE NULL,
    next_date DATE NULL,
    next_index INT UNSIGNED NOT NULL DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT recurring_expenses_vendor_fk FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE SET NULL,
    INDEX recurring_expenses_due_idx (active, next_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS invoices (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_id BIGINT UNSIGNED,
    date DATE,
    cost DECIMAL(12, 2),
    paid BOOLEAN NOT NULL DEFAULT FALSE,
    paiddate DATE,
    paymenttype VARCHAR(255),
    description TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'draft',
    currency VARCHAR(8) NOT NULL DEFAULT 'USD',
    stripe_session_id VARCHAR(255),
    access_token VARCHAR(255) UNIQUE,
    stripe_card_session_id VARCHAR(255),
    stripe_bank_session_id VARCHAR(255),
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT invoices_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
    INDEX invoices_date_idx (date),
    INDEX invoices_paiddate_idx (paiddate)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS recurring_invoice_rules (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    client_id BIGINT UNSIGNED NOT NULL,
    day_of_month TINYINT UNSIGNED NULL,
    last_day BOOLEAN NOT NULL DEFAULT FALSE,
    run_time CHAR(5) NOT NULL DEFAULT '09:00',
    delivery VARCHAR(16) NOT NULL DEFAULT 'draft',
    currency VARCHAR(8) NOT NULL DEFAULT 'USD',
    description TEXT,
    line_items JSON NULL,
    start_date DATE NOT NULL,
    end_date DATE NULL,
    next_date DATE NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    last_run_date DATE NULL,
    last_invoice_id BIGINT UNSIGNED NULL,
    last_error VARCHAR(500) NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT recurring_invoices_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    INDEX recurring_invoices_due_idx (active, next_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS triage_dismissals (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    item_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    dismissed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE INDEX triage_dismissals_key_unique (item_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS \`lines\` (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    description VARCHAR(255), hourly BOOLEAN,
    hours DECIMAL(10, 2), rate DECIMAL(12, 2), total DECIMAL(12, 2),
    invoice_id BIGINT UNSIGNED NOT NULL,
    discount BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT lines_invoice_fk FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
    INDEX lines_invoice_idx (invoice_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS invoice_email_sends (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    invoice_id BIGINT UNSIGNED NOT NULL,
    recipient VARCHAR(255) NOT NULL,
    sent_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT invoice_email_sends_invoice_fk FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
    INDEX invoice_email_sends_invoice_idx (invoice_id, sent_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS invoice_payments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    invoice_id BIGINT UNSIGNED NOT NULL,
    stripe_checkout_session_id VARCHAR(255) NOT NULL,
    stripe_payment_intent_id VARCHAR(255),
    method VARCHAR(32),
    amount DECIMAL(12, 2),
    currency VARCHAR(8) NOT NULL DEFAULT 'USD',
    status VARCHAR(32) NOT NULL,
    failure_message VARCHAR(500),
    submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP NULL,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE INDEX invoice_payments_session_unique (stripe_checkout_session_id),
    CONSTRAINT invoice_payments_invoice_fk FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
    INDEX invoice_payments_invoice_idx (invoice_id, submitted_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS change_history (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    entity_type VARCHAR(32) NOT NULL,
    entity_id BIGINT UNSIGNED NOT NULL,
    action VARCHAR(32) NOT NULL,
    actor_user_id INT NULL,
    actor_email VARCHAR(255) NULL,
    source VARCHAR(32) NOT NULL,
    changes JSON NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX change_history_entity_idx (entity_type, entity_id, created_at, id),
    INDEX change_history_created_idx (created_at, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS expenses (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255), vendor_id BIGINT UNSIGNED,
    date DATE, cost DECIMAL(12, 2), notes TEXT, account VARCHAR(255),
    is_planned BOOLEAN NOT NULL DEFAULT FALSE,
    recurring_rule_id BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT expenses_vendor_fk FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE SET NULL,
    CONSTRAINT expenses_recurring_rule_fk FOREIGN KEY (recurring_rule_id) REFERENCES recurring_expense_rules(id) ON DELETE SET NULL,
    INDEX expenses_date_idx (date),
    INDEX expenses_actual_date_idx (is_planned, date),
    UNIQUE INDEX expenses_recurring_date_unique (recurring_rule_id, date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS seed_runs (
    seed_name VARCHAR(100) NOT NULL PRIMARY KEY,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
];

// Creates every table and catches older databases up to the schema as it stood before numbered migrations existed.
// Every step is idempotent (IF NOT EXISTS, or a check against INFORMATION_SCHEMA), so it is safe on a fresh
// database and on a production one that predates the schema_migrations table. Do not add new changes here.
async function applyBaseline(database) {
  for (const statement of statements) {
    await database.query(statement);
  }
  const [userFirstNameColumns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'first_name'`
  );
  if (!userFirstNameColumns.length) {
    await database.query("ALTER TABLE users ADD COLUMN first_name VARCHAR(255) NOT NULL DEFAULT '' AFTER encrypted_password");
  }
  const [userLastNameColumns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'last_name'`
  );
  if (!userLastNameColumns.length) {
    await database.query("ALTER TABLE users ADD COLUMN last_name VARCHAR(255) NOT NULL DEFAULT '' AFTER first_name");
  }
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'payment_terms'`
  );
  if (!columns.length) {
    await database.query("ALTER TABLE clients ADD COLUMN payment_terms VARCHAR(16) NOT NULL DEFAULT 'Net 15'");
  }
  const [parentColumns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'parent_id'`
  );
  if (!parentColumns.length) {
    await database.query('ALTER TABLE clients ADD COLUMN parent_id BIGINT UNSIGNED NULL AFTER id');
  }
  const [parentIndexes] = await database.query(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND INDEX_NAME = 'clients_parent_idx'`
  );
  if (!parentIndexes.length) {
    await database.query('ALTER TABLE clients ADD INDEX clients_parent_idx (parent_id)');
  }
  const [parentForeignKeys] = await database.query(
    `SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND CONSTRAINT_NAME = 'clients_parent_fk'`
  );
  if (!parentForeignKeys.length) {
    await database.query(`ALTER TABLE clients ADD CONSTRAINT clients_parent_fk
      FOREIGN KEY (parent_id) REFERENCES clients(id) ON DELETE SET NULL`);
  }
  const [expenseColumns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'expenses'`
  );
  const expenseColumnNames = new Set(expenseColumns.map((column) => column.COLUMN_NAME));
  if (!expenseColumnNames.has('is_planned')) {
    await database.query('ALTER TABLE expenses ADD COLUMN is_planned BOOLEAN NOT NULL DEFAULT FALSE AFTER account');
  }
  if (!expenseColumnNames.has('recurring_rule_id')) {
    await database.query('ALTER TABLE expenses ADD COLUMN recurring_rule_id BIGINT UNSIGNED NULL AFTER is_planned');
  }
  const [expenseIndexes] = await database.query(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'expenses'`
  );
  const expenseIndexNames = new Set(expenseIndexes.map((index) => index.INDEX_NAME));
  if (!expenseIndexNames.has('expenses_recurring_date_unique')) {
    await database.query('ALTER TABLE expenses ADD UNIQUE INDEX expenses_recurring_date_unique (recurring_rule_id, date)');
  }
  if (!expenseIndexNames.has('expenses_actual_date_idx')) {
    await database.query('ALTER TABLE expenses ADD INDEX expenses_actual_date_idx (is_planned, date)');
  }
  const [expenseForeignKeys] = await database.query(
    `SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'expenses' AND CONSTRAINT_NAME = 'expenses_recurring_rule_fk'`
  );
  if (!expenseForeignKeys.length) {
    await database.query(`ALTER TABLE expenses ADD CONSTRAINT expenses_recurring_rule_fk
      FOREIGN KEY (recurring_rule_id) REFERENCES recurring_expense_rules(id) ON DELETE SET NULL`);
  }
  const [recurringRuleColumns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'recurring_expense_rules'`
  );
  if (!recurringRuleColumns.some((column) => column.COLUMN_NAME === 'next_index')) {
    await database.query('ALTER TABLE recurring_expense_rules ADD COLUMN next_index INT UNSIGNED NOT NULL DEFAULT 0 AFTER next_date');
  }
  const [invoiceColumns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoices'`
  );
  if (!invoiceColumns.some((column) => column.COLUMN_NAME === 'scheduled_date')) {
    await database.query(`ALTER TABLE invoices
      ADD COLUMN scheduled_date DATE NULL AFTER status,
      ADD COLUMN scheduled_time CHAR(5) NULL AFTER scheduled_date,
      ADD INDEX invoices_scheduled_idx (scheduled_date)`);
  }
}

// Ordered, append-only list of schema changes. To change the schema, add an entry with the next number; never edit
// or reorder an entry that has shipped. Each `up` runs exactly once per database, under a lock, and is recorded in
// schema_migrations only after it succeeds. MySQL commits DDL implicitly, so write each `up` to be safe to retry
// if the process dies halfway (for example `ADD COLUMN IF NOT EXISTS` style checks against INFORMATION_SCHEMA).
async function createTimeEntries(database) {
  // updated_at is when the entry last changed, as stamped by whoever changed it (UTC); the latest one wins a sync
  // conflict. changed_at is when this server stored the change (UTC); it is the cursor sync clients pull from.
  // Deleted entries stay as tombstones (deleted_at) so a delete reaches every device.
  await database.query(`CREATE TABLE IF NOT EXISTS time_entries (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    uuid CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    client_id BIGINT UNSIGNED NOT NULL,
    date DATE NOT NULL,
    hours DECIMAL(5, 2) NOT NULL,
    description TEXT,
    billable BOOLEAN NOT NULL DEFAULT TRUE,
    deleted_at DATETIME(3) NULL,
    updated_at DATETIME(3) NOT NULL,
    changed_at DATETIME(3) NOT NULL,
    created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT time_entries_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    UNIQUE INDEX time_entries_uuid_unique (uuid),
    INDEX time_entries_date_idx (date, id),
    INDEX time_entries_client_idx (client_id, date),
    INDEX time_entries_changed_idx (changed_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

// Time is stored as whole minutes (hours as decimals cannot hold 20 minutes exactly) and converted to hours only for
// display. invoice_id marks time that has been billed; deleting the invoice makes it unbilled again.
async function timeEntriesInMinutes(database) {
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'time_entries'`
  );
  const names = new Set(columns.map((column) => column.COLUMN_NAME));
  if (!names.has('minutes')) {
    await database.query('ALTER TABLE time_entries ADD COLUMN minutes SMALLINT UNSIGNED NULL AFTER date');
  }
  if (names.has('hours')) {
    await database.query('UPDATE time_entries SET minutes = ROUND(hours * 60) WHERE minutes IS NULL');
    await database.query('ALTER TABLE time_entries MODIFY COLUMN minutes SMALLINT UNSIGNED NOT NULL, DROP COLUMN hours');
  }
  if (!names.has('invoice_id')) {
    await database.query(`ALTER TABLE time_entries
      ADD COLUMN invoice_id BIGINT UNSIGNED NULL AFTER billable,
      ADD INDEX time_entries_unbilled_idx (client_id, invoice_id),
      ADD CONSTRAINT time_entries_invoice_fk FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE SET NULL`);
  }
}

// When in the day the time was logged or worked (HH:MM, business time zone). Optional: entries made before this existed
// have none.
async function timeEntryTimeOfDay(database) {
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'time_entries' AND COLUMN_NAME = 'time'`
  );
  if (!columns.length) await database.query('ALTER TABLE time_entries ADD COLUMN `time` CHAR(5) NULL AFTER date');
}

// Per-client default for marking logged time as billed when an invoice is created. On unless a client opts out.
async function clientTimeBillingDefault(database) {
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'bill_time_on_invoice'`
  );
  if (!columns.length) await database.query('ALTER TABLE clients ADD COLUMN bill_time_on_invoice BOOLEAN NOT NULL DEFAULT TRUE');
}

// Time-related client defaults. archive_time_on_invoice replaces bill_time_on_invoice (same meaning, new name: creating an
// invoice now archives all of a client's open time). time_billable is whether new time is billable; retainer clients opt out.
async function clientTimeDefaults(database) {
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients'`
  );
  const names = new Set(columns.map((column) => column.COLUMN_NAME));
  if (names.has('bill_time_on_invoice') && !names.has('archive_time_on_invoice')) {
    await database.query('ALTER TABLE clients RENAME COLUMN bill_time_on_invoice TO archive_time_on_invoice');
  } else if (!names.has('archive_time_on_invoice')) {
    await database.query('ALTER TABLE clients ADD COLUMN archive_time_on_invoice BOOLEAN NOT NULL DEFAULT TRUE');
  }
  if (!names.has('time_billable')) {
    await database.query('ALTER TABLE clients ADD COLUMN time_billable BOOLEAN NOT NULL DEFAULT TRUE');
  }
}

// Whether each invoice a recurring rule creates archives the client's open time. Rules that already exist keep leaving
// time open, as they always have; new rules choose (the web form starts it from the client's setting).
async function recurringInvoiceArchiveTime(database) {
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'recurring_invoice_rules' AND COLUMN_NAME = 'archive_time'`
  );
  if (!columns.length) await database.query('ALTER TABLE recurring_invoice_rules ADD COLUMN archive_time BOOLEAN NOT NULL DEFAULT FALSE AFTER delivery');
}

// OAuth for remote MCP clients. Clients register themselves (public clients, PKCE only); a grant is one user's approval
// of one client with a set of scopes, and its tokens are stored only as SHA-256 digests. Revoking a grant revokes every
// token it issued.
async function createOAuthTables(database) {
  await database.query(`CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    client_name VARCHAR(255) NOT NULL,
    redirect_uris JSON NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await database.query(`CREATE TABLE IF NOT EXISTS oauth_grants (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    client_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    scope VARCHAR(255) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME NULL,
    revoked_at DATETIME NULL,
    CONSTRAINT oauth_grants_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT oauth_grants_client_fk FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
    INDEX oauth_grants_user_idx (user_id, revoked_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await database.query(`CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
    code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    client_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT NOT NULL,
    redirect_uri VARCHAR(2048) NOT NULL,
    code_challenge VARCHAR(128) NOT NULL,
    scope VARCHAR(255) NOT NULL,
    resource VARCHAR(2048) NULL,
    expires_at DATETIME NOT NULL,
    CONSTRAINT oauth_codes_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT oauth_codes_client_fk FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  await database.query(`CREATE TABLE IF NOT EXISTS oauth_tokens (
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    grant_id BIGINT UNSIGNED NOT NULL,
    kind VARCHAR(8) NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    CONSTRAINT oauth_tokens_grant_fk FOREIGN KEY (grant_id) REFERENCES oauth_grants(id) ON DELETE CASCADE,
    INDEX oauth_tokens_grant_idx (grant_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

// What an API key may do: `read` (GET requests) or `read write` (everything). Keys that exist keep full access.
async function apiKeyScope(database) {
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'api_keys' AND COLUMN_NAME = 'scope'`
  );
  if (!columns.length) await database.query("ALTER TABLE api_keys ADD COLUMN scope VARCHAR(255) NOT NULL DEFAULT 'read write' AFTER key_value");
}

// API keys are stored as a SHA-256 digest with a short preview for listing, so a database dump holds no usable key. The
// preview column marks rows that were already converted, which keeps a retry of this migration safe.
async function hashApiKeys(database) {
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'api_keys' AND COLUMN_NAME = 'key_preview'`
  );
  if (!columns.length) await database.query("ALTER TABLE api_keys ADD COLUMN key_preview VARCHAR(16) NOT NULL DEFAULT '' AFTER key_value");
  await database.query(
    `UPDATE api_keys SET key_preview = CONCAT(LEFT(key_value, 4), '...', RIGHT(key_value, 4)), key_value = SHA2(key_value, 256)
     WHERE key_preview = ''`
  );
}

// Device authorization (RFC 8628): a program with no browser starts a request, the person approves it on another device
// by typing a short code, and the program collects the tokens by polling.
async function createOAuthDeviceCodes(database) {
  await database.query(`CREATE TABLE IF NOT EXISTS oauth_device_codes (
    device_code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    user_code CHAR(9) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    client_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    scope VARCHAR(255) NOT NULL,
    status VARCHAR(8) NOT NULL DEFAULT 'pending',
    user_id INT NULL,
    granted_scope VARCHAR(255) NULL,
    expires_at DATETIME NOT NULL,
    last_polled_at DATETIME NULL,
    CONSTRAINT oauth_device_client_fk FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
    CONSTRAINT oauth_device_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE INDEX oauth_device_user_code_unique (user_code)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
}

// Each client's people (name, optional email, opt-in to invoice emails) as a JSON array.
async function clientPeople(database) {
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients' AND COLUMN_NAME = 'people'`
  );
  if (!columns.length) await database.query('ALTER TABLE clients ADD COLUMN people JSON NULL');
}

// People replace the contact name and the three accounting emails. Every client that has no people yet gets them from
// those fields (see peopleFromLegacy); the old columns stay, mirroring the people, until 0013 drops them.
async function clientPeopleFromAccountingEmails(database) {
  const [clients] = await database.query(
    `SELECT id, contact, email_accounting, email_accounting_2, email_accounting_3 FROM clients
     WHERE people IS NULL OR JSON_LENGTH(people) = 0`
  );
  for (const client of clients) {
    const people = peopleFromLegacy(client);
    if (!people.length) continue;
    const mirror = legacyEmailColumns(people);
    await database.query(
      'UPDATE clients SET people = ?, email_accounting = ?, email_accounting_2 = ?, email_accounting_3 = ? WHERE id = ?',
      [JSON.stringify(people), mirror.email_accounting, mirror.email_accounting_2, mirror.email_accounting_3, client.id]
    );
  }
}

// The contact name and the accounting emails are gone: people hold them (see 0012). One more pass first fills in people for
// any client that somehow still has none, so nothing is lost when the columns go.
async function dropClientContactAndAccountingEmails(database) {
  const [columns] = await database.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'clients'
     AND COLUMN_NAME IN ('contact', 'email_accounting', 'email_accounting_2', 'email_accounting_3')`
  );
  if (!columns.length) return;
  await clientPeopleFromAccountingEmails(database);
  for (const { COLUMN_NAME: column } of columns) {
    await database.query(`ALTER TABLE clients DROP COLUMN \`${column}\``);
  }
}

export const migrations = [
  { id: '0001_baseline', up: applyBaseline },
  { id: '0002_time_entries', up: createTimeEntries },
  { id: '0003_time_entries_minutes_and_billing', up: timeEntriesInMinutes },
  { id: '0004_time_entries_time_of_day', up: timeEntryTimeOfDay },
  { id: '0005_client_bill_time_default', up: clientTimeBillingDefault },
  { id: '0006_client_time_defaults', up: clientTimeDefaults },
  { id: '0007_recurring_invoice_archive_time', up: recurringInvoiceArchiveTime },
  { id: '0008_oauth', up: createOAuthTables },
  { id: '0009_api_key_scope', up: apiKeyScope },
  { id: '0010_oauth_device_codes', up: createOAuthDeviceCodes },
  { id: '0011_client_people', up: clientPeople },
  { id: '0012_client_people_from_accounting_emails', up: clientPeopleFromAccountingEmails },
  { id: '0013_drop_client_contact_and_accounting_emails', up: dropClientContactAndAccountingEmails },
  { id: '0014_hash_api_keys', up: hashApiKeys }
];

const migrationLockName = 'biz_schema_migrations';
const migrationLockTimeoutSeconds = 120;

const createMigrationsTable = `CREATE TABLE IF NOT EXISTS schema_migrations (
  id VARCHAR(100) NOT NULL PRIMARY KEY,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

async function runMigrations(connection, list) {
  await connection.query(createMigrationsTable);
  const [appliedRows] = await connection.query('SELECT id FROM schema_migrations');
  const applied = new Set(appliedRows.map((row) => row.id));
  const ran = [];
  for (const migration of list) {
    if (applied.has(migration.id)) continue;
    await migration.up(connection);
    await connection.query('INSERT INTO schema_migrations (id) VALUES (?)', [migration.id]);
    ran.push(migration.id);
  }
  return ran;
}

// Brings the database up to date and returns the ids of the migrations it applied. Two containers starting at the
// same time (a deploy overlaps the old and new API) serialize on a MySQL advisory lock, which belongs to a single
// connection, so the whole run happens on one.
export async function initializeSchema(database = getPool(), list = migrations) {
  const pooled = typeof database.getConnection === 'function';
  const connection = pooled ? await database.getConnection() : database;
  try {
    const [[lock]] = await connection.query('SELECT GET_LOCK(?, ?) AS acquired', [migrationLockName, migrationLockTimeoutSeconds]);
    if (Number(lock.acquired) !== 1) {
      throw new Error(`Timed out after ${migrationLockTimeoutSeconds}s waiting for another process to finish running schema migrations`);
    }
    try {
      return await runMigrations(connection, list);
    } finally {
      await connection.query('SELECT RELEASE_LOCK(?)', [migrationLockName]);
    }
  } finally {
    if (pooled) connection.release();
  }
}
