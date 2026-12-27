// The finished ledger schema for tests. Test-only; production code never imports it.
import Database from 'better-sqlite3';
import { LEDGER_SCHEMA_STEPS, applySchemaSteps, type SchemaStep } from './schema';

/** One step that creates what all of `LEDGER_SCHEMA_STEPS` lead to, for `LedgerStoreOptions.steps`. */
function finishedSchema(): SchemaStep[] {
  const db = new Database(':memory:');
  try {
    applySchemaSteps(db);
    const created = db.prepare(`
      SELECT sql FROM sqlite_master
      WHERE sql IS NOT NULL AND name <> 'ledger_schema_steps' AND name NOT LIKE 'sqlite_%' ORDER BY rowid
    `).pluck().all();
    return [{ step: Math.max(...LEDGER_SCHEMA_STEPS.map(({ step }) => step)), sql: created.join(';\n') }];
  } finally {
    db.close();
  }
}

/** Going through every step for each test takes longer than most tests do. */
export const FINISHED_SCHEMA = finishedSchema();
