-- Synthetic. A dump of the bank.db that the server of commit 74fe468, the last of M1, wrote against the LINE mock, with 19 schema
-- steps. That build never changes, so neither does this file. The tables stand in the order of their creation, hence:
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
        updated_at         INTEGER NOT NULL, template_revision TEXT NULL, unread_since INTEGER NULL,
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
        CHECK (balance_mismatch IN (0, 1)), balance TEXT NULL, balance_currency TEXT NULL, merchant_id INTEGER NULL REFERENCES ledger_merchants(id), comment TEXT NULL, origin TEXT NOT NULL DEFAULT 'line' CHECK (origin IN ('line', 'manual', 'statement')), direct_account TEXT NULL REFERENCES ledger_accounts(id), revision INTEGER NOT NULL DEFAULT 1, hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)), purchase_date TEXT NULL, purchase_at INTEGER NULL
        CHECK (purchase_at IS NULL OR purchase_date IS NOT NULL),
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
CREATE TABLE ledger_adjustments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        operation TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT NOT NULL,
        evidence TEXT NOT NULL,
        at INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        old_values TEXT NOT NULL,
        new_values TEXT NOT NULL
      );
CREATE TABLE ledger_statements (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        owner TEXT NOT NULL,
        account TEXT NOT NULL REFERENCES ledger_accounts(id),
        statement_date TEXT NOT NULL,
        cards TEXT NOT NULL,              -- JSON, sorted card ids; "" stands for the account itself
        bank_reference TEXT NULL,
        current_version INTEGER NOT NULL, -- the number of the version in force
        state TEXT NOT NULL,              -- draft or open; no CHECK, later tasks add values
        revision INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      , staged_version INTEGER NULL);
CREATE TABLE ledger_statement_versions (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        statement TEXT NOT NULL REFERENCES ledger_statements(id),
        version INTEGER NOT NULL,
        statement_date TEXT NOT NULL,
        bank_reference TEXT NULL,
        currency TEXT NOT NULL,
        period_from TEXT NULL,
        period_to TEXT NULL,
        period_basis TEXT NULL,
        page_count INTEGER NOT NULL,
        pages TEXT NOT NULL,              -- JSON
        opening_balance INTEGER NULL,
        closing_balance INTEGER NULL,
        state TEXT NOT NULL,              -- as it was saved
        problems TEXT NOT NULL,           -- JSON
        warnings TEXT NOT NULL,           -- JSON
        content_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (statement, version)
      );
CREATE TABLE ledger_statement_sections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        version TEXT NOT NULL REFERENCES ledger_statement_versions(id),
        position INTEGER NOT NULL,
        card TEXT NULL REFERENCES ledger_accounts(id),
        opening_balance INTEGER NULL,
        closing_balance INTEGER NULL,
        UNIQUE (version, position)
      );
CREATE TABLE ledger_statement_entries (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        owner TEXT NOT NULL,
        version TEXT NOT NULL REFERENCES ledger_statement_versions(id),
        section INTEGER NOT NULL REFERENCES ledger_statement_sections(id),
        position INTEGER NOT NULL,        -- order as sent, no identity
        page INTEGER NOT NULL,
        transaction_date TEXT NULL,
        transaction_time TEXT NULL,
        posting_date TEXT NULL,
        description TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
        billed_amount INTEGER NOT NULL CHECK (billed_amount > 0),
        original_amount INTEGER NULL,
        original_currency TEXT NULL, informational INTEGER NOT NULL DEFAULT 0 CHECK (informational IN (0, 1)),
        CHECK ((original_amount IS NULL) = (original_currency IS NULL))
      );
CREATE TABLE ledger_statement_matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        entry TEXT NOT NULL REFERENCES ledger_statement_entries(id),
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        state TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, link_id TEXT NULL, revision INTEGER NOT NULL DEFAULT 1, replaced TEXT NULL,
        UNIQUE (entry, transaction_id)
      );
CREATE TABLE ledger_decided_evidence (
        transaction_id TEXT PRIMARY KEY REFERENCES ledger_transactions(id),
        owner TEXT NOT NULL,
        account TEXT NOT NULL REFERENCES ledger_accounts(id),
        amount INTEGER NULL,
        currency TEXT NULL,
        direction TEXT NULL,
        date TEXT NULL,
        day_from TEXT NULL,
        day_to TEXT NULL,
        CHECK ((amount IS NULL) = (date IS NULL) AND (amount IS NULL) = (currency IS NULL)
          AND (amount IS NULL) = (direction IS NULL)),
        CHECK ((day_from IS NULL) = (day_to IS NULL))
      );
CREATE TABLE ledger_refund_pairs (
        purchase  TEXT PRIMARY KEY REFERENCES ledger_transactions(id),
        credit    TEXT NOT NULL UNIQUE REFERENCES ledger_transactions(id),
        owner     TEXT NOT NULL,
        paired_at INTEGER NOT NULL,
        CHECK (purchase <> credit)
      );
CREATE TABLE ledger_statement_overlap_reviews (
        one            TEXT NOT NULL REFERENCES ledger_statements(id) ON DELETE CASCADE,
        other          TEXT NOT NULL REFERENCES ledger_statements(id) ON DELETE CASCADE,
        owner          TEXT NOT NULL,
        one_coverage   TEXT NOT NULL,
        other_coverage TEXT NOT NULL,
        reason         TEXT NOT NULL,
        reviewed_at    INTEGER NOT NULL,
        PRIMARY KEY (one, other),
        CHECK (one < other)
      );
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (1, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (2, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (3, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (4, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (5, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (6, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (7, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (8, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (9, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (10, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (11, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (12, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (13, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (14, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (15, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (16, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (17, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (18, 1798347602958);
INSERT INTO ledger_schema_steps (step, applied_at) VALUES (19, 1798347602958);
INSERT INTO ledger_owners (owner, base_currency, timezone, revision, created_at, updated_at, classification_revision) VALUES ('u_mock_account_0001', 'THB', 'Asia/Bangkok', 1, 1798347603241, 1798347603241, 2);
INSERT INTO ledger_sources (id, owner, provider, native_id, source_id, label, timezone, review_from, last_caught_up_at, last_error, revision, created_at, updated_at, template_revision, unread_since) VALUES (1, 'u_mock_account_0001', 'line', 'c_mock_ledger_bank_0001', 'c_mock_ledger_bank_0001', NULL, NULL, '2026-07-18', 1798347604819, NULL, 1, 1798347603241, 1798347603241, 'cff62ed891a036d03de3c815be27921fb28b8c858343d8dd5b62eb0c167291ac', NULL);
INSERT INTO ledger_idempotency (owner, tool, key, request_hash, response, created_at) VALUES ('u_mock_account_0001', 'reconcile_transactions', 'm2-save', 'f0b3bfdefed06251de4193ccb301e7601fb3751804c706d43f42f785beb1dc1a', '{"statement_id":"322bc4db-a829-44f4-89b4-62ecbeff4abf","version_id":"7bd40e6e-01a9-4655-9376-28e7f64c86f6","version":1,"revision":1,"state":"open","problems":[],"reused":false,"overlaps":[]}', 1798347604673);
INSERT INTO ledger_idempotency (owner, tool, key, request_hash, response, created_at) VALUES ('u_mock_account_0001', 'reconcile_transactions', 'm2-link', 'ebbea70762507f5e726873b86e9e7766d2a87e96327e110fd47d6587ee2b59e8', '{"statement_id":"322bc4db-a829-44f4-89b4-62ecbeff4abf","linked":[{"entry_id":"22594b37-f2a9-48b5-b4f2-6d3341cf5674","transaction_id":"e8beca36-5f45-42b5-bffc-30c645311419","link_id":"e2237d49-f176-4e57-985a-9ae97de9b84c","link_revision":1,"revision":2,"date":"2026-07-18","occurred_at":null,"account_id":"2f54e07e-0819-4bb7-a88f-a239e6208671","card_id":"1444157b-a561-4dcb-b0f9-7f7fa9b5cdc7"}]}', 1798347604799);
INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, occurred_at, account_identifier, merchant_code, state, category_id, reversal, refunded, duplicate_of, base_amount, fx_rate, balance_mismatch, balance, balance_currency, merchant_id, comment, origin, direct_account, revision, hidden, purchase_date, purchase_at) VALUES ('e8beca36-5f45-42b5-bffc-30c645311419', 'u_mock_account_0001', 1, 1, 1798347604606, 12000, 'THB', 'out', '2026-07-18', NULL, 'x1111', 'Grocer', 'checked', 2, 0, 0, NULL, 12000, NULL, 0, NULL, NULL, NULL, NULL, 'line', NULL, 2, 0, '2026-07-18', NULL);
INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, occurred_at, account_identifier, merchant_code, state, category_id, reversal, refunded, duplicate_of, base_amount, fx_rate, balance_mismatch, balance, balance_currency, merchant_id, comment, origin, direct_account, revision, hidden, purchase_date, purchase_at) VALUES ('272000d4-43dc-4318-89fe-e35f39f536a1', 'u_mock_account_0001', 1, 2, 1798347604606, 10000, 'USD', 'out', '2026-07-19', NULL, 'x1111', 'Hotel', 'unidentified', NULL, 0, 0, NULL, 2150, 0.215, 0, NULL, NULL, NULL, NULL, 'line', NULL, 1, 0, NULL, NULL);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (1, 'u_mock_account_0001', 1, 'ledger-1', 1784264400000, 'LEDGER TX 100.00 THB at Mock Shop A', 0, NULL, NULL, 1798347604484, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (2, 'u_mock_account_0001', 1, 'ledger-2', 1784264460000, 'LEDGER TX 1,234.50 THB at Mock Shop B', 0, NULL, NULL, 1798347604484, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (3, 'u_mock_account_0001', 1, 'ledger-3', 1784264520000, 'LEDGER TX 7 JPY at Mock Shop C', 0, NULL, NULL, 1798347604484, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (4, 'u_mock_account_0001', 1, 'ledger-4', 1784264580000, 'Your monthly statement is ready', 0, NULL, NULL, 1798347604484, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (5, 'u_mock_account_0001', 1, 'm2-grocer', 1784350800000, '<x1111> PAY 120.00 THB at Grocer on 2026-07-18', 0, 'e8beca36-5f45-42b5-bffc-30c645311419', NULL, 1798347604484, NULL, NULL, 0, 0);
INSERT INTO ledger_messages (id, owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at, reread_failed_at, duplicate_group, reread_due, unreadable) VALUES (6, 'u_mock_account_0001', 1, 'm2-hotel', 1784437200000, '<x1111> PAY 100.00 USD at Hotel on 2026-07-19', 0, '272000d4-43dc-4318-89fe-e35f39f536a1', NULL, 1798347604484, NULL, NULL, 0, 0);
INSERT INTO ledger_changes (id, owner, transaction_id, kind, at, old_values, new_values) VALUES (1, 'u_mock_account_0001', 'e8beca36-5f45-42b5-bffc-30c645311419', 'new', 1798347604606, NULL, '{"amount":12000,"currency":"THB","direction":"out","date":"2026-07-18","occurred_at":null,"account_identifier":"x1111","merchant_code":"Grocer","state":"unidentified","reversal":false,"base_amount":12000,"fx_rate":null}');
INSERT INTO ledger_changes (id, owner, transaction_id, kind, at, old_values, new_values) VALUES (2, 'u_mock_account_0001', '272000d4-43dc-4318-89fe-e35f39f536a1', 'new', 1798347604606, NULL, '{"amount":10000,"currency":"USD","direction":"out","date":"2026-07-19","occurred_at":null,"account_identifier":"x1111","merchant_code":"Hotel","state":"unidentified","reversal":false,"base_amount":2150,"fx_rate":0.215}');
INSERT INTO ledger_accounts (seq, id, owner, source, parent, name, identifier, revision, created_at, updated_at) VALUES (1, '2f54e07e-0819-4bb7-a88f-a239e6208671', 'u_mock_account_0001', 1, NULL, 'Bank', NULL, 1, 1798347604529, 1798347604529);
INSERT INTO ledger_accounts (seq, id, owner, source, parent, name, identifier, revision, created_at, updated_at) VALUES (2, '1444157b-a561-4dcb-b0f9-7f7fa9b5cdc7', 'u_mock_account_0001', 1, '2f54e07e-0819-4bb7-a88f-a239e6208671', 'Visa', 'x1111', 1, 1798347604547, 1798347604547);
INSERT INTO ledger_fx_rates (owner, date, from_currency, to_currency, rate, asked_at) VALUES ('u_mock_account_0001', '2026-07-19', 'USD', 'THB', 0.215, 1798347604606);
INSERT INTO ledger_categories (id, owner, name, name_key, built_in, revision, created_at, updated_at) VALUES (1, 'u_mock_account_0001', 'internal transfer', 'internal transfer', 1, 1, 1798347603241, 1798347603241);
INSERT INTO ledger_categories (id, owner, name, name_key, built_in, revision, created_at, updated_at) VALUES (2, 'u_mock_account_0001', 'Food', 'food', 0, 1, 1798347604631, 1798347604631);
INSERT INTO ledger_classification_trace (id, owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of) VALUES (1, 'u_mock_account_0001', 'e8beca36-5f45-42b5-bffc-30c645311419', 'auto', 1798347604606, 'unidentified', NULL, NULL, 0, 0, NULL);
INSERT INTO ledger_classification_trace (id, owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of) VALUES (2, 'u_mock_account_0001', '272000d4-43dc-4318-89fe-e35f39f536a1', 'auto', 1798347604606, 'unidentified', NULL, NULL, 0, 0, NULL);
INSERT INTO ledger_classification_trace (id, owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of) VALUES (3, 'u_mock_account_0001', 'e8beca36-5f45-42b5-bffc-30c645311419', 'owner', 1798347604643, 'checked', NULL, 'Food', 0, 0, NULL);
INSERT INTO ledger_adjustments (id, owner, transaction_id, operation, actor, reason, evidence, at, revision, old_values, new_values) VALUES (1, 'u_mock_account_0001', 'e8beca36-5f45-42b5-bffc-30c645311419', 'link', 'agent', 'The comparison gives this as the only pair that fits.', 'Statement entry 22594b37-f2a9-48b5-b4f2-6d3341cf5674', 1798347604809, 2, '{"linked":false,"date":"2026-07-18","occurred_at":null,"account_id":"2f54e07e-0819-4bb7-a88f-a239e6208671","card_id":"1444157b-a561-4dcb-b0f9-7f7fa9b5cdc7"}', '{"linked":true,"date":"2026-07-18","occurred_at":null,"account_id":"2f54e07e-0819-4bb7-a88f-a239e6208671","card_id":"1444157b-a561-4dcb-b0f9-7f7fa9b5cdc7"}');
INSERT INTO ledger_statements (seq, id, owner, account, statement_date, cards, bank_reference, current_version, state, revision, created_at, updated_at, staged_version) VALUES (1, '322bc4db-a829-44f4-89b4-62ecbeff4abf', 'u_mock_account_0001', '2f54e07e-0819-4bb7-a88f-a239e6208671', '2026-08-05', '["1444157b-a561-4dcb-b0f9-7f7fa9b5cdc7"]', NULL, 1, 'open', 1, 1798347604675, 1798347604675, NULL);
INSERT INTO ledger_statement_versions (id, owner, statement, version, statement_date, bank_reference, currency, period_from, period_to, period_basis, page_count, pages, opening_balance, closing_balance, state, problems, warnings, content_hash, created_at) VALUES ('7bd40e6e-01a9-4655-9376-28e7f64c86f6', 'u_mock_account_0001', '322bc4db-a829-44f4-89b4-62ecbeff4abf', 1, '2026-08-05', NULL, 'THB', '2026-07-06', '2026-08-05', 'statement', 1, '[1]', 0, 360500, 'open', '[]', '[]', 'e04a80f112482c574edf987241f0b5badc88543ad89a6e03c82831e34cabe56f', 1798347604675);
INSERT INTO ledger_statement_sections (id, owner, version, position, card, opening_balance, closing_balance) VALUES (1, 'u_mock_account_0001', '7bd40e6e-01a9-4655-9376-28e7f64c86f6', 0, '1444157b-a561-4dcb-b0f9-7f7fa9b5cdc7', 0, 360500);
INSERT INTO ledger_statement_entries (seq, id, owner, version, section, position, page, transaction_date, transaction_time, posting_date, description, direction, billed_amount, original_amount, original_currency, informational) VALUES (1, '22594b37-f2a9-48b5-b4f2-6d3341cf5674', 'u_mock_account_0001', '7bd40e6e-01a9-4655-9376-28e7f64c86f6', 1, 0, 1, '2026-07-18', NULL, '2026-07-18', 'GROCER', 'debit', 12000, NULL, NULL, 0);
INSERT INTO ledger_statement_entries (seq, id, owner, version, section, position, page, transaction_date, transaction_time, posting_date, description, direction, billed_amount, original_amount, original_currency, informational) VALUES (2, '6334f93a-6e4c-43bd-9ada-ab6553f48ac7', 'u_mock_account_0001', '7bd40e6e-01a9-4655-9376-28e7f64c86f6', 1, 1, 1, '2026-07-19', NULL, '2026-07-19', 'HOTEL', 'debit', 348500, 10000, 'USD', 0);
INSERT INTO ledger_statement_matches (id, owner, entry, transaction_id, state, created_at, updated_at, link_id, revision, replaced) VALUES (1, 'u_mock_account_0001', '22594b37-f2a9-48b5-b4f2-6d3341cf5674', 'e8beca36-5f45-42b5-bffc-30c645311419', 'active', 1798347604808, 1798347604808, 'e2237d49-f176-4e57-985a-9ae97de9b84c', 1, '{"purchase_date":null,"purchase_at":null,"direct_account":null,"evidence":null}');
INSERT INTO ledger_decided_evidence (transaction_id, owner, account, amount, currency, direction, date, day_from, day_to) VALUES ('e8beca36-5f45-42b5-bffc-30c645311419', 'u_mock_account_0001', '1444157b-a561-4dcb-b0f9-7f7fa9b5cdc7', 12000, 'THB', 'out', '2026-07-18', '2026-07-17', '2026-07-19');
DELETE FROM sqlite_sequence WHERE name = 'ledger_categories';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_categories', 2);
DELETE FROM sqlite_sequence WHERE name = 'ledger_sources';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_sources', 1);
DELETE FROM sqlite_sequence WHERE name = 'ledger_messages';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_messages', 6);
DELETE FROM sqlite_sequence WHERE name = 'ledger_accounts';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_accounts', 2);
DELETE FROM sqlite_sequence WHERE name = 'ledger_changes';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_changes', 2);
DELETE FROM sqlite_sequence WHERE name = 'ledger_classification_trace';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_classification_trace', 3);
DELETE FROM sqlite_sequence WHERE name = 'ledger_statements';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_statements', 1);
DELETE FROM sqlite_sequence WHERE name = 'ledger_statement_sections';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_statement_sections', 1);
DELETE FROM sqlite_sequence WHERE name = 'ledger_statement_entries';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_statement_entries', 2);
DELETE FROM sqlite_sequence WHERE name = 'ledger_statement_matches';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_statement_matches', 1);
DELETE FROM sqlite_sequence WHERE name = 'ledger_adjustments';
INSERT INTO sqlite_sequence (name, seq) VALUES ('ledger_adjustments', 1);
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
CREATE INDEX ledger_adjustments_transaction ON ledger_adjustments (transaction_id);
CREATE UNIQUE INDEX ledger_statements_identity
        ON ledger_statements (owner, account, statement_date, cards, COALESCE(bank_reference, ''));
CREATE INDEX ledger_statement_entries_version ON ledger_statement_entries (version, seq);
CREATE UNIQUE INDEX ledger_statement_matches_entry ON ledger_statement_matches (entry) WHERE state = 'active';
CREATE UNIQUE INDEX ledger_statement_matches_transaction
        ON ledger_statement_matches (transaction_id) WHERE state = 'active';
CREATE UNIQUE INDEX ledger_statement_matches_link ON ledger_statement_matches (link_id);
CREATE INDEX ledger_transactions_added ON ledger_transactions (owner, source, date) WHERE origin = 'statement';
CREATE UNIQUE INDEX ledger_statement_matches_reference ON ledger_statement_matches (entry) WHERE state = 'reference';
CREATE INDEX ledger_transactions_added_shown ON ledger_transactions (owner, source, COALESCE(purchase_date, date))
        WHERE origin = 'statement';
