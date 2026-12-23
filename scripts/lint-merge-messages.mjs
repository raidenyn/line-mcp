/* global console, process, URL -- Node globals are not declared for this script */
// Check the messages of the merge commits in a range against the commit policy.
// `commits lint --range` leaves merge commits out, but only the generated
// `Merge ...` subjects are exempt here; `lint --file` applies that exemption.
//
// Usage: node scripts/lint-merge-messages.mjs <base>..<head>
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../.agents/harness/commits/cli.mjs', import.meta.url));

function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.status !== 0) {
    console.error(`lint-merge-messages: git ${args[0]}: ${result.stderr?.trim() || result.error?.message}`);
    process.exit(1);
  }
  return result.stdout;
}

const range = process.argv[2];
if (!range) {
  console.error('usage: node scripts/lint-merge-messages.mjs <base>..<head>');
  process.exit(2);
}

const dir = mkdtempSync(join(tmpdir(), 'merge-messages-'));
let failed = false;
try {
  const file = join(dir, 'message.txt');
  for (const sha of git(['rev-list', '--reverse', '--merges', '--end-of-options', range]).split('\n').filter(Boolean)) {
    writeFileSync(file, git(['show', '-s', '--format=%B', sha]));
    const result = spawnSync('node', [CLI, 'lint', '--file', file], { encoding: 'utf8' });
    if (result.status !== 0) {
      failed = true;
      console.error(`${sha.slice(0, 7)} (merge commit):\n${result.stderr.trim()}`);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
