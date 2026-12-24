import * as fs from 'fs';
import * as path from 'path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

// docs/guide sits alongside dist/ as a sibling of package.json (not inside
// src/, so it needs no compile step) — `__dirname` resolves the same way
// whether this file is running via ts-node from src/ or as compiled dist/.
const DOCS_DIR = path.join(__dirname, '..', 'docs', 'guide');

async function readGuideFile(relPath: string, uri: string) {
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
  { name: 'manage_accounts', description: 'When to use manage_accounts, source setup, accounts and cards, base currency set once, timezone inheritance, write keys' },
  { name: 'manage_categories', description: 'When to use manage_categories, category and tag names, the built-in internal transfer, categories and tags in use, write keys' },
  { name: 'manage_merchants', description: 'When to use manage_merchants, patterns for merchant codes, automatic and suggested categories, merchants in use, write keys' },
  { name: 'list_transactions', description: 'When to use list_transactions, the filter fields, periods, the summary by category, ack_token, paging with next_cursor, raw text' },
  { name: 'analyze_transactions', description: 'When to use analyze_transactions, the breakdowns, shares, the group limit, overlapping tags, what is left out, the rows behind a figure' },
  { name: 'classify_transactions', description: 'When to use classify_transactions, the daily report, the owner answers, category and refunded mark, acknowledging shown pages, changing an answer, tags by id or by filter, write keys' },
];

/** Registers the bank overview (optional) plus the nine bank tool guides. */
export function registerBankResources(server: McpServer, options: RegisterBankResourcesOptions = {}): void {
  const { includeOverview = true } = options;

  if (includeOverview) {
    server.registerResource(
      'guide-overview',
      'line://guide',
      { description: 'Usage overview: workflow map, tool index, key facts about caching and auth', mimeType: 'text/markdown' },
      (_uri) => readGuideFile('overview.md', 'line://guide'),
    );
  }

  for (const { name, description } of TOOL_GUIDES) {
    server.registerResource(
      `guide-${name}`,
      `line://guide/tools/${name}`,
      { description, mimeType: 'text/markdown' },
      (_uri) => readGuideFile(`tools/${name}.md`, `line://guide/tools/${name}`),
    );
  }
}
