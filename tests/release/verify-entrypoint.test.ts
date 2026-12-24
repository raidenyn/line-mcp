import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
// Plain ESM without declarations: the inner-loop helper is a script, not part
// of the TypeScript build.
import {
  hasChangedFiles, resolveBase, selectLintTargets, selectPackageSources, UNIT_PATHS,
} from '../../scripts/verify-changed.mjs';

type PackageJson = {
  engines?: Record<string, string>;
  scripts: Record<string, string>;
};

type Workflow = {
  on?: unknown;
  jobs: Record<string, { steps?: Array<{ uses?: string; run?: string; with?: Record<string, unknown> }> }>;
};

type GateConfig = {
  'verify-gate': { gates: Record<string, { commands: Array<{ id: string; command: string[] }> }> };
};

// What CI runs for each command of the pre-PR gate. `check` and `smoke` are required checks of
// `main`; they run in parallel, so CI does not call the gate itself. The rule
// repo-auto-merge.md calls them the gate, so nothing may be missing here.
const CI_COUNTERPARTS: Record<string, { gate: string; ci: Record<string, string[]> }> = {
  changed: {
    gate: 'node scripts/verify-changed.mjs',
    ci: { check: ['pnpm run lint', 'pnpm run build', 'pnpm run test:unit'] },
  },
  complexity: { gate: 'node scripts/complexity.mjs --check', ci: { check: ['pnpm run lint'] } },
  lint: { gate: 'pnpm run lint', ci: { check: ['pnpm run lint'] } },
  openspec: {
    gate: 'pnpm exec openspec validate --all --strict',
    ci: { check: ['pnpm exec openspec validate --all --strict'] },
  },
  instructions: {
    gate: 'node .agents/harness/instruction-files/cli.mjs lint',
    ci: { check: ['node .agents/harness/instruction-files/cli.mjs lint'] },
  },
  rules: {
    gate: 'node .agents/harness/rule-engine/cli.mjs pointers --check',
    ci: { check: ['node .agents/harness/rule-engine/cli.mjs pointers --check'] },
  },
  tests: {
    gate: 'pnpm run verify:tests',
    ci: { check: ['pnpm run build', 'pnpm run test:unit'], smoke: ['pnpm run test:smoke'] },
  },
};
// The part of `verify:all` beyond the gate, by required check.
const VERIFY_ALL_CI: Record<string, string[]> = {
  docker: [
    'docker build --target server -t line-mcp-server:test .',
    'docker build --target line-mcp -t line-mcp-standalone:test .',
    'pnpm exec vitest run tests/docker/docker-smoke.test.ts',
  ],
  'pack-line-client': ['pnpm exec vitest run tests/artifacts/line-client-pack.test.ts'],
};

const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as PackageJson;
const scripts = packageJson.scripts;

describe('verification entrypoints', () => {
  it('runs lint, exactly one build, and the in-process suites in verify', () => {
    expect(scripts.verify).toContain('pnpm run lint');
    expect(scripts.verify.match(/pnpm run build/g)).toHaveLength(1);
    // The single build must go through the package script, not an inline second one.
    expect(scripts.verify).not.toContain('tsc -b');
    // #118 made strict OpenSpec validation part of the pre-PR gate.
    expect(scripts.verify).toContain('pnpm exec openspec validate --all --strict');

    const tests = scripts.verify.slice(scripts.verify.indexOf('vitest run'));
    expect(tests).toContain('--reporter=dot');
    for (const path of ['packages', 'tests/architecture', 'tests/release', 'tests/harness', 'tests/smoke']) {
      expect(tests).toContain(path);
    }

    // test:smoke builds again; verify must run the suites directly.
    expect(scripts.verify).not.toContain('test:smoke');
    expect(scripts.verify).not.toContain('test:unit');
  });

  it('adds the docker and packaging rungs only in verify:all', () => {
    expect(scripts['verify:all']).toContain('pnpm run verify');
    // The smoke test skips itself without a daemon, so the rung must build first.
    expect(scripts['verify:all']).toContain('docker build --target server');
    expect(scripts['verify:all']).toContain('docker build --target line-mcp');
    expect(scripts['verify:all']).toContain('tests/docker/docker-smoke.test.ts');
    expect(scripts['verify:all']).toContain('tests/artifacts/line-client-pack.test.ts');
    expect(scripts['verify:all'].match(/--reporter=dot/g)).toHaveLength(2);
  });

  it('keeps the changed-file logic in a script, not a shell one-liner', () => {
    expect(scripts['verify:changed']).toBe('node scripts/verify-changed.mjs');
    expect(existsSync('scripts/verify-changed.mjs')).toBe(true);
    expect(readFileSync('scripts/verify-changed.mjs', 'utf8')).not.toMatch(/\bnpx\b/);
  });

  it('builds once before the smoke suite', () => {
    expect(scripts['test:smoke']).toBe('pnpm run build && vitest run tests/smoke');
  });

  it('pins Node 24 for local and CI installs', () => {
    expect(readFileSync('.nvmrc', 'utf8').trim()).toBe('24');
    expect(packageJson.engines).toEqual({ node: '>=24 <25' });

    for (const file of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
      const workflow = parse(readFileSync(file, 'utf8')) as Workflow;
      const setupSteps = Object.values(workflow.jobs)
        .flatMap((job) => job.steps ?? [])
        .filter((step) => step.uses?.startsWith('actions/setup-node'));

      expect(setupSteps.length, file).toBeGreaterThan(0);
      for (const step of setupSteps) {
        expect(step.with?.['node-version-file'], file).toBe('.nvmrc');
        expect(step.with?.['node-version'], file).toBeUndefined();
      }
    }
  });

  it('has a CI counterpart for every command of the gate', () => {
    const harness = JSON.parse(readFileSync('.agents/harness.json', 'utf8')) as GateConfig;
    const commands = Object.values(harness['verify-gate'].gates).flatMap((gate) => gate.commands);
    // A new or changed gate command fails here until CI runs it too.
    expect(Object.fromEntries(commands.map(({ id, command }) => [id, command.join(' ')]))).toEqual(
      Object.fromEntries(Object.entries(CI_COUNTERPARTS).map(([id, { gate }]) => [id, gate])),
    );
    // CI and the gate reach the complexity check through `lint`.
    expect(scripts.lint).toBe(`eslint . && ${CI_COUNTERPARTS.complexity.gate}`);
    // `verify`, and so `verify:all`, holds nothing beyond the gate.
    expect(scripts.verify).toBe(
      [CI_COUNTERPARTS.lint.gate, 'pnpm run build', CI_COUNTERPARTS.openspec.gate, scripts['verify:tests'].replace('pnpm run build && ', '')].join(' && '),
    );
    expect(scripts['verify:all'].replaceAll('--reporter=dot ', '').split(' && ')).toEqual([
      'pnpm run verify',
      ...Object.values(VERIFY_ALL_CI).flat(),
    ]);
  });

  it('runs those counterparts in CI jobs that cannot be skipped', () => {
    const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as Workflow;
    expect(ci.on).toEqual({ pull_request: { branches: ['main'] }, push: { branches: ['main'] } });

    for (const jobs of [...Object.values(CI_COUNTERPARTS).map(({ ci: gateJobs }) => gateJobs), VERIFY_ALL_CI]) {
      for (const [id, commands] of Object.entries(jobs)) {
        // The ruleset of `main` knows the check by the job id; `name` or a matrix would rename
        // it, and a skipped job would count as passed.
        expect(Object.keys(ci.jobs[id]).sort(), id).toEqual(['runs-on', 'steps']);
        const lines = (ci.jobs[id].steps ?? [])
          .filter((step) => !('if' in step) && !('continue-on-error' in step))
          .flatMap((step) => (step.run ?? '').split('\n'))
          .map((line) => line.trim());
        expect(lines, id).toEqual(expect.arrayContaining(commands));
      }
    }
  });

  it('delivers those checks as the enforced form of the gates', () => {
    // The ship flow arms auto-merge only when `main` enforces every documented check.
    const rule = readFileSync('.agents/hooked-rules/repo-auto-merge.md', 'utf8');
    const jobs = [...new Set(Object.values(CI_COUNTERPARTS).flatMap(({ ci }) => Object.keys(ci)))];
    expect(rule).toContain(`\`./verify task-end\` is the required checks ${jobs.map((id) => `\`${id}\``).join(' and ')}.`);
    expect(rule).toContain(
      `\`pnpm run verify:all\` is those two with ${Object.keys(VERIFY_ALL_CI).map((id) => `\`${id}\``).join(' and ')}.`,
    );
  });

  it('splits the suites of the gate between the two CI test scripts', () => {
    const paths = (script: string, prefix: string) => {
      expect(script.startsWith(prefix), script).toBe(true);
      return script.slice(prefix.length).split(' ');
    };
    // The fast level (`changed`) picks its tests from these folders.
    expect(paths(scripts['test:unit'], 'vitest run ')).toEqual(UNIT_PATHS);
    expect(
      [
        ...paths(scripts['test:unit'], 'vitest run '),
        ...paths(scripts['test:smoke'], 'pnpm run build && vitest run '),
      ].sort(),
    ).toEqual(paths(scripts['verify:tests'], 'pnpm run build && vitest run --reporter=dot ').sort());
  });

  it('documents the verification ladder and its measured rungs', () => {
    const guide = readFileSync('AGENTS.md', 'utf8');
    expect(guide).toContain('Verification ladder');
    expect(guide).toMatch(/pnpm run verify(?![:\w])/);
    for (const command of ['pnpm install', 'pnpm run verify:changed', 'pnpm run verify:all', 'pnpm run test:e2e']) {
      expect(guide).toContain(command);
    }
    expect(guide).toContain('Measured');
  });
});

describe('verify:changed selection', () => {
  it('lints changed JS/TS files, including untracked ones, once each', () => {
    expect(
      selectLintTargets(
        'packages/a/src/x.ts\0README.md\0packages/a/src/x.ts\0',
        'scripts/tool.mjs\0tests/new.test.ts\0notes.md\0',
      ),
    ).toEqual(['packages/a/src/x.ts', 'scripts/tool.mjs', 'tests/new.test.ts']);
  });

  it('returns no targets when nothing changed', () => {
    expect(selectLintTargets('', '\0')).toEqual([]);
  });

  it('distinguishes an empty diff from a changed file', () => {
    expect(hasChangedFiles('', '')).toBe(false);
    expect(hasChangedFiles('\0', '\0')).toBe(false);
    expect(hasChangedFiles('README.md\0', '')).toBe(true);
  });

  it('rebuilds dist only for changed package sources, not tests or scripts', () => {
    expect(
      selectPackageSources([
        'packages/line-client/src/client.ts',
        'packages/line-client/src/client.test.ts',
        'packages/line-client/src/x.mock.test.ts',
        'scripts/tool.mjs',
        'tests/support/helper.ts',
      ]),
    ).toEqual(['packages/line-client/src/client.ts']);
  });

  it('resolves origin/main first and falls back to HEAD with a warning flag', () => {
    expect(
      resolveBase((args: string[]) =>
        args[0] === 'merge-base' && args[1] === 'origin/main' ? 'abc\n' : null,
      ),
    ).toEqual({ base: 'abc', ref: 'origin/main', fallback: false });

    expect(
      resolveBase((args: string[]) => (args[0] === 'rev-parse' ? 'def\n' : null)),
    ).toEqual({ base: 'def', ref: 'HEAD', fallback: true });

    expect(resolveBase(() => null)).toBeNull();
  });
});
