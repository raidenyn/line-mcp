import type Database from 'better-sqlite3';

/**
 * One ordered, additive schema step for the ledger tables in `bank/bank.db`.
 *
 * `sql` runs first, then the optional `run(db)` for a step that needs a
 * computed backfill. Steps are never edited after merge: each later task
 * appends the next step after the last merged one.
 */
export interface SchemaStep {
  step: number;
  sql: string;
  run?: (db: Database.Database) => void;
}

/**
 * Step 1 — the first ledger tables. Kept as a single `CREATE TABLE` batch so
 * a failing statement rolls the whole step back.
 *
 * A ledger-owned `ledger_schema_steps` table records progress instead of
 * `PRAGMA user_version`, because `stageBankCategories` already sets
 * `user_version = 1` on `bank.db` and the ledger's version stays independent
 * of it.
 */
export const LEDGER_SCHEMA_STEPS: readonly SchemaStep[] = [
  {
    step: 1,
    sql: `
      CREATE TABLE ledger_owners (
        owner         TEXT PRIMARY KEY,
        base_currency TEXT NOT NULL,
        timezone      TEXT NOT NULL,
        revision      INTEGER NOT NULL,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      );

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
        updated_at         INTEGER NOT NULL,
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

      CREATE INDEX ledger_idempotency_owner_created
        ON ledger_idempotency(owner, created_at);
    `,
  },
  {
    // Step 2: the ingest record, the transactions and their change log.
    // `category_id` has no foreign key because its table comes with M2, and
    // `kind` has no CHECK because later tasks add kinds.
    step: 2,
    sql: `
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
        duplicate_of TEXT NULL REFERENCES ledger_transactions(id),
        UNIQUE (owner, seq)
      );
      CREATE INDEX ledger_transactions_owner_source ON ledger_transactions (owner, source, date);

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
        first_seen_at INTEGER NOT NULL,
        UNIQUE (source, message_id),
        CHECK (transaction_id IS NULL OR read_failed_at IS NULL)
      );
      CREATE INDEX ledger_messages_read_failed ON ledger_messages (source, read_failed_at) WHERE read_failed_at IS NOT NULL;

      CREATE TABLE ledger_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        kind TEXT NOT NULL,
        at INTEGER NOT NULL,
        old_values TEXT NULL,
        new_values TEXT NULL
      );
      CREATE INDEX ledger_changes_transaction ON ledger_changes (transaction_id);
    `,
  },
  {
    // Step 3: messages that are read again. `read_failed_at` is only for a
    // message without a transaction, so a failed re-read has its own mark.
    // `duplicate_group` is the lowest record id of a possible-duplicate group.
    step: 3,
    sql: `
      ALTER TABLE ledger_messages ADD COLUMN reread_failed_at INTEGER NULL;
      ALTER TABLE ledger_messages ADD COLUMN duplicate_group INTEGER NULL;
      CREATE INDEX ledger_messages_reread_failed ON ledger_messages (source) WHERE reread_failed_at IS NOT NULL;
      CREATE INDEX ledger_messages_duplicate_group ON ledger_messages (duplicate_group) WHERE duplicate_group IS NOT NULL;
    `,
  },
  {
    // Step 4: accounts and their cards. A card has a parent, an account has
    // none. A transaction holds no reference: it belongs to the row of its
    // source with its account identifier, so no two rows may share one.
    step: 4,
    sql: `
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
    `,
  },
  {
    // Step 5: amounts in the base currency. `base_amount` is in minor units and
    // NULL while unvalued; `fx_rate` is the rate applied, NULL when none was.
    // A rate row without a rate records when the pair was last asked for.
    step: 5,
    sql: `
      ALTER TABLE ledger_transactions ADD COLUMN base_amount INTEGER NULL;
      ALTER TABLE ledger_transactions ADD COLUMN fx_rate REAL NULL;
      ALTER TABLE ledger_transactions ADD COLUMN balance_mismatch INTEGER NOT NULL DEFAULT 0
        CHECK (balance_mismatch IN (0, 1));
      ALTER TABLE ledger_transactions ADD COLUMN balance TEXT NULL;
      ALTER TABLE ledger_transactions ADD COLUMN balance_currency TEXT NULL;

      CREATE TABLE ledger_fx_rates (
        owner         TEXT NOT NULL,
        date          TEXT NOT NULL,
        from_currency TEXT NOT NULL,
        to_currency   TEXT NOT NULL,
        rate          REAL NULL,
        asked_at      INTEGER NOT NULL,
        PRIMARY KEY (owner, date, from_currency, to_currency)
      );

      CREATE INDEX ledger_transactions_unvalued ON ledger_transactions (owner, source) WHERE base_amount IS NULL;
      CREATE INDEX ledger_transactions_account ON ledger_transactions (source, account_identifier)
        WHERE account_identifier IS NOT NULL;

      UPDATE ledger_transactions SET base_amount = amount
       WHERE currency = (SELECT base_currency FROM ledger_owners o WHERE o.owner = ledger_transactions.owner);
    `,
  },
  {
    // Step 6: messages a re-request of a time range found. Only a transaction
    // stored after `after_seq` was made from one. A row may come before the
    // record of its message, which a template failure can hold back.
    step: 6,
    sql: `
      CREATE TABLE ledger_found_messages (
        owner TEXT NOT NULL,
        source INTEGER NOT NULL REFERENCES ledger_sources(id),
        message_id TEXT NOT NULL,
        after_seq INTEGER NOT NULL,                -- the owner's last transaction when the re-request started
        PRIMARY KEY (source, message_id)
      );
    `,
  },
  {
    // Step 7: reading again after a template change. `template_revision` is the
    // one last applied to the source, NULL before the first; `reread_due` marks
    // the messages it did not reach yet. `unreadable` is set while no template
    // reads the message of a transaction, so that is logged once.
    step: 7,
    sql: `
      ALTER TABLE ledger_sources ADD COLUMN template_revision TEXT NULL;
      ALTER TABLE ledger_messages ADD COLUMN reread_due INTEGER NOT NULL DEFAULT 0 CHECK (reread_due IN (0, 1));
      ALTER TABLE ledger_messages ADD COLUMN unreadable INTEGER NOT NULL DEFAULT 0 CHECK (unreadable IN (0, 1));

      UPDATE ledger_messages SET unreadable = 1
       WHERE 'unreadable' = (
         SELECT kind FROM ledger_changes c
         WHERE c.transaction_id = ledger_messages.transaction_id AND kind IN ('new', 'revised', 'unreadable')
         ORDER BY id DESC LIMIT 1);
    `,
  },
  {
    // Step 8: the owner's categories, which `category_id` of a transaction
    // names. `name_key` is the name as it is compared. An id is never used
    // again. Every owner has the built-in category; one added later gets it
    // together with the settings.
    step: 8,
    sql: `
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

      INSERT INTO ledger_categories (owner, name, name_key, built_in, revision, created_at, updated_at)
      SELECT owner, 'internal transfer', 'internal transfer', 1, 1, created_at, created_at
      FROM ledger_owners ORDER BY owner;
    `,
  },
  {
    // Step 9: the owner's answers. The revision of an owner rises with each
    // call that changed a classification. The trace has one entry each time one
    // is set or changed, with what resulted; it keeps the names of that moment,
    // since a category can be renamed or deleted. Nothing is decided by it.
    step: 9,
    sql: `
      ALTER TABLE ledger_owners ADD COLUMN classification_revision INTEGER NOT NULL DEFAULT 1;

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
      CREATE INDEX ledger_classification_trace_transaction ON ledger_classification_trace (transaction_id);
    `,
  },
  {
    // Step 10: the owner's merchants. The ids of patterns and categories keep
    // the order in which the owner gave them. `merchant_id` is the merchant
    // that classified an open transaction, or did when it was checked.
    step: 10,
    sql: `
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
      CREATE INDEX ledger_merchant_patterns_merchant ON ledger_merchant_patterns (merchant_id);

      CREATE TABLE ledger_merchant_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        merchant_id INTEGER NOT NULL REFERENCES ledger_merchants(id),
        category_id INTEGER NOT NULL REFERENCES ledger_categories(id),
        UNIQUE (merchant_id, category_id)
      );
      CREATE INDEX ledger_merchant_categories_category ON ledger_merchant_categories (category_id);

      ALTER TABLE ledger_transactions ADD COLUMN merchant_id INTEGER NULL REFERENCES ledger_merchants(id);
      CREATE INDEX ledger_transactions_merchant ON ledger_transactions (merchant_id);
    `,
  },
  {
    // Step 11: the owner's tags and the transactions that carry them. A tag is
    // no part of the classification, so the trace does not know it.
    step: 11,
    sql: `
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
      CREATE INDEX ledger_transaction_tags_tag ON ledger_transaction_tags (tag_id);
    `,
  },
  {
    // Step 12: proposed corrections of checked transactions. `seq` gives their
    // order; one transaction has one pending proposal at most, so a decision is
    // never older than that of a lower `seq`. `stated_base_amount` is what the
    // message states in the base currency, NULL when the currency is that one.
    step: 12,
    sql: `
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
      CREATE INDEX ledger_corrections_transaction ON ledger_corrections (transaction_id);
      CREATE UNIQUE INDEX ledger_corrections_pending ON ledger_corrections (transaction_id) WHERE decision = 'pending';
    `,
  },
  {
    // Step 13: the owner's own words about a transaction, NULL without any. A
    // comment is no part of the classification, so the trace does not know it.
    step: 13,
    sql: 'ALTER TABLE ledger_transactions ADD COLUMN comment TEXT NULL;',
  },
  {
    // Step 14: where a row comes from, and what its adjustments did to it.
    // `direct_account` is the card or account id of a row that no identifier can
    // place, NULL for a row of a bank message. `operation` and `actor` have no
    // CHECK: later tasks add values, and SQLite cannot change a CHECK without
    // rebuilding the table.
    step: 14,
    sql: `
      ALTER TABLE ledger_transactions ADD COLUMN origin TEXT NOT NULL DEFAULT 'line' CHECK (origin IN ('line', 'manual', 'statement'));
      ALTER TABLE ledger_transactions ADD COLUMN direct_account TEXT NULL REFERENCES ledger_accounts(id);
      ALTER TABLE ledger_transactions ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE ledger_transactions ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));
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
      CREATE INDEX ledger_adjustments_transaction ON ledger_adjustments (transaction_id);
    `,
  },
  {
    // Saved bank statements. `cards` is the sorted JSON list of the card ids of
    // the current version, "" for the account itself, so that the unique index
    // can keep one statement for an identity. `state` has no CHECK: later tasks
    // add values, and SQLite cannot change a CHECK without rebuilding the table.
    // Versions, sections and entries are only inserted and deleted, never updated.
    step: 15,
    sql: `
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
      );
      CREATE UNIQUE INDEX ledger_statements_identity
        ON ledger_statements (owner, account, statement_date, cards, COALESCE(bank_reference, ''));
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
        original_currency TEXT NULL,
        CHECK ((original_amount IS NULL) = (original_currency IS NULL))
      );
      CREATE INDEX ledger_statement_entries_version ON ledger_statement_entries (version, seq);
    `,
  },
  {
    // A row links an entry of a saved statement to a transaction, or records that the two are not the same. Its
    // state has no CHECK, since later changes add values; a comparison reads the rows and nothing writes one yet.
    // unread_since is the time of the oldest message of the source its last refresh did not reach: 0 when it read
    // none at all, NULL when it reached every message.
    step: 16,
    sql: `
      CREATE TABLE ledger_statement_matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL,
        entry TEXT NOT NULL REFERENCES ledger_statement_entries(id),
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        state TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (entry, transaction_id)
      );
      CREATE UNIQUE INDEX ledger_statement_matches_entry ON ledger_statement_matches (entry) WHERE state = 'active';
      CREATE UNIQUE INDEX ledger_statement_matches_transaction
        ON ledger_statement_matches (transaction_id) WHERE state = 'active';
      ALTER TABLE ledger_sources ADD COLUMN unread_since INTEGER NULL;
    `,
  },
  {
    // date and occurred_at of a transaction stay what the message, or the addition, says; purchase_date and
    // purchase_at lie over them, and every reader of the day shows these first. A link is an active match with a
    // link_id; replaced holds what the transaction had before it, so that an unlink puts exactly that back.
    // ledger_decided_evidence is what the message said when a link or the owner decided about a transaction. The
    // days of a pair are kept there, since the entry may be deleted. ledger/overrides.ts is the only writer.
    step: 17,
    sql: `
      ALTER TABLE ledger_transactions ADD COLUMN purchase_date TEXT NULL;
      ALTER TABLE ledger_transactions ADD COLUMN purchase_at INTEGER NULL
        CHECK (purchase_at IS NULL OR purchase_date IS NOT NULL);
      ALTER TABLE ledger_statement_matches ADD COLUMN link_id TEXT NULL;
      ALTER TABLE ledger_statement_matches ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE ledger_statement_matches ADD COLUMN replaced TEXT NULL;
      CREATE UNIQUE INDEX ledger_statement_matches_link ON ledger_statement_matches (link_id);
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
    `,
  },
  {
    // The rows added from a statement, few beside those of messages, which the search for a late alert reads.
    // A row of ledger_refund_pairs is an active pair; the history of the two transactions has the rest.
    step: 18,
    sql: `
      CREATE INDEX ledger_transactions_added ON ledger_transactions (owner, source, date) WHERE origin = 'statement';
      CREATE TABLE ledger_refund_pairs (
        purchase  TEXT PRIMARY KEY REFERENCES ledger_transactions(id),
        credit    TEXT NOT NULL UNIQUE REFERENCES ledger_transactions(id),
        owner     TEXT NOT NULL,
        paired_at INTEGER NOT NULL,
        CHECK (purchase <> credit)
      );
    `,
  },
  {
    // A staged version is one more version that current_version does not name. A match with the state reference refers
    // an informational entry to a transaction and lays nothing over it. A confirmed overlap is two bills that share
    // coverage; it holds while the coverage stored for both is the present one. An alert looks for the added rows by
    // the day they show, which a switch can move.
    step: 19,
    sql: `
      ALTER TABLE ledger_statements ADD COLUMN staged_version INTEGER NULL;
      ALTER TABLE ledger_statement_entries ADD COLUMN informational INTEGER NOT NULL DEFAULT 0 CHECK (informational IN (0, 1));
      CREATE UNIQUE INDEX ledger_statement_matches_reference ON ledger_statement_matches (entry) WHERE state = 'reference';
      CREATE INDEX ledger_transactions_added_shown ON ledger_transactions (owner, source, COALESCE(purchase_date, date))
        WHERE origin = 'statement';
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
    `,
  },
  {
    // A settlement lies over a transaction, apart from the base amount and rate that its message or a rate gives.
    step: 20,
    sql: `
      ALTER TABLE ledger_transactions ADD COLUMN settled_amount INTEGER NULL CHECK (settled_amount > 0);
      ALTER TABLE ledger_transactions ADD COLUMN settled_entry TEXT NULL CHECK ((settled_entry IS NULL) = (settled_amount IS NULL));
      ALTER TABLE ledger_statement_matches ADD COLUMN settlement_reversed INTEGER NOT NULL DEFAULT 0 CHECK (settlement_reversed IN (0, 1));
    `,
  },
  {
    // The original of a bill that the owner adopted, a part of a settlement: only there with a settled amount.
    step: 21,
    sql: `
      ALTER TABLE ledger_transactions ADD COLUMN adopted_amount INTEGER NULL
        CHECK (adopted_amount IS NULL OR (adopted_amount > 0 AND settled_amount IS NOT NULL));
      ALTER TABLE ledger_transactions ADD COLUMN adopted_currency TEXT NULL
        CHECK ((adopted_currency IS NULL) = (adopted_amount IS NULL));
    `,
  },
  {
    // A version that the owner or a later submission took away was never in force: a bill that equals only
    // such a version is no replay. An adjustment keeps what a comparison of two versions ordered them by.
    step: 22,
    sql: `
      ALTER TABLE ledger_statement_versions ADD COLUMN discarded INTEGER NOT NULL DEFAULT 0 CHECK (discarded IN (0, 1));
      ALTER TABLE ledger_adjustments ADD COLUMN order_basis TEXT NULL;
    `,
  },
  {
    // What a message said when the owner hid or marked its transaction, and the message that the owner
    // accepted beside the evidence of a link or an assignment. Marks of before are watched from here on.
    step: 23,
    sql: `
      CREATE TABLE ledger_message_evidence (
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        decision       TEXT NOT NULL,
        owner          TEXT NOT NULL,
        amount         INTEGER NOT NULL,
        currency       TEXT NOT NULL,
        direction      TEXT NOT NULL,
        date           TEXT NOT NULL,
        identifier     TEXT NULL,
        record         TEXT NULL,
        PRIMARY KEY (transaction_id, decision)
      );
      ALTER TABLE ledger_decided_evidence ADD COLUMN accepted INTEGER NOT NULL DEFAULT 0 CHECK (accepted IN (0, 1));
      ALTER TABLE ledger_decided_evidence ADD COLUMN accepted_identifier TEXT NULL;
      ALTER TABLE ledger_decided_evidence ADD COLUMN accepted_record TEXT NULL;
      INSERT INTO ledger_message_evidence
        (transaction_id, decision, owner, amount, currency, direction, date, identifier, record)
      SELECT t.id, 'duplicate', t.owner, t.amount, t.currency, t.direction, t.date, t.account_identifier,
        (SELECT i.id FROM ledger_accounts i WHERE i.source = t.source AND i.identifier = t.account_identifier)
      FROM ledger_transactions t WHERE t.origin = 'line' AND t.duplicate_of IS NOT NULL;
    `,
  },
  {
    step: 24,
    // What the owner says in place of the amount, value day and day of a message or addition. The index of the added
    // rows by their corrected day holds the expression of `shownDate`.
    sql: `
      ALTER TABLE ledger_transactions ADD COLUMN corrected_amount INTEGER NULL CHECK (corrected_amount > 0);
      ALTER TABLE ledger_transactions ADD COLUMN corrected_currency TEXT NULL
        CHECK ((corrected_currency IS NULL) = (corrected_amount IS NULL));
      ALTER TABLE ledger_transactions ADD COLUMN corrected_value_date TEXT NULL
        CHECK ((corrected_value_date IS NULL) = (corrected_amount IS NULL));
      ALTER TABLE ledger_transactions ADD COLUMN corrected_base INTEGER NULL
        CHECK (corrected_base IS NULL OR corrected_amount IS NOT NULL);
      ALTER TABLE ledger_transactions ADD COLUMN corrected_rate REAL NULL
        CHECK (corrected_rate IS NULL OR corrected_base IS NOT NULL);
      ALTER TABLE ledger_transactions ADD COLUMN corrected_date TEXT NULL;
      ALTER TABLE ledger_transactions ADD COLUMN corrected_at INTEGER NULL
        CHECK (corrected_at IS NULL OR corrected_date IS NOT NULL);
      CREATE INDEX ledger_transactions_corrected_day ON ledger_transactions (owner, source, corrected_date)
        WHERE corrected_date IS NOT NULL;
      CREATE INDEX ledger_transactions_corrected_unvalued ON ledger_transactions (owner, source)
        WHERE corrected_amount IS NOT NULL AND corrected_base IS NULL;
      CREATE INDEX ledger_transactions_added_corrected
        ON ledger_transactions (owner, source, COALESCE(purchase_date, corrected_date, date))
        WHERE origin = 'statement';
    `,
  },
  {
    step: 25,
    // Investigations of a payment, the pairs of payments that are other payments, and whether an addition stored a
    // match. Older pairs do not know, so every pair of an added row counts as added.
    sql: `
      CREATE TABLE ledger_investigations (
        id                TEXT PRIMARY KEY,
        owner             TEXT NOT NULL,
        transaction_id    TEXT NOT NULL REFERENCES ledger_transactions(id),
        entry             TEXT NULL REFERENCES ledger_statement_entries(id) ON DELETE SET NULL,
        revision          INTEGER NOT NULL DEFAULT 1,
        reason            TEXT NOT NULL,
        evidence          TEXT NOT NULL,
        message_id        TEXT NULL,
        opened_at         INTEGER NOT NULL,
        opened_by         TEXT NOT NULL,
        outcome           TEXT NULL,
        resolved_at       INTEGER NULL CHECK ((resolved_at IS NULL) = (outcome IS NULL)),
        resolved_amount   INTEGER NULL,
        resolved_currency TEXT NULL
      );
      CREATE UNIQUE INDEX ledger_investigations_open ON ledger_investigations (transaction_id) WHERE outcome IS NULL;
      CREATE UNIQUE INDEX ledger_investigations_open_entry ON ledger_investigations (entry) WHERE outcome IS NULL;
      CREATE INDEX ledger_investigations_transaction ON ledger_investigations (transaction_id);
      CREATE INDEX ledger_investigations_entry ON ledger_investigations (entry) WHERE entry IS NOT NULL;
      CREATE TABLE ledger_distinct_payments (
        added TEXT NOT NULL REFERENCES ledger_transactions(id),
        other TEXT NOT NULL REFERENCES ledger_transactions(id),
        owner TEXT NOT NULL,
        PRIMARY KEY (added, other)
      ) WITHOUT ROWID;
      ALTER TABLE ledger_statement_matches ADD COLUMN added INTEGER NOT NULL DEFAULT 0 CHECK (added IN (0, 1));
      UPDATE ledger_statement_matches SET added = 1
        WHERE transaction_id IN (SELECT id FROM ledger_transactions WHERE origin = 'statement');
    `,
  },
  {
    // Step 26: a statement can be closed and opened again, and a payment can be left to another bill. A closed one has
    // the state `reconciled`. `ON DELETE CASCADE` also ends the deferrals of a statement that an older version deletes.
    step: 26,
    sql: `
      ALTER TABLE ledger_statements ADD COLUMN closed_at INTEGER NULL;
      ALTER TABLE ledger_statements ADD COLUMN closed_as TEXT NULL CHECK ((closed_as IS NULL) = (closed_at IS NULL));
      ALTER TABLE ledger_statements ADD COLUMN reopened_at INTEGER NULL;
      ALTER TABLE ledger_statements ADD COLUMN reopened_for TEXT NULL CHECK ((reopened_for IS NULL) = (reopened_at IS NULL));
      CREATE INDEX ledger_statements_closed ON ledger_statements (owner) WHERE closed_at IS NOT NULL;
      CREATE TABLE ledger_statement_deferrals (
        statement      TEXT NOT NULL REFERENCES ledger_statements(id) ON DELETE CASCADE,
        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
        owner          TEXT NOT NULL,
        kind           TEXT NOT NULL CHECK (kind IN ('next_bill', 'elsewhere')),
        reason         TEXT NOT NULL,
        deferred_at    INTEGER NOT NULL,
        amount         INTEGER NOT NULL,
        currency       TEXT NOT NULL,
        direction      TEXT NOT NULL,
        date           TEXT NOT NULL,
        account        TEXT NULL,
        card           TEXT NULL,
        PRIMARY KEY (statement, transaction_id)
      ) WITHOUT ROWID;
      CREATE INDEX ledger_statement_deferrals_transaction ON ledger_statement_deferrals (transaction_id);
    `,
  },
];

/**
 * Runs every step above the highest one recorded, in one transaction, then
 * records each applied step. Returns the step numbers applied by this call
 * (empty when the database is current).
 */
export function applySchemaSteps(
  db: Database.Database,
  steps: readonly SchemaStep[] = LEDGER_SCHEMA_STEPS,
  nowMs: number = Date.now(),
): number[] {
  const ordered = [...steps].sort((a, b) => a.step - b.step);
  const apply = db.transaction((): number[] => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ledger_schema_steps (
        step       INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
    `);
    const current = (db.prepare('SELECT MAX(step) AS step FROM ledger_schema_steps').get() as {
      step: number | null;
    }).step ?? 0;
    const applied: number[] = [];
    const record = db.prepare('INSERT INTO ledger_schema_steps (step, applied_at) VALUES (?, ?)');
    for (const step of ordered) {
      if (step.step <= current) continue;
      db.exec(step.sql);
      step.run?.(db);
      record.run(step.step, nowMs);
      applied.push(step.step);
    }
    return applied;
  });
  return apply();
}
