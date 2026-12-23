import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
// The copied rule engine is plain ESM without declarations.
import { maskCommand } from '../../.agents/harness/rule-engine/lib/mask.mjs';
import { parseRule } from '../../.agents/harness/rule-engine/lib/rules.mjs';

const NPM = ['np', 'm'].join('');

interface PermissionSettings {
  enabledPlugins?: Record<string, boolean>;
  permissions?: {
    allow?: string[];
    ask?: string[];
    deny?: string[];
  };
}

const settings = JSON.parse(
  readFileSync('.claude/settings.json', 'utf8'),
) as PermissionSettings;

describe('agent permission policy', () => {
  it('keeps enabled plugins and declares no ask or deny rules', () => {
    expect(settings.enabledPlugins).toBeDefined();
    expect(settings.permissions?.allow?.length ?? 0).toBeGreaterThan(0);
    expect(settings.permissions?.ask).toBeUndefined();
    expect(settings.permissions?.deny).toBeUndefined();
  });

  it('allow-lists the pnpm forms of the safe commands, never a broad vitest run', () => {
    const allow = settings.permissions?.allow ?? [];
    expect(allow).not.toContain('Bash(pnpm exec vitest run *)');
    expect(allow).not.toContain('Bash(npx vitest run *)');
    expect(allow.some(rule => rule.includes('e2e'))).toBe(false);
    expect(allow).toEqual(
      expect.arrayContaining([
        'Bash(pnpm exec vitest run packages*)',
        'Bash(pnpm exec vitest run tests/architecture*)',
        'Bash(pnpm exec vitest run tests/release*)',
        'Bash(pnpm exec vitest run tests/smoke*)',
        'Bash(pnpm exec vitest run tests/artifacts*)',
        'Bash(pnpm exec vitest run tests/docker*)',
        'Bash(pnpm run lint*)',
        'Bash(pnpm run build*)',
        'Bash(pnpm run test:unit*)',
        'Bash(pnpm run test:smoke*)',
        'Bash(pnpm run verify*)',
        'Bash(pnpm exec eslint *)',
      ]),
    );
  });

  it('does not track personal settings overrides', () => {
    const tracked = execFileSync(
      'git',
      ['ls-files', '--', '.claude/settings.local.json'],
      { encoding: 'utf8' },
    );
    expect(tracked.trim()).toBe('');
  });
});

describe('secret scanning', () => {
  it('scans the changed commits in the CI check job', () => {
    const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
    // Read-only token; no workflow-level write permissions.
    expect(ci).toContain('permissions:\n  contents: read');
    // Pinned binary with a pinned digest, checked against the digest itself
    // rather than a checksum file from the same release.
    expect(ci).toContain('GITLEAKS_VERSION: 8.30.1');
    expect(ci).toContain(
      'GITLEAKS_SHA256: 551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
    );
    expect(ci).toContain('sha256sum -c -');
    // Range selection: fail when the base is missing, scan one commit on an
    // initial push, and use the current `git` subcommand.
    expect(ci).toContain('fetch-depth: 0');
    expect(ci).toContain('git cat-file -e');
    expect(ci).toContain('log_opts="-1 ${head_sha}"');
    expect(ci).toContain('"$RUNNER_TEMP/gitleaks" git');
    expect(ci).toContain('--log-opts="$log_opts"');
  });

  it('scans staged changes before commit and skips without gitleaks', () => {
    const hook = readFileSync('.githooks/pre-commit', 'utf8');
    expect(hook).toContain('command -v gitleaks');
    expect(hook).toContain('gitleaks git --staged --pre-commit --redact');
  });

  it('exits 0 with a warning when gitleaks is not installed', () => {
    const result = spawnSync('/bin/sh', ['.githooks/pre-commit'], {
      env: { ...process.env, PATH: '/nonexistent' },
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain(
      'gitleaks not installed; skipping staged secret scan',
    );
  });

  it('extends the default rules and allowlists only the known test line', () => {
    const config = readFileSync('.gitleaks.toml', 'utf8');
    expect(config).toContain('[extend]');
    expect(config).toContain('useDefault = true');
    expect(config).toContain('condition = "AND"');
    expect(config).toContain('regexTarget = "line"');
    expect(config).toContain('packages/mcp-runtime/src/token-codec');
  });
});

describe('agent harness', () => {
  const TOOLS = ['hook-runtime', 'verify-gate', 'rule-engine', 'hooked-rules', 'commits', 'instruction-files'];

  it('checks every copied agent harness tool in the CI check job, after the install', () => {
    const lock = JSON.parse(readFileSync('.agents/harness/lock.json', 'utf8')) as { tools: Record<string, unknown> };
    expect(Object.keys(lock.tools).sort()).toEqual([...TOOLS].sort());
    const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
      jobs: Record<string, { steps: Array<{ run?: string }> }>;
    };
    const steps = ci.jobs.check.steps.map((step) => step.run ?? '');
    const install = steps.indexOf('pnpm install --frozen-lockfile');
    expect(install).toBeGreaterThanOrEqual(0);
    const after = steps.slice(install).join('\n');
    for (const command of [...TOOLS.map((tool) => `${tool}/cli.mjs check`), 'instruction-files/cli.mjs lint', 'rule-engine/cli.mjs pointers --check']) {
      expect(after, command).toContain(`node .agents/harness/${command}`);
    }
  });

  it('runs the fast rung at turn end and the pre-PR checks as the full level', () => {
    const gate = JSON.parse(readFileSync('.agents/harness.json', 'utf8'))['verify-gate'];
    expect(gate.command).toBeUndefined();
    expect(gate.gates['turn-end'].commands.map((entry: { command: string[] }) => entry.command)).toEqual([
      ['node', 'scripts/verify-changed.mjs'],
    ]);
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
    const full = gate.gates['task-end'].commands.map((entry: { command: string[] }) => entry.command.join(' ')).join('\n')
      .replace('pnpm run verify:tests', scripts['verify:tests']);
    for (const part of ['pnpm run lint', 'pnpm run build', 'openspec validate --all --strict', 'packages', 'tests/architecture', 'tests/release', 'tests/harness', 'tests/smoke']) {
      expect(full).toContain(part);
    }
  });

  it('gates push and pull requests, and protects the LTSM assets', () => {
    const { rules } = JSON.parse(readFileSync('.agents/harness.json', 'utf8'))['rule-engine'];
    expect(rules).toEqual(expect.arrayContaining(['commit-types', 'push-verified', 'search-first', 'harness-read-only']));
    expect(readFileSync('.agents/hooked-rules/repo-pr-verified.md', 'utf8')).toContain('requires: ["verify-task-end-pass"]');
    expect(readFileSync('.agents/hooked-rules/repo-protected-paths.md', 'utf8')).toContain('"packages/line-client/assets/ltsm/"');
  });

  it('names exactly the allowed commit types in the delivered rule', () => {
    const { types } = JSON.parse(readFileSync('.agents/harness.json', 'utf8')).commits as { types: string[] };
    const line = /^- Allowed types: (.*)\.$/m.exec(readFileSync('.agents/hooked-rules/commit-types.md', 'utf8'));
    expect(line?.[1].split(', ').map((type) => type.replaceAll('`', ''))).toEqual(types);
  });

  // The engine tests a rule's patterns against the masked command.
  function gated(rule: string, command: string): boolean {
    const { gates } = parseRule(rule, readFileSync(`.agents/hooked-rules/${rule}`, 'utf8')) as { gates: Array<string | { source: string }> };
    const masked = maskCommand(command) as string;
    return gates.some((gate) => new RegExp(typeof gate === 'string' ? gate : gate.source, 'u').test(masked));
  }

  it.each([
    ['repo-pr-verified.md', 'gh pr create --draft'],
    ['repo-pr-verified.md', 'cd x && gh pr new'],
    ['repo-pr-verified.md', 'gh -R o/r pr create'],
    ['repo-pr-verified.md', 'gh pr -R o/r create'],
    ['commit-types.md', 'git commit -m x'],
    ['commit-types.md', 'gh --repo=o/r pr edit 5'],
    ['repo-no-publish.md', `${NPM} publish`],
    ['repo-no-publish.md', 'pnpm --filter @raidenyn/line-client publish --access public'],
    ['repo-no-publish.md', 'pnpm -r publish; ls'],
    ['repo-no-publish.md', 'corepack pnpm publish'],
    ['repo-no-publish.md', `corepack ${NPM}@11 publish`],
  ])('%s gates: %s', (rule, command) => {
    expect(gated(rule, command)).toBe(true);
  });

  it.each([
    ['repo-pr-verified.md', 'gh pr view 5'],
    ['repo-pr-verified.md', 'echo "gh pr create"'],
    ['commit-types.md', 'gh pr list'],
    ['repo-no-publish.md', 'pnpm run publish:docs'],
    ['repo-no-publish.md', `${NPM} help publish`],
    ['repo-no-publish.md', 'pnpm exec vitest run publish'],
    ['repo-no-publish.md', 'pnpm run release:plan > publish.log'],
    ['repo-no-publish.md', 'git log --grep publish'],
  ])('%s leaves alone: %s', (rule, command) => {
    expect(gated(rule, command)).toBe(false);
  });
});
