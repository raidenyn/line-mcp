import type Database from 'better-sqlite3';
import { closeSync, existsSync, fchmodSync, openSync, renameSync, rmSync, statSync } from 'fs';
import type { SchemaStep } from './schema';

/** The first step that the ledger has not run; null when there is none, and for a ledger that has run none yet. */
function firstPending(db: Database.Database, steps: readonly SchemaStep[]): number | null {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ledger_schema_steps'").get();
  if (!table) return null;
  const current = db.prepare('SELECT MAX(step) FROM ledger_schema_steps').pluck().get() as number | null;
  if (current === null) return null;
  const pending = steps.map((step) => step.step).filter((step) => step > current);
  return pending.length > 0 ? Math.min(...pending) : null;
}

/** `name`, or `name.2`, `name.3` and so on: a copy is never overwritten. */
function freeName(name: string): string {
  let free = name;
  for (let n = 2; existsSync(free); n += 1) free = `${name}.${n}`;
  return free;
}

/** `VACUUM INTO` accepts an empty file, so it is made first: the copy is never readable by more people than the ledger. */
function createEmpty(path: string, mode: number): void {
  const file = openSync(path, 'wx', mode);
  try {
    fchmodSync(file, mode);
  } finally {
    closeSync(file);
  }
}

/**
 * Copies a ledger that has a schema step to run, so that it can be put back. Returns the name of the copy, or null
 * when none is needed. The copy is written under a temporary name, so a file with its final name is whole.
 */
export function copyBeforeSteps(db: Database.Database, dbPath: string, steps: readonly SchemaStep[]): string | null {
  if (dbPath === ':memory:') return null;
  const step = firstPending(db, steps);
  if (step === null) return null;
  const name = freeName(`${dbPath}.before-step-${step}`);
  const temporary = `${dbPath}.before-step.tmp`;
  rmSync(temporary, { force: true });
  try {
    createEmpty(temporary, statSync(dbPath).mode & 0o777);
    db.prepare('VACUUM INTO ?').run(temporary);
    renameSync(temporary, name);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  return name;
}
