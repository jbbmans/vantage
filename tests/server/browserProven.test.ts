/**
 * What CI decides on a push to main: whether the pull request's own browser run already tested the files now on main.
 * Render releases main once its checks pass, so a wrong "yes" would release code no browser test has seen. The step's
 * script is taken from the workflow and run as it stands there, with a stand-in for `gh` that answers from a table, so
 * this test needs bash on PATH, as the hosted runner has. The proof compares the files of the pull request's last
 * commit with main's, so it holds only while that run tests those very files: the last test here keeps it so.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const WORKFLOW = readFileSync(resolve(import.meta.dirname, '../../.github/workflows/ci.yml'), 'utf8');

/** The script under the step's `run: |`, without the indentation YAML takes off. */
function lookScript(): string {
  const step = WORKFLOW.slice(WORKFLOW.indexOf('- id: look'));
  const [, indent, body] = /\n( +)run: \|\n((?:\1 {2}.*\n|\n)+)/.exec(step)!;
  return body.split('\n').map((line) => line.slice(indent.length + 2)).join('\n');
}

interface Answers { head?: string; passed?: number; trees?: Record<string, string> }

function decide({ head = '', passed = 0, trees = {} }: Answers): string {
  const dir = mkdtempSync(join(tmpdir(), 'vantage-ci-'));
  try {
    writeFileSync(join(dir, 'gh'), [
      '#!/bin/bash',
      'case "$2" in',
      `  repos/o/r/commits/merged/pulls) echo ${head} ;;`,
      `  repos/o/r/commits/*/check-runs*) echo ${passed} ;;`,
      ...Object.entries(trees).map(([sha, tree]) => `  repos/o/r/commits/${sha}) echo ${tree} ;;`),
      '  *) echo "no answer for $2" >&2; exit 1 ;;',
      'esac',
    ].join('\n'));
    chmodSync(join(dir, 'gh'), 0o755);
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const run = spawnSync('bash', ['-e', '-c', lookScript()], {
      encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, REPO: 'o/r', SHA: 'merged', GITHUB_OUTPUT: output },
    });
    assert.equal(run.status, 0, run.stderr);
    return readFileSync(output, 'utf8').trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('main skips the browser tests only when the pull request passed them on the very files main now holds', () => {
  const same = { merged: 'tree-1', head: 'tree-1' };
  assert.equal(decide({ head: 'head', passed: 1, trees: same }), 'proven=true', 'the branch held everything on main');
  assert.equal(decide({ head: 'head', passed: 1, trees: { merged: 'tree-2', head: 'tree-1' } }), 'proven=false',
    'main held another change, which this pull request never ran against');
  assert.equal(decide({ head: 'head', passed: 0, trees: same }), 'proven=false', 'no run passed on the pull request');
  assert.equal(decide({}), 'proven=false', 'a push with no pull request');
});

test('a pull request’s browser run tests the files of its own last commit, the ones the proof compares with main', () => {
  // With no ref, a pull request's run tests its merge into main as main then stood, while the run is recorded on the
  // pull request's last commit: a branch that lacked a change later reverted on main would then count as proven on
  // files no run had tested.
  const job = WORKFLOW.slice(WORKFLOW.indexOf('\n  browser:\n'));
  const checkout = /\n( +)- uses: actions\/checkout@[^\n]*\n((?:\1 {2}.*\n)*)/.exec(job);
  assert.ok(checkout, 'the browser job checks the repository out');
  assert.match(checkout[2], /^ +with:\n +ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}\n$/);
});
