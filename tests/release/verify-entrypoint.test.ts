import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it, onTestFinished } from 'vitest';
// Plain ESM without declarations: the inner-loop helper is a script, not part
// of the TypeScript build.
import {
  readPending, resolveBase, selectEntries, selectLintTargets, selectPackageSources, selectReaders, selectSmoke, UNIT_PATHS,
} from '../../scripts/verify-changed.mjs';
import { sharedModules } from '../../vitest.config';

type PackageJson = {
  engines?: Record<string, string>;
  scripts: Record<string, string>;
};

type Workflow = {
  on?: unknown;
  jobs: Record<string, { steps?: Array<{ uses?: string; run?: string; with?: Record<string, unknown> }> }>;
};

type GateConfig = {
  'verify-gate': { gates: Record<string, { timeoutSeconds: number; commands: Array<{ id: string; command: string[] }> }> };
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
  smoke: { gate: 'node scripts/verify-changed.mjs --smoke', ci: { smoke: ['pnpm run test:smoke'] } },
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
      [
        CI_COUNTERPARTS.lint.gate, 'pnpm run build', CI_COUNTERPARTS.openspec.gate,
        `vitest run --reporter=dot ${UNIT_PATHS.join(' ')} tests/smoke`,
      ].join(' && '),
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

  it('runs every suite whole in the two CI test scripts, where the gate runs only affected tests', () => {
    // The fast level (`changed`) picks its tests from these folders, `smoke` from tests/smoke.
    expect(scripts['test:unit']).toBe(`vitest run ${UNIT_PATHS.join(' ')}`);
    expect(scripts['test:smoke']).toBe('pnpm run build && vitest run tests/smoke');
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
  it('lints changed JS/TS files', () => {
    expect(selectLintTargets(['packages/a/src/x.ts', 'README.md', 'scripts/tool.mjs', 'tests/new.test.ts', 'notes.md']))
      .toEqual(['packages/a/src/x.ts', 'scripts/tool.mjs', 'tests/new.test.ts']);
  });

  it('takes the files that changed since the last pass from the gate, and none is not the same as no list', () => {
    const dir = mkdtempSync(join(tmpdir(), 'verify-pending-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const list = join(dir, 'pending');
    writeFileSync(list, 'packages/a/src/x.ts\ndocs/a b.md\n');
    expect(readPending(list)).toEqual(['packages/a/src/x.ts', 'docs/a b.md']);
    writeFileSync(list, '');
    expect(readPending(list)).toEqual([]);
    expect(readPending(undefined)).toBeNull();
  });

  it('reaches the packages that load a changed source through dist, also over another package', () => {
    const dependencies = { client: [], cache: ['client'], tools: ['runtime'], runtime: [], server: ['cache', 'tools'] };
    const entries = (...folders: string[]) => folders.map((folder) => `packages/${folder}/dist/index.js`);
    expect(selectEntries(['packages/client/src/a.ts'], dependencies)).toEqual(entries('cache', 'client', 'server'));
    expect(selectEntries(['packages/server/src/a.ts'], dependencies)).toEqual(entries('server'));
    expect(selectEntries(['packages/client/src/a.test.ts', 'docs/a.md'], dependencies)).toEqual([]);
  });

  it('runs the tests that read a changed file from disk', () => {
    const complexity = 'tests/release/complexity.test.ts';
    expect(selectReaders(['openspec/changes/x/tasks.md'], [])).toEqual({ run: ['tests/release/openspec-tasks.test.ts'], skip: [complexity] });
    expect(selectReaders(['packages/server/docs/guide/overview.md'], []).run).toContain('packages/server/src/skills.test.ts');
    expect(selectReaders(['packages/line-client/assets/ltsm/provenance.json'], []).run).toContain('packages');
    // The sweep for old commands reads every file of the repository.
    for (const file of ['packages/a/src/x.ts', 'packages/a/docs/x.md']) {
      expect(selectReaders([file], []).run).toContain('tests/release/npm-sweep.test.ts');
    }
    // A file that no line names.
    expect(selectReaders(['some/new.file'], []).run).toEqual(['tests/architecture', 'tests/harness', 'tests/release']);
    // The slow complexity test runs only for what it reads.
    expect(selectReaders(['packages/a/src/x.ts'], ['packages/a/src/y.ts']).skip).toEqual([complexity]);
    const { run, skip } = selectReaders(['biome.json'], []);
    expect(run).toContain(complexity);
    expect(skip).toEqual([]);
    expect(selectReaders(['packages/a/src/x.ts'], ['packages/a/src/x.ts'])).toMatchObject({
      run: expect.arrayContaining(['tests/release/complexity-limits.test.ts']) as string[], skip: [complexity],
    });
  });

  it('names only tests that exist', () => {
    const { run } = selectReaders(['openspec/changes/a', 'packages/a/src/a.ts', 'packages/a/docs/a.md', 'packages/a/a', 'a', 'biome.json', 'x'], ['x']);
    expect(run.filter((path: string) => !existsSync(path))).toEqual([]);
  });

  it('runs the smoke tests for what goes into a server, and a changed smoke test alone', () => {
    for (const file of ['packages/a/src/x.ts', 'packages/a/docs/a.md', 'pnpm-lock.yaml', 'tests/support/x.ts', 'tsconfig.base.json']) {
      expect(selectSmoke([file]), file).toEqual(['tests/smoke']);
    }
    expect(selectSmoke(['tests/smoke/a.test.ts', 'packages/a/src/x.test.ts', 'docs/a.md'])).toEqual(['tests/smoke/a.test.ts']);
    expect(selectSmoke(['AGENTS.md', 'openspec/changes/x/tasks.md'])).toEqual([]);
  });

  it('keeps the fast level within a minute', () => {
    const { gates } = (JSON.parse(readFileSync('.agents/harness.json', 'utf8')) as GateConfig)['verify-gate'];
    // Over the limit, make the affected tests cheaper; do not raise it.
    expect(gates['turn-end'].timeoutSeconds).toBeLessThanOrEqual(60);
  });

  it('leaves the named files out of both groups and isolates a file that replaces a module', () => {
    const [shared, own] = sharedModules(['tests/smoke/**']).map(({ test }) => test);
    for (const group of [shared, own]) expect(group.exclude).toContain('tests/smoke/**');
    expect(shared.isolate).toBe(false);
    expect(own).not.toHaveProperty('isolate');
    const mocking = 'packages/bank-mcp/src/template-store.test.ts';
    expect(own.include).toContain(mocking);
    expect(shared.exclude).toEqual(expect.arrayContaining(own.include));
  });

  it('tells package sources from tests and scripts', () => {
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
