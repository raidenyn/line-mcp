import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

type Step = {
  env?: Record<string, string>;
  if?: string;
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
};

const workflow = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
  jobs: Record<string, { steps: Step[] }>;
};

describe('CI commit policy job', () => {
  const steps = workflow.jobs['commit-policy']?.steps ?? [];

  it('checks out complete PR-head history', () => {
    const checkout = steps.find((step) => step.uses === 'actions/checkout@v7');
    expect(checkout?.with).toMatchObject({
      'fetch-depth': 0,
      ref: '${{ github.event.pull_request.head.sha || github.sha }}',
    });
  });

  it('runs the copied checker on the Node version it needs', () => {
    expect(steps.some((step) => step.uses === 'actions/setup-node@v7')).toBe(true);
    for (const step of steps.filter((candidate) => candidate.name?.startsWith('Validate'))) {
      expect(step.run, step.name).toContain('node .agents/harness/commits/cli.mjs lint');
    }
  });

  it('validates PR commits and the squash title', () => {
    const range = steps.find((step) => step.name === 'Validate PR commits');
    expect(range?.env).toEqual({
      BASE_SHA: '${{ github.event.pull_request.base.sha }}',
      HEAD_SHA: '${{ github.event.pull_request.head.sha }}',
    });
    expect(range?.run).toContain('--range "$BASE_SHA..$HEAD_SHA"');
    expect(range?.run).toContain('lint-merge-messages.mjs "$BASE_SHA..$HEAD_SHA"');
    expect(steps.find((step) => step.name === 'Validate pushed commits')?.run)
      .toContain('lint-merge-messages.mjs "$BEFORE_SHA..$GITHUB_SHA"');
    const title = steps.find((step) => step.name === 'Validate PR title');
    expect(title?.env?.PR_TITLE).toBe('${{ github.event.pull_request.title }}');
    expect(title?.run).toContain('--title "$PR_TITLE"');
  });

  it('handles normal and all-zero push ranges separately', () => {
    expect(steps.find((step) => step.name === 'Validate pushed commits')?.if)
      .toContain("github.event.before != '0000000000000000000000000000000000000000'");
    expect(steps.find((step) => step.name === 'Validate initial pushed commit')?.if)
      .toContain("github.event.before == '0000000000000000000000000000000000000000'");
  });
});
