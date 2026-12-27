-- Synthetic. A dump of the bank.db that the released v1.1.0 server wrote against the LINE mock, with 13 schema steps.
-- A release never changes, so neither does this file. The tables stand in the order of their creation, hence:
PRAGMA foreign_keys = OFF;
PRAGMA user_version = 1;
CREATE TABLE categories (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        name    TEXT NOT NULL UNIQUE,
        pattern TEXT NOT NULL
      );
CREATE TABLE ledger_schema_steps (
        step       INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
CREATE TABLE ledger_owners (
        owner         TEXT PRIMARY KEY,
        base_currency TEXT NOT NULL,
        timezone      TEXT NOT NULL,
        revision      INTEGER NOT NULL,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      , classification_revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE ledger_sources (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        owner              TEXT NOT NULL,
        provider           TEXT NOT NULL,
        native_id          TEXT NOT NULL,
        source_id          TEXT NOT NULL,
        label              TEXT NULL,
        timezone           TEXT NULL,
        review_from        TEXT NOT NULL,
        last_caught_up_at  INTEGER NULL,
        last_error         TEXT NULL,
        revision           INTEGER NOT NULL,
        created_at         INTEGER NOT NULL,
        updated_at         INTEGER NOT NULL, template_revision TEXT NULL,
        UNIQUE(owner, provider, source_id)
      );
CREATE TABLE ledger_idempotency (
        owner        TEXT NOT NULL,
        tool         TEXT NOT NULL,
        key          TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        response     TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        PRIMARY KEY(owner, tool, key)
      );
CREATE TABLE ledger_transactions (
        id TEXT PRIMARY KEY,                       -- random UUID
        owner TEXT NOT NULL,
        source INTEGER NOT NULL REFERENCES ledger_sources(id),
        seq INTEGER NOT NULL,                      -- per owner, review order
        first_seen_at INTEGER NOT NULL,
        amount INTEGER NOT NULL CHECK (amount >= 0),
        currency TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
        date TEXT NOT NULL,
        occurred_at INTEGER NULL,
        account_identifier TEXT NULL,
        merchant_code TEXT NULL,
        state TEXT NOT NULL CHECK (state IN ('auto', 'suggested', 'unidentified', 'checked')),
        category_id INTEGER NULL,
        reversal INTEGER NOT NULL DEFAULT 0 CHECK (reversal IN (0, 1)),
        refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded IN (0, 1)),
        duplicate_of TEXT NULL REFERENCES ledger_transactions(id), base_amount INTEGER NULL, fx_rate REAL NULL, balance_mismatch INTEGER NOT NULL DEFAULT 0
        CHECK (balance_mismatch IN (0, 1)), balance TEXT NULL, balance_currency TEXT NULL, merchant_id INTEGER NULL REFERENCES ledger_merchants(id), comment TEXT NULL,
        UNIQUE (owner, seq)
      );
CREATE TABLE ledger_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        source INTEGER NOT NULL REFERENCES ledger_sources(id),
        message_id TEXT NOT NULL,
        created_at_ms INTEGER NOT NULL,
        text TEXT NOT NULL,
        imported INTEGER NOT NULL CHECK (imported IN (0, 1)),
        transaction_id TEXT NULL UNIQUE REFERENCES ledger_transactions(id),
        read_failed_at INTEGER NULL,
        first_seen_at INTEGER NOT NULL, reread_failed_at INTEGER NULL, duplicate_group INTEGER NULL, reread_due INTEGER NOT NULL DEFAULT 0 CHECK (reread_due IN (0, 1)), unreadable INTEGER NOT NULL DEFAULT 0 CHECK (unreadable IN (0, 1)),
        UNIQUE (source, message_id),
        CHECK (transaction_id IS NULL OR read_failed_at IS NULL)
      );
CREATE TABLE ledger_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        kind TEXT NOT NULL,
        at INTEGER NOT NULL,
        old_values TEXT NULL,
        new_values TEXT NULL
      );
CREATE TABLE ledger_accounts (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,     -- list order
        id TEXT NOT NULL UNIQUE,                   -- random UUID
        owner TEXT NOT NULL,
        source INTEGER NOT NULL REFERENCES ledger_sources(id),
        parent TEXT NULL REFERENCES ledger_accounts(id),
        name TEXT NOT NULL,
        identifier TEXT NULL,
        revision INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (source, identifier)
      );
CREATE TABLE ledger_fx_rates (
        owner         TEXT NOT NULL,
        date          TEXT NOT NULL,
        from_currency TEXT NOT NULL,
        to_currency   TEXT NOT NULL,
        rate          REAL NULL,
        asked_at      INTEGER NOT NULL,
        PRIMARY KEY (owner, date, from_currency, to_currency)
      );
CREATE TABLE ledger_found_messages (
        owner TEXT NOT NULL,
        source INTEGER NOT NULL REFERENCES ledger_sources(id),
        message_id TEXT NOT NULL,
        after_seq INTEGER NOT NULL,                -- the owner's last transaction when the re-request started
        PRIMARY KEY (source, message_id)
      );
CREATE TABLE ledger_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,      -- list order
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        built_in INTEGER NOT NULL DEFAULT 0 CHECK (built_in IN (0, 1)),
        revision INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (owner, name_key)
      );
CREATE TABLE ledger_classification_trace (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        set_by TEXT NOT NULL CHECK (set_by IN ('auto', 'owner')),
        at INTEGER NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('auto', 'suggested', 'unidentified', 'checked')),
        merchant TEXT NULL,
        category TEXT NULL,
        reversal INTEGER NOT NULL CHECK (reversal IN (0, 1)),
        refunded INTEGER NOT NULL CHECK (refunded IN (0, 1)),
        duplicate_of TEXT NULL
      );
CREATE TABLE ledger_merchants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,      -- list order
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        revision INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (owner, name_key)
      );
CREATE TABLE ledger_merchant_patterns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        merchant_id INTEGER NOT NULL REFERENCES ledger_merchants(id),
        pattern TEXT NOT NULL
      );
CREATE TABLE ledger_merchant_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        merchant_id INTEGER NOT NULL REFERENCES ledger_merchants(id),
        category_id INTEGER NOT NULL REFERENCES ledger_categories(id),
        UNIQUE (merchant_id, category_id)
      );
CREATE TABLE ledger_tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,      -- list order
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        revision INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (owner, name_key)
      );
CREATE TABLE ledger_transaction_tags (
        owner TEXT NOT NULL,
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        tag_id INTEGER NOT NULL REFERENCES ledger_tags(id),
        PRIMARY KEY (transaction_id, tag_id)
      ) WITHOUT ROWID;
CREATE TABLE ledger_corrections (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,                   -- random UUID
        owner TEXT NOT NULL,
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        proposed_at INTEGER NOT NULL,
        amount INTEGER NOT NULL CHECK (amount >= 0),
        currency TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
        date TEXT NOT NULL,
        occurred_at INTEGER NULL,
        account_identifier TEXT NULL,
        merchant_code TEXT NULL,
        stated_base_amount INTEGER NULL,
        decision TEXT NOT NULL DEFAULT 'pending'
          CHECK (decision IN ('pending', 'accepted', 'rejected', 'replaced', 'withdrawn')),
        decided_at INTEGER NULL,
        CHECK ((decision = 'pending') = (decided_at IS NULL))
      );
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (1, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (2, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (3, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (4, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (5, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (6, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (7, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (8, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (9, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (10, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (11, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (12, 1798398473300);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (13, 1798398473300);
INSERT INTO ledger_owners (owner, base_currency, timezone, revision, created_at, updated_at, classification_revision) VALUES ('u_mock_account_0001', 'THB', 'Asia/Bangkok', 1, 1798398473640, 1798398473640, 2);
INSERT INTO ledger_sources (id, owner, provider, native_id, source_id, label, timezone, review_from, last_caught_up_at, last_error, revision, created_at, updated_at, template_revision) VALUES (1, 'u_mock_account_0001', 'line', 'c_mock_ledger_bank_0001', 'c_mock_ledger_bank_0001', NULL, NULL, '2026-07-18', 1798398475471, NULL, 1, 1798398473640, 1798398473640, 'cff62ed891a036d03de3c815be27921fb28b8c858343d8dd5b62eb0c167291ac');
INSERT INTO ledger_idempotency (owner, tool, key, request_hash, response, created_at) VALUES ('u_mock_account_0001', 'classify_transactions', 'v1.1.0', '2f208e643b2cce4f4426618d14908742eb1e60bf79caf9d40754dbfed7689f8e', '{"checked":1,"changed":0,"open":2,"tags":[{"matched":1,"changed":1}],"comments":{"set":1,"removed":0},"classification_revision":2}', 1798398475454);
INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, occurred_at, account_identifier, merchant_code, state, category_id, reversal, refunded, duplicate_of, base_amount, fx_rate, balance_mismatch, balance, balance_currency, merchant_id, comment) VALUES ('8b65600e-149a-4842-ade8-78ae758f6d65', 'u_mock_account_0001', 1, 1, 1798398475429, 12000, 'THB', 'out', '2026-07-18', NULL, 'x1111', 'Grocer', 'checked', 2, 0, 0, NULL, 12000, NULL, 0, NULL, NULL, 1, 'обед с Никой');
INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, occurred_at, account_identifier, merchant_code, state, category_id, reversal, refunded, duplicate_of, base_amount, fx_rate, balance_mismatch, balance, balance_currency, merchant_id, comment) VALUES ('ba3e53cd-5759-4747-96f4-1bcf763556fa', 'u_mock_account_0001', 1, 2, 1798398475429, 3500, 'USD', 'out', '2026-07-19', NULL, 'x1111', 'Bookshop', 'unidentified', NULL, 0, 0, NULL, 753, 0.215, 0, NULL, NULL, NULL, NULL);
INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, occurred_at, account_identifier, merchant_code, state, category_id, reversal, refunded, duplicate_of, base_amount, fx_rate, balance_mismatch, balance, balance_currency, merchant_id, comment) VALUES ('6a61bf50-b7d4-458e-8637-04290c20adf9', 'u_mock_account_0001', 1, 3, 1798398475429, 700, 'JPY', 'out', '2026-07-20', NULL, 'x2222', 'Kiosk', 'unidentified', NULL, 0, 0, NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (1, 'u_mock_account_0001', 1, 'ledger-1', 1784264400000, 'LEDGER TX 100.00 THB at Mock Shop A', 0, NULL, NULL, 1798398475254, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (2, 'u_mock_account_0001', 1, 'ledger-2', 1784264460000, 'LEDGER TX 1,234.50 THB at Mock Shop B', 0, NULL, NULL, 1798398475254, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (3, 'u_mock_account_0001', 1, 'ledger-3', 1784264520000, 'LEDGER TX 7 JPY at Mock Shop C', 0, NULL, NULL, 1798398475254, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (4, 'u_mock_account_0001', 1, 'ledger-4', 1784264580000, 'Your monthly statement is ready', 0, NULL, NULL, 1798398475254, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (5, 'u_mock_account_0001', 1, 'm1-grocer', 1784350800000, '<x1111> PAY 120.00 THB at Grocer on 2026-07-18', 0, '8b65600e-149a-4842-ade8-78ae758f6d65', NULL, 1798398475254, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (6, 'u_mock_account_0001', 1, 'm1-bookshop', 1784437200000, '<x1111> PAY 35.00 USD at Bookshop on 2026-07-19', 0, 'ba3e53cd-5759-4747-96f4-1bcf763556fa', NULL, 1798398475254, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (7, 'u_mock_account_0001', 1, 'm1-kiosk', 1784523600000, '<x2222> PAY 700 JPY at Kiosk on 2026-07-20', 0, '6a61bf50-b7d4-458e-8637-04290c20adf9', NULL, 1798398475254, NULL, NULL, 0, 0);
INSERT INTO ledger_changes (id, owner, transaction_id, kind, at, old_values, new_values) VALUES (1, 'u_mock_account_0001', '8b65600e-149a-4842-ade8-78ae758f6d65', 'new', 1798398475429, NULL, '{"amount":12000,"currency":"THB","direction":"out","date":"2026-07-18","occurred_at":null,"account_identifier":"x1111","merchant_code":"Grocer","state":"auto","reversal":false,"base_amount":12000,"fx_rate":null}');
INSERT INTO ledger_changes (id, owner, transaction_id, kind, at, old_values, new_values) VALUES (2, 'u_mock_account_0001', 'ba3e53cd-5759-4747-96f4-1bcf763556fa', 'new', 1798398475429, NULL, '{"amount":3500,"currency":"USD","direction":"out","date":"2026-07-19","occurred_at":null,"account_identifier":"x1111","merchant_code":"Bookshop","state":"unidentified","reversal":false,"base_amount":753,"fx_rate":0.215}');
INSERT INTO ledger_changes (id, owner, transaction_id, kind, at, old_values, new_values) VALUES (3, 'u_mock_account_0001', '6a61bf50-b7d4-458e-8637-04290c20adf9', 'new', 1798398475429, NULL, '{"amount":700,"currency":"JPY","direction":"out","date":"2026-07-20","occurred_at":null,"account_identifier":"x2222","merchant_code":"Kiosk","state":"unidentified","reversal":false,"base_amount":null,"fx_rate":null}');
INSERT INTO ledger_accounts (seq, id, owner, source, parent, name, identifier, revision, created_at, updated_at) VALUES (1, '57d64c5c-e1fe-4570-b950-089e47d3fb78', 'u_mock_account_0001', 1, NULL, 'Bank', NULL, 1, 1798398475307, 1798398475307);
INSERT INTO ledger_accounts (seq, id, owner, source, parent, name, identifier, revision, created_at, updated_at) VALUES (2, '19939c60-deec-4cbb-9860-a0250fc40671', 'u_mock_account_0001', 1, '57d64c5c-e1fe-4570-b950-089e47d3fb78', 'Visa', 'x1111', 1, 1798398475319, 1798398475319);
INSERT INTO ledger_accounts (seq, id, owner, source, parent, name, identifier, revision, created_at, updated_at) VALUES (3, '55f25f64-a556-4571-b92f-54da8c821600', 'u_mock_account_0001', 1, '57d64c5c-e1fe-4570-b950-089e47d3fb78', 'Partner', 'x2222', 1, 1798398475329, 1798398475329);
INSERT INTO ledger_fx_rates (owner, date, from_currency, to_currency, rate, asked_at) VALUES ('u_mock_account_0001', '2026-07-20', 'JPY', 'THB', NULL, 1798398475429);
INSERT INTO ledger_fx_rates (owner, date, from_currency, to_currency, rate, asked_at) VALUES ('u_mock_account_0001', '2026-07-19', 'USD', 'THB', 0.215, 1798398475429);
INSERT INTO ledger_categories (id, owner, name, name_key, built_in, revision, created_at, updated_at) VALUES (1, 'u_mock_account_0001', 'internal transfer', 'internal transfer', 1, 1, 1798398473640, 1798398473640);
INSERT INTO ledger_categories (id, owner, name, name_key, built_in, revision, created_at, updated_at) VALUES (2, 'u_mock_account_0001', 'Food', 'food', 0, 1, 1798398475342, 1798398475342);
INSERT INTO ledger_classification_trace (id, owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of) VALUES (1, 'u_mock_account_0001', '8b65600e-149a-4842-ade8-78ae758f6d65', 'auto', 1798398475429, 'auto', 'Grocer', 'Food', 0, 0, NULL);
INSERT INTO ledger_classification_trace (id, owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of) VALUES (2, 'u_mock_account_0001', 'ba3e53cd-5759-4747-96f4-1bcf763556fa', 'auto', 1798398475429, 'unidentified', NULL, NULL, 0, 0, NULL);
INSERT INTO ledger_classification_trace (id, owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of) VALUES (3, 'u_mock_account_0001', '6a61bf50-b7d4-458e-8637-04290c20adf9', 'auto', 1798398475429, 'unidentified', NULL, NULL, 0, 0, NULL);
INSERT INTO ledger_classification_trace (id, owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of) VALUES (4, 'u_mock_account_0001', '8b65600e-149a-4842-ade8-78ae758f6d65', 'owner', 1798398475456, 'checked', 'Grocer', 'Food', 0, 0, NULL);
INSERT INTO ledger_merchants (id, owner, name, name_key, revision, created_at, updated_at) VALUES (1, 'u_mock_account_0001', 'Grocer', 'grocer', 1, 1798398475372, 1798398475372);
INSERT INTO ledger_merchant_patterns (id, owner, merchant_id, pattern) VALUES (1, 'u_mock_account_0001', 1, 'grocer');
INSERT INTO ledger_merchant_categories (id, owner, merchant_id, category_id) VALUES (1, 'u_mock_account_0001', 1, 2);
INSERT INTO ledger_tags (id, owner, name, name_key, revision, created_at, updated_at) VALUES (1, 'u_mock_account_0001', 'Home', 'home', 1, 1798398475359, 1798398475359);
INSERT INTO ledger_transaction_tags (owner, transaction_id, tag_id) VALUES ('u_mock_account_0001', '8b65600e-149a-4842-ade8-78ae758f6d65', 1);
CREATE INDEX ledger_idempotency_owner_created
        ON ledger_idempotency(owner, created_at);
CREATE INDEX ledger_transactions_owner_source ON ledger_transactions (owner, source, date);
CREATE INDEX ledger_messages_read_failed ON ledger_messages (source, read_failed_at) WHERE read_failed_at IS NOT NULL;
CREATE INDEX ledger_changes_transaction ON ledger_changes (transaction_id);
CREATE INDEX ledger_messages_reread_failed ON ledger_messages (source) WHERE reread_failed_at IS NOT NULL;
CREATE INDEX ledger_messages_duplicate_group ON ledger_messages (duplicate_group) WHERE duplicate_group IS NOT NULL;
CREATE INDEX ledger_transactions_unvalued ON ledger_transactions (owner, source) WHERE base_amount IS NULL;
CREATE INDEX ledger_transactions_account ON ledger_transactions (source, account_identifier)
        WHERE account_identifier IS NOT NULL;
CREATE INDEX ledger_classification_trace_transaction ON ledger_classification_trace (transaction_id);
CREATE INDEX ledger_merchant_patterns_merchant ON ledger_merchant_patterns (merchant_id);
CREATE INDEX ledger_merchant_categories_category ON ledger_merchant_categories (category_id);
CREATE INDEX ledger_transactions_merchant ON ledger_transactions (merchant_id);
CREATE INDEX ledger_transaction_tags_tag ON ledger_transaction_tags (tag_id);
CREATE INDEX ledger_corrections_transaction ON ledger_corrections (transaction_id);
CREATE UNIQUE INDEX ledger_corrections_pending ON ledger_corrections (transaction_id) WHERE decision = 'pending';
