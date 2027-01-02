import * as fs from 'fs';
import * as path from 'path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

// docs/ sits alongside dist/ as a sibling of package.json (not inside
// src/, so it needs no compile step) — `__dirname` resolves the same way
// whether this file is running via ts-node from src/ or as compiled dist/.
const DOCS_DIR = path.join(__dirname, '..', 'docs');

async function readDocsFile(relPath: string, uri: string) {
  try {
    const text = await fs.promises.readFile(path.join(DOCS_DIR, relPath), 'utf8');
    return { contents: [{ uri, mimeType: 'text/markdown' as const, text }] };
  } catch {
    return { contents: [{ uri, mimeType: 'text/markdown' as const, text: `Guide file not found: ${relPath}` }] };
  }
}

export interface RegisterBankResourcesOptions {
  /**
   * Register the overview at the shared `line://guide` URI. Defaults to true.
   * The composed server (which already registers the combined messenger
   * overview at that same URI via registerLineResources) passes `false` here
   * so bank registration stays additive rather than fighting over which
   * overview wins the shared URI.
   */
  includeOverview?: boolean;
}

const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
  { name: 'sample_messages', description: 'When to use sample_messages, since/until params, role before template writing' },
  { name: 'manage_templates', description: 'When to use manage_templates, capture group requirements, time-bounded templates' },
  { name: 'ledger_status', description: 'When to use ledger_status, the setup_required answer, the owner settings and source list' },
  { name: 'ledger_health', description: 'When to use ledger_health, the read-only check for scripts, what its times mean, check_line_auth, the Hermes commands' },
  { name: 'manage_accounts', description: 'When to use manage_accounts, source setup, accounts and cards, accounts without LINE, base currency set once, timezone inheritance, write keys' },
  { name: 'manage_categories', description: 'When to use manage_categories, category and tag names, the built-in internal transfer, categories and tags in use, write keys' },
  { name: 'manage_merchants', description: 'When to use manage_merchants, patterns for merchant codes, automatic and suggested categories, merchants in use, write keys' },
  { name: 'list_transactions', description: 'When to use list_transactions, the filter fields, periods, the summary by category, ack_token, paging with next_cursor, raw text' },
  { name: 'add_transactions', description: 'When to use add_transactions, payments the owner reports, missing entries of a saved statement and entries added at the owner\'s word, their fields and refusals, retries, undo' },
  { name: 'adjust_transactions', description: 'When to use adjust_transactions, hiding and restoring a payment or an alert that is none, accepting a changed message, correcting the amount or day of a payment, assigning a transaction to a card, reverting a purchase date, pairing a purchase with its full refund, settling a linked purchase at the billed amount, adopting the original amount of its bill, the revision, the refusals, undo' },
  { name: 'reconcile_transactions', description: 'When to use reconcile_transactions, the fields of a statement, balances and sections, problems, saving, correcting a draft, overlaps, comparing with the ledger, accepting a newer bill, linking and unlinking entries, investigating a differing amount and resolving it, which linked purchases can be settled, closing a statement and when it opens again, deferring a payment to another bill, what is never sent' },
  { name: 'analyze_transactions', description: 'When to use analyze_transactions, the breakdowns, shares, the group limit, overlapping tags, what is left out, the rows behind a figure' },
  { name: 'classify_transactions', description: 'When to use classify_transactions, the daily report, the owner answers, category and refunded mark, acknowledging shown pages, changing an answer, tags by id or by filter, comments, write keys' },
];

/**
 * Each has its text in docs/skills/<name>.md and a row in docs/skills/index.md, but `expense-ledger`: that is the file
 * an agent installs (skill-offer.ts), which only leads to the index and so is not in it.
 */
const SKILLS: ReadonlyArray<{ name: string; description: string }> = [
  { name: 'period-report', description: 'How to answer the weekly report and every question about a period: which call to make, how to word the report, the rows behind a figure' },
  { name: 'daily-report', description: 'How to run the daily report and review: reading what needs review, what to show and ask, storing everything in one call, a refused write, the final list' },
  { name: 'identify-merchant', description: 'How to identify a payment without a known merchant: what a web search may contain, what to ask the owner, what to store and with which pattern' },
  { name: 'record-payment', description: 'How to add a payment that no bank message reports: looking for it first, what to ask, its category, undoing it' },
  { name: 'save-statement', description: 'How to review a bank statement the owner gives: what is never sent, its cards, credits and missing years, saving it, comparing, linking and adding, refunds, leaving a payment to another bill, closing the bill, the report of what is left, going on later, replacing and deleting it' },
  { name: 'on-board-owner', description: 'How to set the ledger up with the owner: what to ask first, importing older history, templates, merchants and accounts, the first review, going on later' },
  { name: 'expense-ledger', description: 'The SKILL.md to install, once the owner said yes: a small skill that finds the other skills in later sessions' },
];

/** Registers the bank overview (optional), the thirteen bank tool guides, and the skills with their index. */
export function registerBankResources(server: McpServer, options: RegisterBankResourcesOptions = {}): void {
  const { includeOverview = true } = options;

  if (includeOverview) {
    server.registerResource(
      'guide-overview',
      'line://guide',
      { description: 'Usage overview: workflow map, tool index, key facts about caching and auth', mimeType: 'text/markdown' },
      (_uri) => readDocsFile('guide/overview.md', 'line://guide'),
    );
  }

  for (const { name, description } of TOOL_GUIDES) {
    server.registerResource(
      `guide-${name}`,
      `line://guide/tools/${name}`,
      { description, mimeType: 'text/markdown' },
      (_uri) => readDocsFile(`guide/tools/${name}.md`, `line://guide/tools/${name}`),
    );
  }

  server.registerResource(
    'skills',
    'line://skills',
    { description: 'Index of the skills: how to do a job for the owner with these tools. Read it before a report or a question about spending', mimeType: 'text/markdown' },
    (_uri) => readDocsFile('skills/index.md', 'line://skills'),
  );
  for (const { name, description } of SKILLS) {
    server.registerResource(
      `skill-${name}`,
      `line://skills/${name}`,
      { description, mimeType: 'text/markdown' },
      (_uri) => readDocsFile(`skills/${name}.md`, `line://skills/${name}`),
    );
  }
}
