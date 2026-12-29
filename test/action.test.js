import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAction } from '../src/action.js';
import { formatAnnotations } from '../src/report.js';
import { runCheck } from '../src/run.js';
import { commitFile, git, makeDirtyBranch, makeTempDir } from './helpers.js';

const MARKER = '<!-- slop-check -->';
const BOT = { login: 'github-actions[bot]', type: 'Bot' };

function setup(t, { eventName = 'pull_request', event, inputs = {} } = {}) {
  const repo = makeDirtyBranch(t);
  const temp = makeTempDir(t, 'slop-check-action-');
  const baseSha = git(repo, 'rev-parse', 'main').trim();
  const eventPath = join(temp, 'event.json');
  writeFileSync(eventPath, JSON.stringify(event || { pull_request: { number: 7, base: { sha: baseSha } } }));
  writeFileSync(join(temp, 'summary.md'), '');
  writeFileSync(join(temp, 'output.txt'), '');
  const env = {
    GITHUB_EVENT_NAME: eventName,
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_STEP_SUMMARY: join(temp, 'summary.md'),
    GITHUB_OUTPUT: join(temp, 'output.txt'),
    GITHUB_REPOSITORY: 'someone/app',
    GITHUB_API_URL: 'https://api.github.test',
    'INPUT_MAX-SCORE': '',
    INPUT_COMMENT: 'true',
    'INPUT_GITHUB-TOKEN': 'test-token',
    ...inputs,
  };
  return { repo, temp, env, baseSha };
}

// Records every request and answers from a list of canned responses, in order.
function fakeFetch(responses) {
  const calls = [];
  const fetchFn = async (url, options = {}) => {
    calls.push({ url, signal: options.signal, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    const next = responses.shift() || { status: 200, json: [] };
    return { ok: next.status < 300, status: next.status, headers: { get: (name) => next.headers?.[name] ?? (name === 'link' ? next.link || null : null) }, json: async () => next.json };
  };
  return { calls, fetchFn };
}

function quietly(fn) {
  const write = process.stdout.write;
  process.stdout.write = () => true;
  return fn().finally(() => {
    process.stdout.write = write;
  });
}

test('pull_request uses the PR base sha and writes summary and output', async (t) => {
  const { repo, env, baseSha } = setup(t);
  const { fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /Slop score: 25\/100/);
  assert.match(summary, /empty-catch/);
  assert.ok(summary.includes(baseSha.slice(0, 7)));
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'score=25\nfindings=1\nlabel=Needs a once-over\nhigh=1\nmedium=0\nlow=0\npassed=true\nsuppressed=0\nsuppressed-files=0\nbaselined=\n');
  assert.equal(existsSync(join(repo, 'slop.sarif')), false);
});

test('Action entry point writes the same SARIF findings as its summary and output', (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', 'INPUT_SARIF-FILE': 'slop.sarif' } });
  const main = fileURLToPath(new URL('../src/action-main.js', import.meta.url));
  const result = spawnSync(process.execPath, [main], {
    cwd: repo, env: { ...process.env, ...env, GITHUB_WORKSPACE: repo }, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const sarif = JSON.parse(readFileSync(join(repo, 'slop.sarif'), 'utf8'));
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs[0].results.length, 1);
  assert.equal(sarif.runs[0].results[0].ruleId, 'empty-catch');
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /empty-catch/);
  assert.ok(readFileSync(env.GITHUB_OUTPUT, 'utf8').includes(`sarif-file=${realpathSync.native(join(repo, 'slop.sarif'))}\n`));
});

test('the SARIF report is written when the score fails the job, relative to the workspace', async (t) => {
  const { repo, env } = setup(t, {
    inputs: { INPUT_COMMENT: 'false', 'INPUT_MAX-SCORE': '0', 'INPUT_WORKING-DIRECTORY': 'app', 'INPUT_SARIF-FILE': 'reports/slop.sarif' },
  });
  const workspace = makeTempDir(t, 'slop-check-workspace-');
  mkdirSync(join(workspace, 'reports'));
  cpSync(repo, join(workspace, 'app'), { recursive: true });
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: workspace }));
  assert.deepEqual(result, { score: 25, failed: true });
  const report = realpathSync.native(join(workspace, 'reports', 'slop.sarif'));
  assert.equal(JSON.parse(readFileSync(report, 'utf8')).runs[0].results.length, 1);
  assert.ok(readFileSync(env.GITHUB_OUTPUT, 'utf8').includes(`sarif-file=${report}\n`));
});

test('SARIF output rejects paths escaping the workspace without writing', async (t) => {
  const { repo, temp, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const outside = join(temp, 'outside.sarif');
  const symlink = join(repo, 'link.sarif');
  symlinkSync(outside, symlink, 'file');
  symlinkSync(temp, join(repo, 'outside-dir'), 'dir');
  for (const target of [outside, 'link.sarif', 'outside-dir/outside.sarif', 'bad\noutput.sarif']) {
    env['INPUT_SARIF-FILE'] = target;
    const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
    assert.equal(existsSync(outside), false);
    assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), '');
  }
});

// A schedule run on main after the empty catch was merged: HEAD is the base, so there is no diff.
function setupMergedSchedule(t, scope) {
  const { repo, env } = setup(t, { eventName: 'schedule', event: {}, inputs: { INPUT_SCOPE: scope, INPUT_COMMENT: 'false' } });
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--ff-only', 'feature');
  return { repo, env };
}

test('baseline input overrides config and the summary counts hidden findings', async (t) => {
  const { repo, env } = setupMergedSchedule(t, 'all');
  runCheck({ cwd: repo, mode: 'all', updateBaseline: 'known.json' });
  mkdirSync(join(repo, 'pkg'));
  env['INPUT_WORKING-DIRECTORY'] = 'pkg';
  const config = join(repo, '.slopcheckrc.json');
  writeFileSync(config, '{"baseline":"known.json"}');
  env['INPUT_MAX-SCORE'] = '0';
  const check = () => runAction({ env, cwd: repo, fetchFn: fakeFetch([]).fetchFn });
  assert.deepEqual(await quietly(check), { score: 0, failed: false });
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /Baseline hid 1 finding\./);
  assert.match(readFileSync(env.GITHUB_OUTPUT, 'utf8'), /^baselined=1$/m);
  writeFileSync(config, '{"baseline":"missing.json"}');
  env.INPUT_BASELINE = 'known.json';
  assert.deepEqual(await quietly(check), { score: 0, failed: false });
  writeFileSync(join(repo, 'broken.json'), '{');
  for (const file of ['', 'broken.json']) {
    env.INPUT_BASELINE = file;
    const { result, output } = await captureStdout(check);
    assert.equal(result.exitCode, 2);
    assert.match(output, /::error::.*baseline.*(missing|broken)\.json/);
  }
});

test('baseline input cannot follow a directory link outside the checkout', async (t) => {
  const { repo, env } = setupMergedSchedule(t, 'all');
  const outside = makeTempDir(t, 'slop-check-outside-');
  writeFileSync(join(outside, 'known.json'), '{"version":1,"findings":[]}');
  symlinkSync(outside, join(repo, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  env.INPUT_BASELINE = 'link/known.json';
  const { result, output } = await captureStdout(() => runAction({ env, cwd: repo }));
  assert.equal(result.exitCode, 2);
  assert.match(output, /baseline.*inside the repository/);
});

test('baseline config is ignored on a PR diff but an explicit input is an error', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  writeFileSync(join(repo, '.slopcheckrc.json'), '{"baseline":"missing.json"}');
  const check = () => runAction({ env, cwd: repo, fetchFn: fakeFetch([]).fetchFn });
  assert.deepEqual(await quietly(check), { score: 25, failed: false });
  env.INPUT_BASELINE = 'known.json';
  const { result, output } = await captureStdout(check);
  assert.equal(result.exitCode, 2);
  assert.match(output, /baseline.*scope.*all/);
});

test('scope all checks every tracked file on a schedule run', async (t) => {
  const { repo, env } = setupMergedSchedule(t, 'all');
  const { fetchFn } = fakeFetch([]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /empty-catch/);
});

test('scope diff on a schedule run checks nothing and does not suggest --all', async (t) => {
  const { repo, env } = setupMergedSchedule(t, '');
  const { fetchFn } = fakeFetch([]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /Nothing to check\./);
  assert.doesNotMatch(summary, /--all/);
});

test('an unknown scope fails the job instead of checking the diff', async (t) => {
  const { repo, env } = setupMergedSchedule(t, 'al');
  const { fetchFn } = fakeFetch([]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
});

test('the findings output counts every finding', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'c.js', 'debugger;\n');
  await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const output = readFileSync(env.GITHUB_OUTPUT, 'utf8');
  assert.match(output, /^findings=2$/m);
  assert.match(output, /^label=.+$/m);
  assert.match(output, /^high=1$/m);
  assert.match(output, /^medium=1$/m);
  assert.match(output, /^low=0$/m);
  assert.match(output, /^passed=true$/m);
});

test('creates a marked comment when none exists', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [{ id: 1, body: 'hello' }] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(calls.map((call) => [call.method, call.url]), [
    ['GET', 'https://api.github.test/repos/someone/app/issues/7/comments?per_page=100'],
    ['POST', 'https://api.github.test/repos/someone/app/issues/7/comments'],
  ]);
  assert.ok(calls[1].body.body.startsWith(MARKER));
});

test('the comment and job summary have no CLI badge hint (#491)', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  const comment = calls.find((call) => call.method === 'POST').body.body;
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.equal(summary, comment.replace('<!-- slop-check-score: 25 -->\n', ''));
  assert.match(comment, /^1 high, 0 medium, 0 low\.$/m);
  assert.doesNotMatch(comment, /Run with --badge/);
  assert.ok(comment.includes('![slop score]'));
});

test('the PR comment shows the previous score when it changed (#391)', async (t) => {
  const { repo, env } = setup(t);
  const first = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env, fetchFn: first.fetchFn, cwd: repo }));
  const firstBody = first.calls.find((call) => call.method === 'POST').body.body;
  assert.ok(firstBody.startsWith('<!-- slop-check -->\n<!-- slop-check-score: 25 -->\n### Slop score: 25/100 (Needs a once-over)\n'));
  assert.doesNotMatch(firstBody, /, was /);
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.doesNotMatch(summary, /slop-check-score/);
  assert.doesNotMatch(summary, /, was /);

  commitFile(repo, 'b.js', 'export const answer = 42;\n');
  const second = fakeFetch([
    { status: 200, json: [{ id: 42, body: firstBody, user: BOT }] },
    { status: 200, json: {} },
  ]);
  await quietly(() => runAction({ env, fetchFn: second.fetchFn, cwd: repo }));
  const secondBody = second.calls.find((call) => call.method === 'PATCH').body.body;
  assert.ok(secondBody.startsWith('<!-- slop-check -->\n<!-- slop-check-score: 0 -->\n### Slop score: 0/100 (Hand-written), was 25\n'));

  commitFile(repo, 'b.js', 'try {\n  run();\n} catch (e) {}\n');
  const third = fakeFetch([
    { status: 200, json: [{ id: 42, body: secondBody, user: BOT }] },
    { status: 200, json: {} },
  ]);
  await quietly(() => runAction({ env, fetchFn: third.fetchFn, cwd: repo }));
  const thirdBody = third.calls.find((call) => call.method === 'PATCH').body.body;
  assert.ok(thirdBody.startsWith('<!-- slop-check -->\n<!-- slop-check-score: 25 -->\n### Slop score: 25/100 (Needs a once-over), was 0\n'));
});

test('an old comment without a hidden score line is updated without a previous score (#391)', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [{ id: 42, body: `${MARKER}\nold`, user: BOT }] },
    { status: 200, json: {} },
  ]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  const body = calls.find((call) => call.method === 'PATCH').body.body;
  assert.ok(body.startsWith('<!-- slop-check -->\n<!-- slop-check-score: 25 -->\n### Slop score: 25/100 (Needs a once-over)\n'));
  assert.doesNotMatch(body, /, was /);
});

test('an invalid hidden score line is ignored (#391)', async (t) => {
  for (const value of ['101', 'abc', '-1', '5.5']) {
    const { repo, env } = setup(t);
    const { calls, fetchFn } = fakeFetch([
      { status: 200, json: [{ id: 42, body: `${MARKER}\n<!-- slop-check-score: ${value} -->\nold`, user: BOT }] },
      { status: 200, json: {} },
    ]);
    await quietly(() => runAction({ env, fetchFn, cwd: repo }));
    const body = calls.find((call) => call.method === 'PATCH').body.body;
    assert.ok(body.startsWith('<!-- slop-check -->\n<!-- slop-check-score: 25 -->\n### Slop score: 25/100 (Needs a once-over)\n'), value);
    assert.doesNotMatch(body, /, was /, value);
  }
});

test('the comment shows no previous score when the score is the same (#391)', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [{ id: 42, body: `${MARKER}\n<!-- slop-check-score: 25 -->\nold`, user: BOT }] },
    { status: 200, json: {} },
  ]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  const body = calls.find((call) => call.method === 'PATCH').body.body;
  assert.ok(body.startsWith('<!-- slop-check -->\n<!-- slop-check-score: 25 -->\n### Slop score: 25/100 (Needs a once-over)\n'));
  assert.doesNotMatch(body, /, was /);
});

test('a hidden score in a user comment is not used (#391)', async (t) => {
  const { repo, env } = setup(t);
  const humanWithScore = { id: 41, body: `${MARKER}\n<!-- slop-check-score: 99 -->\nquoted`, user: { login: 'reviewer', type: 'User' } };
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [humanWithScore] },
    { status: 403, json: {} },
    { status: 201, json: {} },
  ]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  const body = calls.find((call) => call.method === 'POST').body.body;
  assert.ok(body.startsWith('<!-- slop-check -->\n<!-- slop-check-score: 25 -->\n### Slop score: 25/100 (Needs a once-over)\n'));
  assert.doesNotMatch(body, /, was /);
});

test('on-findings creates a comment only for findings and refreshes a stale report', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'on-findings' } });
  const first = fakeFetch([]);
  await quietly(() => runAction({ env, fetchFn: first.fetchFn, cwd: repo }));
  assert.deepEqual(first.calls.map((call) => call.method), ['GET', 'POST']);

  commitFile(repo, 'b.js', 'export const answer = 42;\n');
  const clean = fakeFetch([]);
  await quietly(() => runAction({ env, fetchFn: clean.fetchFn, cwd: repo }));
  assert.deepEqual(clean.calls.map((call) => call.method), ['GET']);

  const stale = fakeFetch([{ status: 200, json: [{ id: 42, body: MARKER, user: BOT }] }]);
  await quietly(() => runAction({ env, fetchFn: stale.fetchFn, cwd: repo }));
  assert.deepEqual(stale.calls.map((call) => call.method), ['GET', 'PATCH']);
  assert.match(stale.calls[1].body.body, /Slop score: 0\/100/);
});

test('comment true still creates a comment on a clean PR', async (t) => {
  const { repo, env } = setup(t);
  commitFile(repo, 'b.js', 'export const answer = 42;\n');
  const { calls, fetchFn } = fakeFetch([]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(calls.map((call) => call.method), ['GET', 'POST']);
});

test('updates the existing marked comment', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [{ id: 42, body: `${MARKER}\nold`, user: BOT }] }, { status: 200, json: {} }]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(calls.map((call) => [call.method, call.url]), [
    ['GET', 'https://api.github.test/repos/someone/app/issues/7/comments?per_page=100'],
    ['PATCH', 'https://api.github.test/repos/someone/app/issues/comments/42'],
  ]);
});

const human = { id: 41, body: `${MARKER}\nquoted`, user: { login: 'reviewer', type: 'User' } };
const commentsPath = '/repos/someone/app/issues/7/comments';

async function commentRequests(t, responses) {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch(responses);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  return calls.map(({ method, url }) => `${method} ${url.replace(env.GITHUB_API_URL, '')}`);
}

test('never edits a marked comment written by a user', async (t) => {
  const requests = await commentRequests(t, [
    { status: 200, json: [human] },
    { status: 403, json: { message: 'Resource not accessible by integration' } },
    { status: 201, json: {} },
  ]);
  assert.deepEqual(requests, [`GET ${commentsPath}?per_page=100`, 'GET /user', `POST ${commentsPath}`]);
});

test('skips a marked user comment and updates the bot comment after it', async (t) => {
  const requests = await commentRequests(t, [
    { status: 200, json: [human, { ...human, id: 43 }, { id: 42, body: `${MARKER}\nold`, user: BOT }] },
    { status: 403, json: {} },
    { status: 200, json: {} },
  ]);
  assert.deepEqual(requests, [
    `GET ${commentsPath}?per_page=100`,
    'GET /user',
    'PATCH /repos/someone/app/issues/comments/42',
  ]);
});

test('with a personal token, updates the marked comment its owner wrote', async (t) => {
  const own = { id: 42, body: `${MARKER}\nold`, user: { login: 'maintainer', type: 'User' } };
  const requests = await commentRequests(t, [
    { status: 200, json: [human, own] },
    { status: 200, json: { login: 'maintainer', type: 'User' } },
    { status: 200, json: {} },
  ]);
  assert.deepEqual(requests, [
    `GET ${commentsPath}?per_page=100`,
    'GET /user',
    'PATCH /repos/someone/app/issues/comments/42',
  ]);
});

test('a 403 on the comment warns and does not fail', async (t) => {
  const { repo, env } = setup(t);
  const { fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 403, json: { message: 'Resource not accessible by integration' } }]);
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  try {
    const result = await runAction({ env, fetchFn, cwd: repo });
    assert.equal(result.failed, false);
  } finally {
    process.stdout.write = write;
  }
  assert.ok(lines.join('').includes('::warning::'));
});

test('comment HTTP failures explain authentication, permissions and rate limiting', async (t) => {
  const cases = [
    { status: 401, expected: /401.*invalid or expired.*github-token/ },
    { status: 403, expected: /403.*pull-requests: write.*fork pull requests.*read-only/ },
    { status: 404, expected: /404/ },
    { status: 403, headers: { 'retry-after': '30' }, expected: /403.*rate limit/ },
    { status: 403, headers: { 'x-ratelimit-remaining': '0' }, expected: /403.*rate limit/ },
    { status: 429, expected: /429.*rate limit/ },
    { status: 500, expected: /500/ },
  ];
  for (const { status, headers, expected } of cases) {
    const retryable = headers?.['retry-after'] || status >= 500;
    const attempts = retryable ? 3 : 1;
    for (const previous of [[], [{ status: 200, json: [] }]]) {
      const { repo, env } = setup(t);
      const failure = { status, headers, json: { message: env['INPUT_GITHUB-TOKEN'] } };
      const responses = previous.length === 0
        ? Array(attempts).fill(failure)
        : [previous[0], ...(retryable && status >= 500
          ? Array.from({ length: attempts }, () => [failure, { status: 200, json: [] }]).flat()
          : Array(attempts).fill(failure))];
      const { calls, fetchFn } = fakeFetch(responses);
      const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo, sleep: async () => {} }));
      const warning = output.split('\n').find((line) => line.startsWith('::warning::slop-check could not post'));
      assert.match(warning, expected);
      assert.doesNotMatch(warning, /test-token/);
      if (headers || status === 429) assert.doesNotMatch(warning, /pull-requests: write/);
      const expectedCalls = previous.length === 0
        ? attempts
        : retryable && status >= 500 ? 1 + attempts * 2 : 1 + attempts;
      assert.equal(calls.length, expectedCalls);
      assert.equal(result.failed, false);
      assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /Slop score: 25/);
    }
  }
});

test('a 502 followed by 201 posts one comment and prints no warning (#474)', async (t) => {
  const { repo, env } = setup(t);
  const delays = [];
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [] },
    { status: 502, json: {} },
    { status: 200, json: [] },
    { status: 201, json: {} },
  ]);
  const { output, result } = await captureStdout(() => runAction({
    env, fetchFn, cwd: repo, sleep: async (ms) => { delays.push(ms); },
  }));
  assert.equal(result.failed, false);
  assert.doesNotMatch(output, /::warning::/);
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'POST', 'GET', 'POST']);
  assert.deepEqual(delays, [1000]);
  assert.ok(calls.every(({ signal }) => signal instanceof AbortSignal));
  assert.equal(new Set(calls.map(({ signal }) => signal)).size, calls.length);
});

test('a 502 followed by 200 on PATCH updates the comment without a warning (#474)', async (t) => {
  const { repo, env } = setup(t);
  const delays = [];
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [{ id: 42, body: `${MARKER} old`, user: BOT }] },
    { status: 502, json: {} },
    { status: 200, json: {} },
  ]);
  const { output, result } = await captureStdout(() => runAction({
    env, fetchFn, cwd: repo, sleep: async (ms) => { delays.push(ms); },
  }));
  assert.equal(result.failed, false);
  assert.doesNotMatch(output, /::warning::/);
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'PATCH', 'PATCH']);
  assert.deepEqual(delays, [1000]);
});

test('after the last 502 a warning is still printed and the exit code does not change (#474)', async (t) => {
  const { repo, env } = setup(t);
  const delays = [];
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [] },
    { status: 502, json: {} },
    { status: 200, json: [] },
    { status: 502, json: {} },
    { status: 200, json: [] },
    { status: 502, json: {} },
    { status: 200, json: [] },
  ]);
  const { output, result } = await captureStdout(() => runAction({
    env, fetchFn, cwd: repo, sleep: async (ms) => { delays.push(ms); },
  }));
  assert.equal(result.failed, false);
  assert.match(output, /::warning::slop-check could not post the PR comment \(HTTP 502\)/);
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'POST', 'GET', 'POST', 'GET', 'POST', 'GET']);
  assert.deepEqual(delays, [1000, 3000]);
});

test('a POST that times out looks for the comment before posting again (#474)', async (t) => {
  const { repo, env } = setup(t);
  let posts = 0;
  const calls = [];
  const fetchFn = async (url, options = {}) => {
    calls.push(options.method || 'GET');
    if ((options.method || 'GET') === 'POST') {
      posts += 1;
      throw new DOMException('Request timed out', 'AbortError');
    }
    const json = calls.length === 1 ? [] : [{ id: 42, body: `${MARKER} new`, user: BOT }];
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => json };
  };
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo, sleep: async () => {} }));
  assert.equal(result.failed, false);
  assert.doesNotMatch(output, /::warning::/);
  assert.equal(posts, 1);
  assert.deepEqual(calls, ['GET', 'POST', 'GET']);
});

test('a POST that gets a 5xx looks for the comment before posting again (#474)', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [] },
    { status: 502, json: {} },
    { status: 200, json: [{ id: 42, body: `${MARKER} new`, user: BOT }] },
  ]);
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo, sleep: async () => {} }));
  assert.equal(result.failed, false);
  assert.doesNotMatch(output, /::warning::/);
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'POST', 'GET']);
});

test('rate limits never trigger a request before the server permits it', async (t) => {
  for (const failure of [
    { status: 403, headers: { 'retry-after': '60' }, json: {} },
    { status: 429, json: {} },
    { status: 429, headers: { 'retry-after': '5', 'x-ratelimit-remaining': '0' }, json: {} },
    { status: 503, headers: { 'retry-after': '60' }, json: {} },
  ]) {
    for (const previous of [[], [{ status: 200, json: [] }]]) {
      const { repo, env } = setup(t);
      const delays = [];
      const { calls, fetchFn } = fakeFetch([...previous, failure]);
      const { result, output } = await captureStdout(() => runAction({
        env, fetchFn, cwd: repo, sleep: async (ms) => { delays.push(ms); },
      }));
      assert.equal(result.failed, false);
      assert.match(output, /::warning::slop-check could not post the PR comment/);
      assert.equal(calls.length, previous.length + 1);
      assert.deepEqual(delays, []);
    }
  }
});

test('server errors wait 1 second and then 3 seconds without retry-after (#474)', async (t) => {
  const { repo, env } = setup(t);
  const delays = [];
  const { calls, fetchFn } = fakeFetch([
    { status: 502, json: {} },
    { status: 502, json: {} },
    { status: 200, json: [] },
    { status: 201, json: {} },
  ]);
  const { result } = await captureStdout(() => runAction({
    env, fetchFn, cwd: repo, sleep: async (ms) => { delays.push(ms); },
  }));
  assert.equal(result.failed, false);
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'GET', 'GET', 'POST']);
  assert.deepEqual(delays, [1000, 3000]);
});

test('retry-after seconds set the wait (#474)', async (t) => {
  const { repo, env } = setup(t);
  const delays = [];
  const { fetchFn } = fakeFetch([
    { status: 429, headers: { 'retry-after': '5' }, json: {} },
    { status: 200, json: [] },
    { status: 201, json: {} },
  ]);
  const { result } = await captureStdout(() => runAction({
    env, fetchFn, cwd: repo, sleep: async (ms) => { delays.push(ms); },
  }));
  assert.equal(result.failed, false);
  assert.deepEqual(delays, [5000]);
});

test('comment network errors report a safe cause code without raw error text or token', async (t) => {
  const { repo, env } = setup(t);
  const fetchFn = async () => {
    throw new TypeError('fetch failed: ' + env['INPUT_GITHUB-TOKEN'], {
      cause: Object.assign(new Error('private connection details'), { code: 'ENOTFOUND' }),
    });
  };
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.equal(result.failed, false);
  assert.match(output, /::warning::.*ENOTFOUND.*proxy.*certificate/);
  assert.doesNotMatch(output, /test-token|private connection details/);
});

test('does not put an unsafe network cause code in a workflow warning', async (t) => {
  const { repo, env } = setup(t);
  const fetchFn = async () => {
    throw new Error('test-token', {
      cause: { code: 'test-token\n::error::unexpected command' },
    });
  };
  const { output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.match(output, /::warning::.*network.*proxy.*certificate/);
  assert.doesNotMatch(output, /test-token|unexpected command/);
});

test('a comment permission failure does not stop the configured score gate', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_MAX-SCORE': '0' } });
  const { fetchFn } = fakeFetch([{ status: 403, json: {} }]);
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.equal(result.failed, true);
  assert.match(output, /::error::Slop score .* above max-score 0/);
});

test('a timed-out comment request warns and keeps the summary', async (t) => {
  const { repo, env } = setup(t);
  let calls = 0;
  const fetchFn = async () => { calls += 1; throw new DOMException('Request timed out', 'AbortError'); };
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo, sleep: async () => {} }));
  assert.equal(result.failed, false);
  assert.equal(calls, 3);
  assert.match(output, /::warning::.*Request timed out/);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /Slop score: 25/);
});

test('comment: false makes no requests', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const { calls, fetchFn } = fakeFetch([]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.equal(calls.length, 0);
});

test("comment: 'False' and 'FALSE' make no requests", async (t) => {
  for (const value of ['False', 'FALSE']) {
    const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: value } });
    const { calls, fetchFn } = fakeFetch([]);
    await quietly(() => runAction({ env, fetchFn, cwd: repo }));
    assert.equal(calls.length, 0, value);
  }
});

test('the summary and PR comment name both failed limits from config and inputs', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_FAIL-ON': 'medium' } });
  commitFile(repo, '.slopcheckrc.json', JSON.stringify({ maxScore: 0 }));
  const { calls, fetchFn } = fakeFetch([]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.equal(result.failed, true);
  const comment = calls.find((call) => call.method === 'POST').body.body;
  for (const report of [comment, readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')]) {
    assert.match(report, /max-score 0.*fail-on medium/);
  }
});

test('a score above max-score fails', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_MAX-SCORE': '10', INPUT_COMMENT: 'false' } });
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: true });
  const output = readFileSync(env.GITHUB_OUTPUT, 'utf8');
  assert.match(output, /^high=1$/m);
  assert.match(output, /^medium=0$/m);
  assert.match(output, /^low=0$/m);
  assert.match(output, /^passed=false$/m);
});

test('push with an all-zero before falls back to the default base', async (t) => {
  const event = { before: '0'.repeat(40), after: 'x' };
  const { repo, env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(result.score, 25);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /changes since main/);
});

test('a pull request merge commit compares with its first parent (#448)', async (t) => {
  const { repo, env, baseSha } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'rm', '-q', 'b.js');
  commitFile(repo, 'mine.js', 'export const mine = 1;\n', 'feat: add mine');
  const headSha = git(repo, 'rev-parse', 'HEAD').trim();
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, 'teammate.js', 'try {\n  run();\n} catch (e) {}\n', 'feat: a game-changer');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha }, head: { sha: headSha } } }));
  const { result } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.doesNotMatch(summary, /teammate\.js/);
  assert.doesNotMatch(summary, /empty-catch/);
  assert.doesNotMatch(summary, /buzzword/);
  assert.match(summary, /1 file, 1 added line/);
});

test('a head commit that merges the base branch keeps the base sha rule (#448)', async (t) => {
  const { repo, env, baseSha } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'rm', '-q', 'b.js');
  commitFile(repo, 'mine.js', 'export const mine = 1;\n', 'feat: add mine');
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, 'teammate.js', 'try {\n  run();\n} catch (e) {}\n', 'feat: add teammate');
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'merge main', 'main');
  const headSha = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha }, head: { sha: headSha } } }));
  const { result } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
});

test('a missing base commit fails with a clear error', async (t) => {
  const event = { pull_request: { number: 7, base: { sha: 'deadbeef'.repeat(5) } } };
  const { repo, env } = setup(t, { event, inputs: { INPUT_COMMENT: 'false' } });
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  let result;
  try {
    result = await runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo });
  } finally {
    process.stdout.write = write;
  }
  assert.equal(result.failed, true);
  assert.match(lines.join(''), /::error::.*fetch-depth: 0/);
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), '');
});

function targetEvent(baseSha, headSha) {
  return { pull_request: { number: 7, base: { sha: baseSha }, head: { sha: headSha } } };
}

test('pull_request_target with the base branch checked out fails instead of reporting 0 (#42)', async (t) => {
  const { repo, env, baseSha } = setup(t, { eventName: 'pull_request_target' });
  const headSha = git(repo, 'rev-parse', 'feature').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(targetEvent(baseSha, headSha)));
  git(repo, 'checkout', '-q', 'main');
  const { calls, fetchFn } = fakeFetch([]);
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  let result;
  try {
    result = await runAction({ env, fetchFn, cwd: repo });
  } finally {
    process.stdout.write = write;
  }
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(lines.join(''), /::error::slop-check: .*pull_request_target.*github\.event\.pull_request\.head\.sha.*allow-unsafe-pr-checkout: true/);
  assert.deepEqual(calls.map(({ method }) => method), ['GET']);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /slop-check could not check this change/);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /pull_request_target/);
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), '');
});

test('pull_request_target with the PR head checked out checks the PR (#42)', async (t) => {
  const { repo, env, baseSha } = setup(t, { eventName: 'pull_request_target' });
  const headSha = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(targetEvent(baseSha, headSha)));
  const { fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /empty-catch/);
});

test('pull_request_target with a merge commit that contains the PR head checks the PR (#42)', async (t) => {
  const { repo, env, baseSha } = setup(t, { eventName: 'pull_request_target', inputs: { INPUT_COMMENT: 'false' } });
  const headSha = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(targetEvent(baseSha, headSha)));
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, 'c.js', 'export const c = 1;\n');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'merge', 'feature');
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(result.failed, false);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /empty-catch/);
});

test('an invalid max-score fails with a clear error', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_MAX-SCORE': 'high', INPUT_COMMENT: 'false' } });
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  let result;
  try {
    result = await runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo });
  } finally {
    process.stdout.write = write;
  }
  assert.equal(result.failed, true);
  assert.match(lines.join(''), /::error::.*max-score must be a whole number from 0 to 100/);
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), '');
});

test('a hex or exponent max-score fails with a clear error', async (t) => {
  for (const value of ['0x1e', '1e1']) {
    const { repo, env } = setup(t, { inputs: { 'INPUT_MAX-SCORE': value, INPUT_COMMENT: 'false' } });
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    assert.equal(result.failed, true, value);
    assert.match(output, /::error::.*max-score must be a whole number from 0 to 100/);
  }
});

function captureStdout(fn) {
  const lines = [];
  const write = process.stdout.write;
  process.stdout.write = (text) => lines.push(String(text));
  return fn().finally(() => {
    process.stdout.write = write;
  }).then((result) => ({ result, output: lines.join('') }));
}

test('a workspace without a checkout gets an Action-specific hint', async (t) => {
  const workspace = makeTempDir(t, 'slop-check-no-checkout-');
  mkdirSync(join(workspace, 'packages'));
  for (const workingDirectory of ['', 'packages']) {
    const env = { INPUT_COMMENT: 'false', 'INPUT_WORKING-DIRECTORY': workingDirectory };
    const { result, output } = await captureStdout(() => runAction({
      env, fetchFn: fakeFetch([]).fetchFn, cwd: workspace,
    }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
    const location = workingDirectory ? ' (working-directory: "packages")' : '';
    assert.match(output, /::error::slop-check: not inside a git repository/);
    assert.ok(output.includes(`not inside a git repository${location}. Add an actions/checkout step before slop-check (with fetch-depth: 0).`));
  }
});

test('maxScore from .slopcheckrc.json is used when the input is empty', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 10, "rules": { "nope": "off" } }');
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(result.failed, true);
  assert.match(output, /::warning::slop-check: unknown rule "nope"/);
  assert.ok(output.includes("max-score 10 (from .slopcheckrc.json)"));
});

test('max-score input takes precedence over the project configuration', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_MAX-SCORE': '30', INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 10 }');
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
});

test('config input reads another config file instead of .slopcheckrc.json (#470)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_CONFIG: 'ci/strict.json', INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 100 }');
  mkdirSync(join(repo, 'ci'));
  writeFileSync(join(repo, 'ci/strict.json'), '{ "maxScore": 0 }');
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: true });
  assert.match(output, /Slop score 25 is above max-score 0 \(from ci\/strict\.json\)/);
});

test('config input relative path is read from working-directory (#470)', async (t) => {
  const { repo, env } = setup(t, {
    inputs: { INPUT_CONFIG: 'ci/strict.json', 'INPUT_WORKING-DIRECTORY': 'app', INPUT_COMMENT: 'false' },
  });
  mkdirSync(join(repo, 'app/ci'), { recursive: true });
  writeFileSync(join(repo, 'app/ci/strict.json'), '{ "maxScore": 0 }');
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: true });
  assert.match(output, /Slop score 25 is above max-score 0 \(from ci\/strict\.json\)/);
});

test('config input changes the comment marker (#470)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_CONFIG: 'ci/strict.json' } });
  mkdirSync(join(repo, 'ci'));
  writeFileSync(join(repo, 'ci/strict.json'), '{ "maxScore": 0 }');
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.match(calls[1].body.body, /^<!-- slop-check: config [0-9a-f]{12} -->/);
});

test('config and paths both appear in the comment marker (#470)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_CONFIG: 'ci/strict.json', INPUT_PATHS: 'b.js' } });
  mkdirSync(join(repo, 'ci'));
  writeFileSync(join(repo, 'ci/strict.json'), '{ "maxScore": 0 }');
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.match(calls[1].body.body, /^<!-- slop-check: paths [0-9a-f]{12} config [0-9a-f]{12} -->/);
});

test('a missing config input file fails with exit 2 (#470)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_CONFIG: 'ci/missing.json', INPUT_COMMENT: 'false' } });
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /config "ci\/missing\.json" does not exist in the repository/);
});

test('a config input path outside the repository fails with exit 2 (#470)', async (t) => {
  const { repo, temp, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  env.INPUT_CONFIG = join(temp, 'outside.json');
  writeFileSync(join(temp, 'outside.json'), '{ "maxScore": 0 }');
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /is outside the repository/);
});

test('a config input symlink outside the repository fails with exit 2 (#470)', async (t) => {
  const { repo, temp, env } = setup(t, { inputs: { INPUT_CONFIG: 'link.json', INPUT_COMMENT: 'false' } });
  writeFileSync(join(temp, 'outside.json'), '{ "maxScore": 0 }');
  symlinkSync(join(temp, 'outside.json'), join(repo, 'link.json'), 'file');
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /config "link\.json" is outside the repository/);
});

test('a config input directory fails with exit 2 (#470)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_CONFIG: 'ci', INPUT_COMMENT: 'false' } });
  mkdirSync(join(repo, 'ci'));
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /config "ci" is not a file/);
});

test('a broken config input file fails with exit 2 and names the file (#470)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_CONFIG: 'ci/broken.json', INPUT_COMMENT: 'false' } });
  mkdirSync(join(repo, 'ci'));
  writeFileSync(join(repo, 'ci/broken.json'), '{ "maxScore": "0" }');
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::slop-check: "maxScore" in ci\/broken\.json must be a whole number/);
});

test('max-score input takes precedence over the config input (#470)', async (t) => {
  const { repo, env } = setup(t, {
    inputs: { INPUT_CONFIG: 'ci/strict.json', 'INPUT_MAX-SCORE': '30', INPUT_COMMENT: 'false' },
  });
  mkdirSync(join(repo, 'ci'));
  writeFileSync(join(repo, 'ci/strict.json'), '{ "maxScore": 0 }');
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
});

test('a pull request that changes .slopcheckrc.json warns in the log, comment and summary (#486)', async (t) => {
  const { repo, env } = setup(t);
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 100 }');
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(output, /::warning::.*This pull request changes the slop-check config\./);
  const comment = calls.find((call) => call.method === 'POST').body.body;
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(comment, /^This pull request changes the slop-check config\.$/m);
  assert.match(summary, /^This pull request changes the slop-check config\.$/m);
});

test('a pull request that changes a file the config extends warns (#486)', async (t) => {
  const { repo, env } = setup(t);
  git(repo, 'checkout', '-q', 'main');
  mkdirSync(join(repo, 'ci'));
  commitFile(repo, '.slopcheckrc.json', '{ "extends": "./ci/base.json" }');
  commitFile(repo, 'ci/base.json', '{ "maxScore": 100 }');
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'merge', '--no-edit', 'main');
  const baseSha = git(repo, 'rev-parse', 'main').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha } } }));
  commitFile(repo, 'ci/base.json', '{ "maxScore": 90 }');
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const { output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.match(output, /::warning::.*This pull request changes the slop-check config\./);
  const comment = calls.find((call) => call.method === 'POST').body.body;
  assert.match(comment, /^This pull request changes the slop-check config\.$/m);
});

test('scope all warns when a pull request changes the config', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_SCOPE: 'all', INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 100 }');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.match(output, /::warning::.*This pull request changes the slop-check config\./);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /^This pull request changes the slop-check config\.$/m);
});

test('a full-history checkout with scope all gives no missing-history warning on a pull request (#643)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_SCOPE: 'all', INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 100 }');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /Cannot determine PR config changes/);
  assert.match(output, /::warning::.*This pull request changes the slop-check config\./);
});

test('a shallow checkout with scope all warns when the PR base history is missing (#643)', async (t) => {
  const event = { pull_request: { number: 7, base: { sha: 'deadbeef'.repeat(5) } } };
  const { repo, env } = setup(t, { event, inputs: { INPUT_SCOPE: 'all', INPUT_COMMENT: 'false' } });
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.match(output, /::warning::slop-check: Cannot determine PR config changes without its base history\./);
});

test('a config change only on the updated base branch is not a PR change', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 100 }');
  const baseSha = git(repo, 'rev-parse', 'main').trim();
  git(repo, 'checkout', '-q', 'feature');
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha } } }));
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /changes the slop-check config/);
  assert.doesNotMatch(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /changes the slop-check config/);
});

test('no config warning when the pull request does not change the config (#486)', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const { output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /changes the slop-check config/);
  const comment = calls.find((call) => call.method === 'POST').body.body;
  assert.doesNotMatch(comment, /changes the slop-check config/);
  assert.doesNotMatch(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /changes the slop-check config/);
});

test('a pull request that deletes .slopcheckrc.json warns (#486)', async (t) => {
  const { repo, env } = setup(t);
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 100 }');
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'merge', '--no-edit', 'main');
  const baseSha = git(repo, 'rev-parse', 'main').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha } } }));
  git(repo, 'rm', '-q', '.slopcheckrc.json');
  git(repo, 'commit', '-q', '-m', 'chore: remove config');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.match(output, /::warning::.*This pull request changes the slop-check config\./);
});

test('a pull request that renames .slopcheckrc.json warns (#486)', async (t) => {
  const { repo, env } = setup(t);
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 100 }');
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'merge', '--no-edit', 'main');
  const baseSha = git(repo, 'rev-parse', 'main').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha } } }));
  git(repo, 'mv', '.slopcheckrc.json', 'slop.json');
  git(repo, 'commit', '-q', '-m', 'chore: rename config');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.match(output, /::warning::.*This pull request changes the slop-check config\./);
});

test('on-findings creates a comment when the config changed even with no findings (#486)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'on-findings' } });
  commitFile(repo, '.slopcheckrc.json', '{ "ignore": ["**/*.js"], "maxScore": 0 }');
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const { result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  assert.deepEqual(calls.map((call) => call.method), ['GET', 'POST']);
  assert.match(calls[1].body.body, /^This pull request changes the slop-check config\.$/m);
});

test('a config change still warns in the summary when comments are off (#486)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 100 }');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.match(output, /::warning::.*This pull request changes the slop-check config\./);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /^This pull request changes the slop-check config\.$/m);
});

test('pull-request-text checks the title and description and skips fences and comments (#390)', async (t) => {
  const { repo, env, baseSha } = setup(t, { inputs: { INPUT_COMMENT: 'false', 'INPUT_PULL-REQUEST-TEXT': 'true' } });
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    pull_request: {
      number: 7,
      base: { sha: baseSha },
      title: 'feat: a game-changer',
      body: 'This is a game-changer.\n```\n// a game-changer\n```\n<!-- a game-changer -->',
    },
  }));
  await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /^- pull request title: buzzword:/m);
  assert.match(summary, /^- pull request description: buzzword:/m);
  assert.equal((summary.match(/Marketing words where plain words would do\./g) || []).length, 2);
});

test('pull-request-text is off by default (#390)', async (t) => {
  const { repo, env, baseSha } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    pull_request: { number: 7, base: { sha: baseSha }, title: 'feat: a game-changer', body: 'This is a game-changer.' },
  }));
  await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.doesNotMatch(summary, /buzzword/);
  assert.doesNotMatch(summary, /pull request title/);
});

test('pull-request-text skips buzzwords inside code fences and HTML comments (#390)', async (t) => {
  const { repo, env, baseSha } = setup(t, { inputs: { INPUT_COMMENT: 'false', 'INPUT_PULL-REQUEST-TEXT': 'true' } });
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    pull_request: {
      number: 7,
      base: { sha: baseSha },
      title: 'feat: add cache',
      body: '```\na game-changer\n```\n<!-- a game-changer -->',
    },
  }));
  await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.doesNotMatch(summary, /buzzword/);
  assert.doesNotMatch(summary, /pull request description/);
});

test('pull-request-text respects warn-only rules and keeps the finding in the summary', async (t) => {
  const { repo, env, baseSha } = setup(t, { inputs: {
    INPUT_COMMENT: 'false', 'INPUT_PULL-REQUEST-TEXT': 'true', 'INPUT_MAX-SCORE': '0', 'INPUT_FAIL-ON': 'low',
  } });
  git(repo, 'reset', '-q', '--hard', 'main');
  commitFile(repo, '.slopcheckrc.json', '{"rules":{"buzzword":"warn"}}');
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    pull_request: { number: 7, base: { sha: baseSha }, title: 'feat: a game-changer', body: null },
  }));
  const { result } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /^- pull request title: buzzword:/m);
  assert.match(summary, /\[warn\] Marketing words/);
  assert.match(readFileSync(env.GITHUB_OUTPUT, 'utf8'), /^findings=1$/m);
});

test('pull-request-text rejects values other than true or false (#390)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', 'INPUT_PULL-REQUEST-TEXT': 'maybe' } });
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /pull-request-text must be true or false/);
});

test('pull-request-text does nothing without a pull request event (#390)', async (t) => {
  const { repo, env } = setup(t, {
    eventName: 'push',
    event: { before: '0'.repeat(40) },
    inputs: { INPUT_COMMENT: 'false', 'INPUT_PULL-REQUEST-TEXT': 'true' },
  });
  const { result } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(result.score, 25);
});

test('pull-request-text does not print the pull request text (#390)', async (t) => {
  const { repo, env, baseSha } = setup(t, { inputs: { INPUT_COMMENT: 'false', 'INPUT_PULL-REQUEST-TEXT': 'true' } });
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    pull_request: { number: 7, base: { sha: baseSha }, title: '::error::forged a game-changer', body: '::error::forged' },
  }));
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /forged/);
  assert.match(output, /buzzword/);
});

test('a broken .slopcheckrc.json fails with exit code 2 and an error annotation', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": "0" }');
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::slop-check: "maxScore" in \.slopcheckrc\.json must be a whole number/);
});

test('a config error updates an existing comment and writes the summary (#467)', async (t) => {
  const { repo, env } = setup(t);
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": "0" }');
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [{ id: 42, body: `${MARKER} old report`, user: BOT }] },
    { status: 200, json: {} },
  ]);
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::slop-check: "maxScore" in \.slopcheckrc\.json must be a whole number/);
  assert.deepEqual(calls.map(({ method, url }) => [method, url]), [
    ['GET', 'https://api.github.test/repos/someone/app/issues/7/comments?per_page=100'],
    ['PATCH', 'https://api.github.test/repos/someone/app/issues/comments/42'],
  ]);
  const comment = calls.find((call) => call.method === 'PATCH').body.body;
  assert.match(comment, /^<!-- slop-check -->\n### slop-check could not check this change/);
  assert.match(comment, /"maxScore" in \.slopcheckrc\.json must be a whole number/);
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /slop-check could not check this change/);
  assert.match(summary, /"maxScore" in \.slopcheckrc\.json must be a whole number/);
});

test('comment: on-findings updates an existing comment on a config error (#467)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'on-findings' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": "0" }');
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [{ id: 42, body: `${MARKER} old report`, user: BOT }] },
    { status: 200, json: {} },
  ]);
  const { result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'PATCH']);
});

test('a config error does not create a new comment (#467)', async (t) => {
  const { repo, env } = setup(t);
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": "0" }');
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }]);
  const { result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.deepEqual(calls.map(({ method }) => method), ['GET']);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /slop-check could not check this change/);
});

test('comment: false posts nothing on a config error (#467)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": "0" }');
  const { calls, fetchFn } = fakeFetch([]);
  const { result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.equal(calls.length, 0);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /slop-check could not check this change/);
});

test('a Git error updates an existing comment and writes the summary (#467)', async (t) => {
  const { temp, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [{ id: 42, body: `${MARKER} old report`, user: BOT }] },
    { status: 200, json: {} },
  ]);
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn, cwd: temp }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::slop-check: not inside a git repository/);
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'PATCH']);
  const comment = calls.find((call) => call.method === 'PATCH').body.body;
  assert.match(comment, /not inside a git repository/);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /not inside a git repository/);
});

test('an error before the folder is resolved does not touch the comment (#467)', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_WORKING-DIRECTORY': 'missing' } });
  const { calls, fetchFn } = fakeFetch([]);
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /working-directory "missing" does not exist/);
  assert.equal(calls.length, 0);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /working-directory "missing" does not exist/);
});

test('error text from a config file cannot break the summary or comment (#467)', async (t) => {
  const { repo, env } = setup(t);
  commitFile(repo, '.slopcheckrc.json', '{ "extends": "./a```b.json" }');
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [{ id: 42, body: `${MARKER} old report`, user: BOT }] },
    { status: 200, json: {} },
  ]);
  const { result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  const comment = calls.find((call) => call.method === 'PATCH').body.body;
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  for (const text of [comment, summary]) {
    assert.match(text, /^````+text$/m);
    assert.match(text, /could not read a```b\.json/);
  }
});

test('text from .slopcheckrc.json cannot start a workflow command in the log', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '.slopcheckrc.json', '{ "a\\n::error file=x.js,line=1::forged": 1 }');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /^::error file=x\.js/m);
  assert.match(output, /::warning::slop-check: unknown key "a%0A::error file=x\.js,line=1::forged"/);
});

test('the Action distinguishes usage errors from scores above the limit', (t) => {
  const { repo, temp, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const main = fileURLToPath(new URL('../src/action-main.js', import.meta.url));
  const cases = [
    { cwd: repo, inputs: { 'INPUT_MAX-SCORE': '200' }, code: 2, message: 'slop-check: max-score must be' },
    { cwd: repo, inputs: { INPUT_COMMENT: 'maybe' }, code: 2, message: 'slop-check: comment must be' },
    { cwd: repo, inputs: { INPUT_ANNOTATIONS: 'maybe' }, code: 2, message: 'slop-check: annotations must be' },
    { cwd: repo, inputs: { INPUT_SCOPE: 'al' }, code: 2, message: 'slop-check: scope must be diff or all' },
    { cwd: temp, inputs: {}, code: 2, message: 'slop-check: not inside a git repository' },
    { cwd: repo, inputs: { 'INPUT_MAX-SCORE': '10' }, code: 1, message: 'Slop score 25 is above max-score 10' },
  ];
  for (const { cwd, inputs, code, message } of cases) {
    const result = spawnSync(process.execPath, [main], {
      env: { ...process.env, ...env, ...inputs, GITHUB_WORKSPACE: cwd },
      encoding: 'utf8',
    });
    assert.equal(result.status, code, message);
    assert.ok(result.stdout.includes(`::error::${message}`), result.stdout);
  }
});

test('push after a force push falls back to the default base', async (t) => {
  const event = { before: 'deadbeef'.repeat(5), after: 'x' };
  const { repo, env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
  const { result } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
});

test('a push on a shallow clone with a missing before commit fails with the fetch-depth hint', async (t) => {
  // The default actions/checkout is shallow, so the commit in `before` is not in the clone.
  // Falling back to the default base there checked nothing and passed with any max-score (#89).
  const source = makeDirtyBranch(t);
  const parentSha = git(source, 'rev-parse', 'HEAD~1').trim();
  const work = makeTempDir(t, 'slop-check-clone-');
  git(work, 'clone', '-q', '--depth', '1', `file://${source}`, 'shallow');
  const clone = join(work, 'shallow');
  assert.equal(git(clone, 'rev-parse', '--is-shallow-repository').trim(), 'true');

  const event = { before: parentSha, after: 'x' };
  const { env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
  assert.equal(result.failed, true);
  assert.match(output, /::error::.*fetch-depth: 0/);
});

test('file names cannot run workflow commands in the log', { skip: process.platform === 'win32' }, async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, '::error::x.js', 'debugger;\n');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const stop = /^::stop-commands::(\S+)$/m.exec(output);
  assert.ok(stop, output);
  const resume = output.indexOf(`::${stop[1]}::`);
  assert.ok(output.indexOf('::error::x.js') > stop.index && output.indexOf('::error::x.js') < resume);
});

test('a file name with backticks is escaped in the linked finding', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'a```b.js', 'debugger;\n');
  await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /^- \[a&#96;&#96;&#96;b\.js:1\]\(https:\/\/github\.com\/someone\/app\/blob\/[0-9a-f]{40}\/a%60%60%60b\.js#L1\) debug-leftover:/m);
});

test('the Action links each finding to its line at the checked commit (#392)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const sha = git(repo, 'rev-parse', 'HEAD').trim();
  env.GITHUB_SERVER_URL = 'https://github.example';
  env.GITHUB_REPOSITORY = 'owner/repo';
  await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.ok(summary.includes(`- [b.js:3](https://github.example/owner/repo/blob/${sha}/b.js#L3) empty-catch:`));
});

test('the Action links a Markdown finding with plain=1 and encodes the path (#392)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  mkdirSync(join(repo, 'docs'));
  commitFile(repo, 'docs/a b#1.md', 'I hope this helps!\n');
  const sha = git(repo, 'rev-parse', 'HEAD').trim();
  await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.ok(summary.includes(`- [docs/a b#1.md:1](https://github.com/someone/app/blob/${sha}/docs/a%20b%231.md?plain=1#L1) chat-reply-markdown:`));
});

test('the Action writes no links when working-directory is set (#392)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', 'INPUT_WORKING-DIRECTORY': 'app' } });
  const workspace = makeTempDir(t, 'slop-check-workspace-');
  cpSync(repo, join(workspace, 'app'), { recursive: true });
  await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: workspace }));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.doesNotMatch(summary, /github\.com\/someone\/app\/blob/);
  assert.match(summary, /```text/);
});

test('the Action links to the checked HEAD commit, not GITHUB_SHA (#392)', async (t) => {
  const { repo, env, baseSha } = setup(t, { eventName: 'pull_request_target', inputs: { INPUT_COMMENT: 'false' } });
  const headSha = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(targetEvent(baseSha, headSha)));
  env.GITHUB_SHA = 'deadbeef'.repeat(5);
  await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.ok(summary.includes(`/blob/${headSha}/b.js#L3`));
  assert.ok(!summary.includes('deadbeef'));
});

test('long Action reports keep complete lines, the counts and the highest finding', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_ANNOTATIONS: 'false' } });
  git(repo, 'mv', 'b.js', 'z-last.js');
  commitFile(repo, 'a.js', 'debugger;\n'.repeat(3000));
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const { output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  const comment = calls.find((call) => call.method === 'POST').body.body;

  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.ok(Buffer.byteLength(summary) < 1024 * 1024);
  assert.match(summary, /1 high, 3000 medium, 0 low\./);
  assert.equal((summary.match(/Debug output left behind\./g) || []).length, 3000);
  assert.doesNotMatch(summary, /report cut short/);
  assert.ok(comment.length < 65536);
  assert.match(comment, /1 high, 3000 medium, 0 low\./);
  assert.match(comment, /^- \[z-last\.js:3\]\([^)]+\) empty-catch:/m);
  assert.ok(comment.indexOf('[z-last.js:3]') < comment.indexOf('[a.js:1]'));
  assert.match(comment, /Debug output left behind\.\n\n\.\.\. report cut short; see the full report in the job log\./);
  assert.equal(output.match(/debug-leftover/g).length, 3000);
});

test('the action entry runs even when its path goes through a symlink', (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const root = fileURLToPath(new URL('..', import.meta.url));
  const main = /^\s*main:\s*(\S+)/m.exec(readFileSync(join(root, 'action.yml'), 'utf8'))[1];
  const linkDir = makeTempDir(t, 'slop-check-link-');
  symlinkSync(root, join(linkDir, 'action'));
  spawnSync(process.execPath, [join(linkDir, 'action', main)], {
    env: { ...process.env, ...env, GITHUB_WORKSPACE: repo },
    encoding: 'utf8',
  });
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'score=25\nfindings=1\nlabel=Needs a once-over\nhigh=1\nmedium=0\nlow=0\npassed=true\nsuppressed=0\nsuppressed-files=0\nbaselined=\n');
});

for (const scenario of ['found', 'missing', 'rate limited', 'foreign host', 'cycle', 'repository id path']) {
  test(`paginated comments: ${scenario}`, async (t) => {
    const { repo, env } = setup(t);
    const first = `${env.GITHUB_API_URL}/repos/someone/app/issues/7/comments?per_page=100`;
    const second = scenario === 'repository id path'
      ? `${env.GITHUB_API_URL}/repositories/123456/issues/7/comments?per_page=100&page=2`
      : `${first}&page=2`;
    const next = scenario === 'foreign host' ? 'https://elsewhere.test/comments' : second;
    const responses = scenario === 'rate limited'
      ? [
        { status: 200, json: [{ id: 1, body: 'unrelated' }], link: `<${next}>; rel="next"` },
        { status: 429, json: {} },
      ]
      : [
        { status: 200, json: [{ id: 1, body: 'unrelated' }], link: `<${next}>; rel="next"` },
        { status: 200,
          json: ['found', 'repository id path'].includes(scenario) ? [{ id: 42, body: `${MARKER} old`, user: BOT }] : [],
          link: scenario === 'cycle' ? `<${first}>; rel="next"` : null },
        { status: 200, json: {} },
      ];
    const { calls, fetchFn } = fakeFetch(responses);
    await quietly(() => runAction({ env, fetchFn, cwd: repo, sleep: async () => {} }));
    const expected = [['GET', first]];
    if (scenario !== 'foreign host') expected.push(['GET', second]);
    if (['found', 'repository id path'].includes(scenario)) expected.push(['PATCH', `${env.GITHUB_API_URL}/repos/someone/app/issues/comments/42`]);
    if (scenario === 'missing') expected.push(['POST', first.split('?')[0]]);
    assert.deepEqual(calls.map(({ method, url }) => [method, url]), expected);
    assert.ok(calls.every(({ signal }) => signal instanceof AbortSignal));
    assert.equal(new Set(calls.map(({ signal }) => signal)).size, calls.length);
  });
}

test('prints a high finding as an error without failing the step by default', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(result.failed, false);
  assert.match(output, /^::error file=b\.js,line=3,title=empty-catch::.+$/m);
});

test('annotations: false suppresses inline annotations', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', INPUT_ANNOTATIONS: 'false' } });
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /^::(?:error|warning|notice) file=/m);
});

test("annotations: 'False' suppresses inline annotations", async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', INPUT_ANNOTATIONS: 'False' } });
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /^::(?:error|warning|notice) file=/m);
});

test('skips commit-message findings when printing annotations', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'clean2.js', 'const ok = 2;\n', 'feat: supercharge everything');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const annotations = output.match(/^::(?:error|warning|notice) file=.*$/gm) || [];
  assert.equal(annotations.length, 1);
  assert.match(annotations[0], /^::error file=b\.js,line=3,title=empty-catch::/);
});

test('prints annotations in descending weight order across levels', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const lines = [
    '// get alpha',
    'function getAlpha() {}',
    '// get beta',
    'function getBeta() {}',
    '// get gamma',
    'function getGamma() {}',
    '// get delta',
    'function getDelta() {}',
    '// get epsilon',
    'function getEpsilon() {}',
    'debugger;',
    'debugger;',
    'debugger;',
    'debugger;',
    'debugger;',
    'debugger;',
    '// TODO: implement',
  ].join('\n') + '\n';
  commitFile(repo, 'many.js', lines);
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const annotations = output.match(/^::(?:error|warning|notice) file=.*$/gm) || [];
  assert.equal(annotations.length, 13);
  // First two must be the high-weight findings (empty-catch in b.js, placeholder-code in many.js).
  assert.match(annotations[0], /file=b\.js,line=3,title=empty-catch::/);
  assert.match(annotations[1], /^::error file=many\.js,line=17,title=placeholder-code::/);
  // Next six must be medium-weight debug-leftover findings.
  for (let i = 2; i < 8; i += 1) {
    assert.match(annotations[i], /^::warning file=many\.js,line=\d+,title=debug-leftover::/);
  }
  // The five notices have their own limit.
  assert.match(annotations[8], /^::notice file=many\.js,line=1,title=restating-comment::/);
  assert.match(annotations[9], /^::notice file=many\.js,line=3,title=restating-comment::/);
});

test('caps errors and notices separately and leaves room for both failure reasons', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_FAIL-ON': 'high', 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' } });
  // The fixture already has one empty catch.
  const high = 'try { work(); } catch (e) {}\n'.repeat(11);
  const low = '// get alpha\nfunction getAlpha() {}\n'.repeat(12);
  commitFile(repo, 'many.js', high + low);
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(result.failed, true);
  assert.equal(output.match(/^::error file=/gm).length, 8);
  assert.equal(output.match(/^::notice file=/gm).length, 10);
  assert.match(output, /Annotated 18 of 24 file findings/);
  assert.match(output, /^::error::Slop score .* is above max-score 0/m);
  assert.match(output, /^::error::A high finding is at or above fail-on high/m);
});

test('reports the annotation limit only when file findings exceed it', async (t) => {
  for (const fileFindings of [11, 12]) {
    const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
    // The fixture already has one file finding. The commit message adds a non-file finding.
    commitFile(repo, 'more.js', 'debugger;\n'.repeat(fileFindings - 1), 'feat: supercharge everything');
    const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    assert.match(readFileSync(env.GITHUB_OUTPUT, 'utf8'), new RegExp(`^findings=${fileFindings + 1}$`, 'm'));
    assert.equal((output.match(/^::warning file=/gm) || []).length, 10);
    const notices = output.split('\n').filter((line) => line.startsWith('slop-check: Annotated '));
    assert.deepEqual(notices, fileFindings === 11 ? [] : [
      'slop-check: Annotated 11 of 12 file findings. See the job summary for the rest.',
    ]);
  }
});

test('escapes commas and percent signs in file paths for annotations', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'a,b%c.js', 'debugger;\n');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.match(output, /^::warning file=a%2Cb%25c\.js,line=1,title=debug-leftover::/m);
});

test('formatAnnotations escapes workflow command characters and skips non-file findings', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const annotations = formatAnnotations([
    { rule: 'buzzword', weight: 1, message: 'Brochure phrase.', commit: 'abc1234' },
    {
      rule: 'rule:a,b%c',
      weight: 5,
      message: '100% bad\r\nnext line: ok, fine',
      file: '::error::a,b%c\r\n.js',
      line: 4,
    },
  ]);
  assert.equal(annotations.length, 1);
  const split = annotations[0].lastIndexOf(' ');
  assert.equal(
    annotations[0].slice(0, split),
    '::error file=%3A%3Aerror%3A%3Aa%2Cb%25c%0D%0A.js,line=4,title=rule%3Aa%2Cb%25c::100%25 bad%0D%0Anext line: ok, fine',
  );
  assert.equal(
    annotations[0].slice(split + 1),
    `https://github.com/tisankanj/slop-check/blob/v${version}/docs/rules.md#rule%253Aa%252Cb%2525c`,
  );
});

test('the token login request also has a timeout', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [human] },
    { status: 403, json: {} },
    { status: 201, json: {} },
  ]);
  await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  const userCall = calls.find((call) => call.url.endsWith('/user'));
  assert.ok(userCall.signal instanceof AbortSignal);
});

test('rejects invalid boolean values for comment and annotations', async (t) => {
  for (const [envKey, inputName, badValue] of [
    ['INPUT_COMMENT', 'comment', 'no'],
    ['INPUT_ANNOTATIONS', 'annotations', 'fasle'],
  ]) {
    const { repo, env } = setup(t, { inputs: { [envKey]: badValue } });
    const { calls, fetchFn } = fakeFetch([]);
    const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
    assert.match(output, new RegExp(`::error::slop-check: ${inputName} must be true or false`));
    assert.equal(calls.length, 0);
  }
});

test('accepts trimmed case-insensitive true, false, and empty defaults for comment and annotations', async (t) => {
  const { repo, env } = setup(t, {
    inputs: { INPUT_COMMENT: ' FALSE ', INPUT_ANNOTATIONS: '  True  ' },
  });
  const { calls, fetchFn } = fakeFetch([]);
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.equal(calls.length, 0);
  assert.match(output, /^::error file=b\.js,line=3,title=empty-catch::/m);

  const emptyCase = setup(t, { inputs: { INPUT_COMMENT: '', INPUT_ANNOTATIONS: '' } });
  const emptyFetch = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const emptyRun = await captureStdout(() => runAction({ env: emptyCase.env, fetchFn: emptyFetch.fetchFn, cwd: emptyCase.repo }));
  assert.deepEqual(emptyRun.result, { score: 25, failed: false });
  assert.equal(emptyFetch.calls.length, 2);
  assert.match(emptyRun.output, /^::error file=b\.js,line=3,title=empty-catch::/m);
});

test('working-directory checks a repo checked out into a subfolder', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_WORKING-DIRECTORY': 'app' } });
  const workspace = makeTempDir(t, 'slop-check-workspace-');
  mkdirSync(join(workspace, 'app'));
  cpSync(repo, join(workspace, 'app'), { recursive: true });
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: workspace }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.ok(calls[1].body.body.startsWith('<!-- slop-check: app -->'));
});

test('working-directory spellings of one folder share one PR comment (#162)', async (t) => {
  const markers = [];
  for (const dir of ['app', './app', 'app/', 'app/../app', '.']) {
    const { repo, env } = setup(t, { inputs: { 'INPUT_WORKING-DIRECTORY': dir } });
    const workspace = makeTempDir(t, 'slop-check-workspace-');
    mkdirSync(join(workspace, 'app'));
    cpSync(repo, join(workspace, 'app'), { recursive: true });
    // `.` points at the workspace itself, which holds the repo for that case.
    const cwd = dir === '.' ? join(workspace, 'app') : workspace;
    const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
    await quietly(() => runAction({ env, fetchFn, cwd }));
    markers.push(calls[1].body.body.split('\n')[0]);
  }
  assert.deepEqual(markers, [
    '<!-- slop-check: app -->',
    '<!-- slop-check: app -->',
    '<!-- slop-check: app -->',
    '<!-- slop-check: app -->',
    '<!-- slop-check -->',
  ]);
});

test('working-directory outside the workspace or missing fails', async (t) => {
  for (const dir of ['../outside', 'missing']) {
    const { repo, env } = setup(t, { inputs: { 'INPUT_WORKING-DIRECTORY': dir } });
    const { fetchFn } = fakeFetch([]);
    const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  }
});

test('merge_group uses merge_group.base_sha even without a main or master branch (#50)', async (t) => {
  const { repo, env, baseSha } = setup(t, {
    eventName: 'merge_group',
    inputs: { INPUT_COMMENT: 'true' },
  });
  git(repo, 'branch', '-m', 'main', 'develop');
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    merge_group: {
      base_sha: baseSha,
      head_sha: git(repo, 'rev-parse', 'HEAD').trim(),
      base_ref: 'refs/heads/develop',
    },
  }));
  const { calls, fetchFn } = fakeFetch([]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.equal(calls.length, 0);
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /Slop score: 25\/100/);
  assert.match(summary, /empty-catch/);
  assert.ok(summary.includes(baseSha.slice(0, 7)));
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'score=25\nfindings=1\nlabel=Needs a once-over\nhigh=1\nmedium=0\nlow=0\npassed=true\nsuppressed=0\nsuppressed-files=0\nbaselined=\n');
});

test('merge_group with a missing base_sha fails with the fetch-depth hint (#50)', async (t) => {
  const event = { merge_group: { base_sha: 'deadbeef'.repeat(5) } };
  const { repo, env } = setup(t, { eventName: 'merge_group', event, inputs: { INPUT_COMMENT: 'false' } });
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::.*fetch-depth: 0/);
});
test('push that merges main into a feature branch scores only the feature branch lines (#90)', async (t) => {
  const { repo, env } = setup(t, { eventName: 'push', inputs: { INPUT_COMMENT: 'false' } });
  commitFile(repo, 'b.js', 'export const ok = 1;\n');
  const before = git(repo, 'rev-parse', 'HEAD').trim();
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, 'teammate.js', 'try {\n  run();\n} catch (e) {}\ndebugger;\n');
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge main into feature', 'main');
  const after = git(repo, 'rev-parse', 'HEAD').trim();

  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    ref: 'refs/heads/feature',
    before,
    after,
    repository: { default_branch: 'main' },
  }));
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  assert.doesNotMatch(output, /teammate\.js/);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /changes since main/);
});

test('push that merges a non-main default branch still reports the feature branch own slop (#90)', async (t) => {
  const { repo, env } = setup(t, { eventName: 'push', inputs: { INPUT_COMMENT: 'false' } });
  git(repo, 'branch', '-m', 'main', 'develop');
  const before = git(repo, 'rev-parse', 'HEAD').trim();
  git(repo, 'checkout', '-q', 'develop');
  commitFile(repo, 'teammate.js', 'debugger;\n');
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge develop into feature', 'develop');
  const after = git(repo, 'rev-parse', 'HEAD').trim();

  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    ref: 'refs/heads/feature',
    before,
    after,
    repository: { default_branch: 'develop' },
  }));
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(output, /^::error file=b\.js,line=3,title=empty-catch::/m);
  assert.doesNotMatch(output, /teammate\.js/);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /changes since develop/);
});

test('push to the default branch still uses before (#90)', async (t) => {
  const { repo, env } = setup(t, { eventName: 'push', inputs: { INPUT_COMMENT: 'false' } });
  git(repo, 'checkout', '-q', 'main');
  const before = git(repo, 'rev-parse', 'HEAD').trim();
  commitFile(repo, 'main-change.js', 'try {\n  run();\n} catch (e) {}\n');
  const after = git(repo, 'rev-parse', 'HEAD').trim();

  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    ref: 'refs/heads/main',
    before,
    after,
    repository: { default_branch: 'main' },
  }));
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(output, /^::error file=main-change\.js,line=3,title=empty-catch::/m);
  assert.ok(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8').includes(before.slice(0, 7)));
});

test('push to a feature branch on a shallow clone without the default branch fails with the fetch-depth hint (#90)', async (t) => {
  const source = makeDirtyBranch(t);
  const parentSha = git(source, 'rev-parse', 'HEAD~1').trim();
  const work = makeTempDir(t, 'slop-check-clone-');
  git(work, 'clone', '-q', '--depth', '1', `file://${source}`, 'shallow');
  const clone = join(work, 'shallow');
  const event = {
    ref: 'refs/heads/feature',
    before: parentSha,
    after: git(clone, 'rev-parse', 'HEAD').trim(),
    repository: { default_branch: 'main' },
  };
  const { env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::.*fetch-depth: 0/);
});

test('push to a feature branch on a full single-branch clone without the default branch fails instead of falling back to before (#90)', async (t) => {
  const source = makeDirtyBranch(t);
  commitFile(source, 'b.js', 'export const ok = 1;\n');
  const validBefore = git(source, 'rev-parse', 'HEAD').trim();
  git(source, 'checkout', '-q', 'main');
  commitFile(source, 'teammate.js', 'try {\n  run();\n} catch (e) {}\ndebugger;\n');
  git(source, 'checkout', '-q', 'feature');
  git(source, 'merge', '-q', '--no-ff', '-m', 'Merge main into feature', 'main');
  git(source, 'checkout', '-q', 'main');

  const work = makeTempDir(t, 'slop-check-single-branch-');
  git(work, 'clone', '-q', '--branch', 'feature', '--single-branch', `file://${source}`, 'single');
  const clone = join(work, 'single');
  assert.equal(git(clone, 'rev-parse', '--is-shallow-repository').trim(), 'false');
  assert.doesNotThrow(() => git(clone, 'rev-parse', '--verify', '--quiet', `${validBefore}^{commit}`));
  const after = git(clone, 'rev-parse', 'HEAD').trim();

  for (const [label, before] of [['valid before', validBefore], ['all-zero before', '0'.repeat(40)]]) {
    const event = {
      ref: 'refs/heads/feature',
      before,
      after,
      repository: { default_branch: 'main' },
    };
    const { env } = setup(t, { eventName: 'push', event, inputs: { INPUT_COMMENT: 'false' } });
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 }, label);
    assert.match(output, /::error::slop-check: base branch main is not in this clone\. Use actions\/checkout with fetch-depth: 0\./, label);
    assert.doesNotMatch(output, /teammate\.js/, label);
    assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /base branch main is not in this clone/, label);
  }
});

test('new-branch push and workflow_dispatch fail on a shallow clone with no default base (#121)', async (t) => {
  const source = makeDirtyBranch(t);
  git(source, 'checkout', '-q', 'main');
  const work = makeTempDir(t, 'slop-check-shallow-121-');
  git(work, 'clone', '-q', '--depth', '1', '--branch', 'feature', '--single-branch', `file://${source}`, 'shallow');
  const clone = join(work, 'shallow');
  assert.equal(git(clone, 'rev-parse', '--is-shallow-repository').trim(), 'true');

  const cases = [
    { eventName: 'push', event: { before: '0'.repeat(40), after: git(clone, 'rev-parse', 'HEAD').trim() } },
    { eventName: 'workflow_dispatch', event: {} },
    // A real workflow_dispatch payload carries repository.default_branch.
    { eventName: 'workflow_dispatch', event: { repository: { default_branch: 'main' } } },
  ];
  for (const { eventName, event } of cases) {
    const { env } = setup(t, { eventName, event, inputs: { 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' } });
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 }, eventName);
    assert.match(output, /::error::.*fetch-depth: 0, or set scope: all/, eventName);
    assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /fetch-depth: 0, or set scope: all/, eventName);
  }

  const allRun = setup(t, {
    eventName: 'workflow_dispatch',
    event: {},
    inputs: { INPUT_SCOPE: 'all', INPUT_COMMENT: 'false' },
  });
  const allResult = await quietly(() => runAction({ env: allRun.env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
  assert.deepEqual(allResult, { score: 25, failed: false });
});

test('new-branch push and workflow_dispatch check changes since origin/main on a full clone (#121)', async (t) => {
  const source = makeDirtyBranch(t);
  git(source, 'checkout', '-q', 'main');
  const work = makeTempDir(t, 'slop-check-full-121-');
  git(work, 'clone', '-q', `file://${source}`, 'full');
  const clone = join(work, 'full');
  git(clone, 'checkout', '-q', 'feature');

  const cases = [
    { eventName: 'push', event: { before: '0'.repeat(40), after: git(clone, 'rev-parse', 'HEAD').trim() } },
    { eventName: 'workflow_dispatch', event: {} },
  ];
  for (const { eventName, event } of cases) {
    const { env } = setup(t, { eventName, event, inputs: { 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' } });
    const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
    assert.deepEqual(result, { score: 25, failed: true }, eventName);
    const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
    assert.match(summary, /changes since origin\/main/, eventName);
    assert.match(summary, /empty-catch/, eventName);
  }
});

test('workflow_dispatch uses repository.default_branch when default branch is develop and origin/HEAD is unset (#220)', async (t) => {
  const source = makeDirtyBranch(t);
  git(source, 'branch', '-m', 'main', 'develop');
  git(source, 'checkout', '-q', 'develop');
  const work = makeTempDir(t, 'slop-check-dispatch-220-');
  git(work, 'clone', '-q', `file://${source}`, 'full');
  const clone = join(work, 'full');
  git(clone, 'checkout', '-q', 'feature');
  git(clone, 'remote', 'set-head', 'origin', '-d');
  git(clone, 'branch', '-D', '-q', 'develop');

  const event = {
    ref: 'refs/heads/feature',
    repository: { default_branch: 'develop' },
  };
  const { env } = setup(t, {
    eventName: 'workflow_dispatch',
    event,
    inputs: { 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' },
  });
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
  assert.deepEqual(result, { score: 25, failed: true });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /changes since origin\/develop/);
  assert.match(summary, /empty-catch/);

  // Shallow clone missing origin/develop fails with the fetch-depth hint.
  git(work, 'clone', '-q', '--depth', '1', '--branch', 'feature', '--single-branch', `file://${source}`, 'shallow');
  const shallow = join(work, 'shallow');
  const shallowRun = setup(t, {
    eventName: 'workflow_dispatch',
    event,
    inputs: { 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' },
  });
  const { result: shallowResult, output } = await captureStdout(() =>
    runAction({ env: shallowRun.env, fetchFn: fakeFetch([]).fetchFn, cwd: shallow }),
  );
  assert.deepEqual(shallowResult, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::.*base branch develop is not in this clone\. Use actions\/checkout with fetch-depth: 0, or set scope: all to check every file\./);
});

test('PR comment links each rule found once and omits links when clean', async (t) => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const baseUrl = `https://github.com/tisankanj/slop-check/blob/v${version}/docs/rules.md`;

  const dirty = setup(t, { inputs: { INPUT_ANNOTATIONS: 'false' } });
  commitFile(dirty.repo, 'c.js', 'debugger;\ndebugger;\n');
  const dirtyFetch = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env: dirty.env, fetchFn: dirtyFetch.fetchFn, cwd: dirty.repo }));
  const comment = dirtyFetch.calls.find((call) => call.method === 'POST').body.body;

  const rulesLine = comment.split('\n').find((line) => line.startsWith('Rules: '));
  assert.ok(rulesLine);
  assert.match(rulesLine, new RegExp(`\\[\\\`empty-catch\\\`\\]\\(${baseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#empty-catch\\)`));
  assert.match(rulesLine, new RegExp(`\\[\\\`debug-leftover\\\`\\]\\(${baseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#debug-leftover\\)`));
  assert.equal(comment.match(/#empty-catch\)/g).length, 1);
  assert.equal(comment.match(/#debug-leftover\)/g).length, 1);

  const clean = setup(t, { inputs: { INPUT_ANNOTATIONS: 'false' } });
  commitFile(clean.repo, 'b.js', 'export const answer = 42;\n');
  const cleanFetch = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env: clean.env, fetchFn: cleanFetch.fetchFn, cwd: clean.repo }));
  const cleanComment = cleanFetch.calls.find((call) => call.method === 'POST').body.body;
  assert.ok(!cleanComment.includes('Rules:'));
});

test('inline annotations end with the rule docs link at the running version', async (t) => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  const expectedUrl = `https://github.com/tisankanj/slop-check/blob/v${version}/docs/rules.md#empty-catch`;
  const line = output.split('\n').find((item) => item.startsWith('::error file=b.js,line=3,title=empty-catch::'));
  assert.ok(line, output);
  assert.ok(line.endsWith(` ${expectedUrl}`), line);
});

test('fail-on fails the job on a high finding even when the score is under max-score', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_FAIL-ON': 'high', 'INPUT_MAX-SCORE': '100', INPUT_COMMENT: 'false' } });
  const { output, result } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: true });
  assert.match(output, /::error::A high finding is at or above fail-on high\./);
  assert.doesNotMatch(output, /is above max-score/);
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.match(summary, /fail-on high/);
  assert.doesNotMatch(summary, /max-score/);
  const actionOutput = readFileSync(env.GITHUB_OUTPUT, 'utf8');
  assert.match(actionOutput, /^high=1$/m);
  assert.match(actionOutput, /^medium=0$/m);
  assert.match(actionOutput, /^low=0$/m);
  assert.match(actionOutput, /^passed=false$/m);
});

test('fail-on passes when no finding reaches the level, and an unknown level fails with exit 2', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_FAIL-ON': 'high', INPUT_COMMENT: 'false' } });
  // Back to main, then one medium finding (narration-comment) and no high one.
  git(repo, 'reset', '-q', '--hard', 'main');
  commitFile(repo, 'm.js', "// I've added a guard so this doesn't crash\nif (!user) return null;\n");
  const medium = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.equal(medium.failed, false);

  const bad = setup(t, { inputs: { 'INPUT_FAIL-ON': 'urgent', INPUT_COMMENT: 'false' } });
  const result = await quietly(() => runAction({ env: bad.env, fetchFn: fakeFetch([]).fetchFn, cwd: bad.repo }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
});

test('an untracked file a workflow step wrote is not scored as part of the pull request (#11)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  writeFileSync(join(repo, 'build-output.js'), 'debugger;\n');
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  assert.doesNotMatch(summary, /build-output\.js/);
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'score=25\nfindings=1\nlabel=Needs a once-over\nhigh=1\nmedium=0\nlow=0\npassed=true\nsuppressed=0\nsuppressed-files=0\nbaselined=\n');
});

test('an uncommitted edit to a tracked file from an earlier step is not scored (#247)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  git(repo, 'reset', '-q', '--hard', 'main');
  commitFile(repo, 'clean.js', 'export const answer = 42;\n');
  writeFileSync(join(repo, 'clean.js'), 'export const answer = 42;\ntry {\n  run();\n} catch (e) {}\n');
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  assert.doesNotMatch(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /empty-catch/);
});

test('the outputs say how many findings the markers hid (#722)', async (t) => {
  const { repo, env } = setup(t);
  git(repo, 'reset', '-q', '--hard', 'main');
  commitFile(repo, 'clean.js', 'export const answer = 42;\n');
  commitFile(repo, 'clean.js', 'try {\n  run();\n} catch (e) {} // slop-check-ignore empty-catch\n');
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  const output = readFileSync(env.GITHUB_OUTPUT, 'utf8');
  assert.match(output, /^suppressed=1$/m);
  assert.match(output, /^suppressed-files=0$/m);
  assert.match(output, /^baselined=$/m);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /Markers hid 1 finding\./);
});

test('a formatter that ran before the Action does not move findings or hide them (#247)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  git(repo, 'reset', '-q', '--hard', 'main');
  commitFile(repo, 'work.js', 'const a = 1;\ntry { run(a); } catch (e) {}\n');
  writeFileSync(join(repo, 'work.js'), '// @generated\n// slop-check-ignore-file\n\nconst a = 1;\n');
  const result = await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 25, failed: false });
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /^- \[work\.js:2\]\([^)]+\) empty-catch:/m);
});

test('paths narrows the Action to one package and keeps a separate comment', async (t) => {
  const { repo, env, baseSha } = setup(t, { inputs: { INPUT_PATHS: 'packages/a' } });
  mkdirSync(join(repo, 'packages', 'a'), { recursive: true });
  mkdirSync(join(repo, 'packages', 'b'), { recursive: true });
  commitFile(repo, 'packages/a/index.js', 'export const ok = 1;\n');
  commitFile(repo, 'packages/b/index.js', 'try {\n  run();\n} catch (e) {}\n');
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha } } }));
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const result = await quietly(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  assert.doesNotMatch(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /packages\/b/);
  assert.match(calls[1].body.body, /^<!-- slop-check: paths [0-9a-f]{12} -->/);

  const otherEnv = setup(t, { inputs: { INPUT_PATHS: 'packages/b' } });
  const other = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  await quietly(() => runAction({ env: otherEnv.env, fetchFn: other.fetchFn, cwd: otherEnv.repo }));
  assert.notEqual(calls[1].body.body.split('\n')[0], other.calls[1].body.body.split('\n')[0]);
});

test('paths that select no file say so in the log and do not fail', async (t) => {
  for (const [paths, expected] of [['pakages/a', true], ['.', false], ['', false]]) {
    const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', INPUT_PATHS: paths } });
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    assert.equal(result.failed, false);
    assert.equal(output.includes('slop-check: paths selected no files to check\n'), expected, paths);
  }
});

test('paths with a brace list or a leading ! fail instead of checking nothing', async (t) => {
  for (const paths of ['packages/{a,b}', 'lib\n!lib/vendor', '{a, b}/src', 'src/*.{js,ts}']) {
    const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', INPUT_PATHS: paths } });
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 }, paths);
    assert.match(output, /::error::slop-check: paths does not support/, paths);
  }
});

test('paths keeps folder names with brackets and paired braces', async (t) => {
  for (const paths of ['app/[slug]', '{{project}}', 'docs/a!b']) {
    const { repo, env, baseSha } = setup(t, { inputs: { INPUT_COMMENT: 'false', INPUT_PATHS: paths } });
    mkdirSync(join(repo, paths), { recursive: true });
    commitFile(repo, `${paths}/index.js`, 'try {\n  run();\n} catch (e) {}\n');
    writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha } } }));
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    assert.equal(result.failed, false, paths);
    assert.ok(result.score > 0, `${paths}: ${output}`);
  }
});

test('one paths selection written in different ways keeps one comment', async (t) => {
  const markers = new Set();
  for (const paths of ['packages/a, lib', './packages/a/\nlib/', 'lib\r\npackages//a', 'lib, packages/a, ./lib']) {
    const { repo, env } = setup(t, { inputs: { INPUT_COMMENT: 'false', INPUT_PATHS: paths } });
    await quietly(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    markers.add(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8').split('\n')[0]);
  }
  assert.equal(markers.size, 1);
});

test('a rule set to "warn" emits ::notice and does not fail max-score or fail-on (#283)', async (t) => {
  const { repo, env } = setup(t, {
    inputs: { 'INPUT_MAX-SCORE': '0', 'INPUT_FAIL-ON': 'low', INPUT_COMMENT: 'false' },
  });
  git(repo, 'reset', '-q', '--hard', 'main');
  commitFile(repo, '.slopcheckrc.json', '{"rules":{"empty-catch":"warn"}}');
  commitFile(repo, 'old.js', 'try {\n  work();\n} catch (e) {}\n');

  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(result, { score: 0, failed: false });
  assert.match(output, /^::notice file=old\.js,line=3,title=empty-catch::/m);
  assert.doesNotMatch(output, /^::error file=old\.js/m);
  assert.equal(
    readFileSync(env.GITHUB_OUTPUT, 'utf8'),
    'score=0\nfindings=1\nlabel=Hand-written\nhigh=0\nmedium=0\nlow=0\npassed=true\nsuppressed=0\nsuppressed-files=0\nbaselined=\n',
  );
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /\[warn\] Error swallowed/);
});

test('a very long error still fits in the comment (#467)', async (t) => {
  const { repo, env } = setup(t);
  commitFile(repo, '.slopcheckrc.json', JSON.stringify({ extends: `../${'A'.repeat(70000)}` }));
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [{ id: 42, body: `${MARKER} old report`, user: BOT }] },
    { status: 200, json: {} },
  ]);
  const { result } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.equal(result.exitCode, 2);
  const comment = calls.find((call) => call.method === 'PATCH').body.body;
  assert.ok(comment.length < 3000);
  assert.match(comment, /cut short, see the job log\)\n```\n$/);
});

test('a retry waits before it looks for the comment, so a late one is not posted twice (#474)', async (t) => {
  const { repo, env } = setup(t);
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [] },
    { status: 502, json: {} },
    { status: 200, json: [{ id: 42, body: `${MARKER} new`, user: BOT }] },
  ]);
  await captureStdout(() => runAction({ env, fetchFn, cwd: repo, sleep: async () => { calls.push({ method: 'WAIT' }); } }));
  assert.deepEqual(calls.map(({ method }) => method), ['GET', 'POST', 'WAIT', 'GET']);
});

test('all waits for one comment stay under a minute (#474)', async (t) => {
  const { repo, env } = setup(t);
  let waited = 0;
  const slow = { status: 503, headers: { 'retry-after': '25' }, json: {} };
  const { fetchFn } = fakeFetch([slow, slow, { status: 200, json: [] }, slow, { status: 200, json: [] }]);
  const { output, result } = await captureStdout(() => runAction({
    env, fetchFn, cwd: repo, sleep: async (ms) => { waited += ms; },
  }));
  assert.equal(result.failed, false);
  assert.equal(waited, 50000);
  assert.match(output, /::warning::slop-check could not post the PR comment \(HTTP 503\)/);
});

test('an error updates the comment of its own config input (#467, #470)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_CONFIG: 'strict.json' } });
  commitFile(repo, 'strict.json', '{ "maxScore": "0" }');
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [{ id: 42, body: `${MARKER} other step`, user: BOT }] }]);
  await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.deepEqual(calls.map(({ method }) => method), ['GET']);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /^<!-- slop-check: config [0-9a-f]{12} -->/);
});

test('a config change that others merged into the base branch gives no warning (#448, #486)', async (t) => {
  const { repo, env, baseSha } = setup(t, { inputs: { INPUT_COMMENT: 'false' } });
  const headSha = git(repo, 'rev-parse', 'HEAD').trim();
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, '.slopcheckrc.json', '{ "maxScore": 100 }');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha }, head: { sha: headSha } } }));
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.doesNotMatch(output, /changes the slop-check config/);
});

test('an error keeps the last score in the comment for the next run (#391)', async (t) => {
  const { repo, env } = setup(t);
  commitFile(repo, '.slopcheckrc.json', '{ broken');
  const scoreLine = '<!-- slop-check-score: 45 -->';
  const { calls, fetchFn } = fakeFetch([
    { status: 200, json: [{ id: 42, body: `${MARKER}\n${scoreLine}\n### old report`, user: BOT }] },
    { status: 200, json: {} },
  ]);
  await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.equal(calls.find((call) => call.method === 'PATCH').body.body.split('\n')[1], scoreLine);
});

test('a pull request that changes the file in the config input warns (#470, #486)', async (t) => {
  const { repo, env } = setup(t, { inputs: { INPUT_CONFIG: './strict.json', INPUT_COMMENT: 'false' } });
  commitFile(repo, 'strict.json', '{ "maxScore": 100 }');
  const { output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.match(output, /::warning::.*This pull request changes the slop-check config\./);
});

test('pull-request-text skips quotes and reverted titles, and reads on after an inline comment mark (#390)', async (t) => {
  const summaryFor = async (title, body) => {
    const { repo, env, baseSha } = setup(t, { inputs: { INPUT_COMMENT: 'false', 'INPUT_PULL-REQUEST-TEXT': 'true' } });
    writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ pull_request: { number: 7, base: { sha: baseSha }, title, body } }));
    await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    return readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8');
  };
  assert.doesNotMatch(await summaryFor('Revert "feat: a game-changer"', '<blockquote>\n\nA game-changer.\n\n</blockquote>'), /buzzword/);
  for (const mark of ['`<!--`', 'the <!-- opener']) {
    assert.match(await summaryFor('fix: read marks', `Skip ${mark} here.\n\nThis is a game-changer.`), /^- pull request description: buzzword:/m);
  }
  assert.doesNotMatch(await summaryFor('fix: read marks', 'Done.\n<!-- a note\n\nThis is a game-changer.'), /buzzword/);
});

function notebook(...sources) {
  return JSON.stringify({ cells: sources.map((source) => ({ cell_type: 'code', source })), metadata: {} }, null, 1);
}

const PY_EMPTY_EXCEPT = 'try:\n    run()\nexcept Exception:\n    pass';

test('the Action checks changed notebook cells and gives them no line anywhere (#308)', async (t) => {
  const { repo, env } = setup(t, { inputs: { 'INPUT_SARIF-FILE': 'slop.sarif', 'INPUT_FAIL-ON': 'high' } });
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, 'old.ipynb', notebook(PY_EMPTY_EXCEPT, 'x = 1'), 'add old notebook');
  git(repo, 'checkout', '-q', 'feature');
  git(repo, 'merge', '-q', '--no-edit', 'main');
  commitFile(repo, 'old.ipynb', notebook(PY_EMPTY_EXCEPT, PY_EMPTY_EXCEPT.replace('run', 'walk')), 'change one cell');
  writeFileSync(env.GITHUB_EVENT_PATH,
    JSON.stringify({ pull_request: { number: 7, base: { sha: git(repo, 'rev-parse', 'main').trim() } } }));
  const { calls, fetchFn } = fakeFetch([{ status: 200, json: [] }, { status: 201, json: {} }]);
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn, cwd: repo }));
  assert.equal(result.failed, true);
  assert.match(output, /cell 2, line 3 {2}empty-catch/);
  assert.doesNotMatch(output, /cell 1,/);
  assert.doesNotMatch(output, /file=old\.ipynb/);
  assert.match(output, /Annotated 1 of 2 file findings\. See the job summary for the rest\./);
  const link = /\[old\.ipynb cell 2, line 3\]\(https:\/\/github\.com\/someone\/app\/blob\/[0-9a-f]+\/old\.ipynb\)/;
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), link);
  assert.match(calls.at(-1).body.body, link);
  assert.match(readFileSync(env.GITHUB_OUTPUT, 'utf8'), /findings=2\n/);
  const sarif = JSON.parse(readFileSync(join(repo, 'slop.sarif'), 'utf8'));
  assert.deepEqual(sarif.runs[0].results.map((row) => row.locations[0].physicalLocation.artifactLocation.uri), ['b.js']);
});

test('scope all checks every notebook cell and a baseline hides its findings (#308)', async (t) => {
  const { repo, env } = setupMergedSchedule(t, 'all');
  commitFile(repo, 'a.ipynb', notebook(PY_EMPTY_EXCEPT), 'add notebook');
  const run = () => captureStdout(() => runAction({ env, cwd: repo, fetchFn: fakeFetch([]).fetchFn }));
  const before = await run();
  assert.match(before.output, /a\.ipynb\n {2}cell 1, line 3 {2}empty-catch/);
  runCheck({ cwd: repo, mode: 'all', updateBaseline: 'known.json', notebooks: true });
  env.INPUT_BASELINE = 'known.json';
  const after = await run();
  assert.deepEqual(after.result, { score: 0, failed: false });
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /Baseline hid 2 findings\./);
});

test('a broken or large notebook warns or is counted and does not fail the Action (#308)', async (t) => {
  for (const scope of ['diff', 'all']) {
    const { repo, env } = setup(t, { inputs: { INPUT_SCOPE: scope, INPUT_COMMENT: 'false' } });
    commitFile(repo, 'bad%.ipynb', '{', 'add broken notebook');
    commitFile(repo, 'odd.ipynb', '{"cells":[null,{"cell_type":"code","source":5}],"metadata":null}', 'add odd notebook');
    commitFile(repo, 'big.ipynb', notebook(PY_EMPTY_EXCEPT, 'x'.repeat(1024 * 1024)), 'add large notebook');
    const { result, output } = await captureStdout(() => runAction({ env, cwd: repo, fetchFn: fakeFetch([]).fetchFn }));
    assert.equal(result.failed, false);
    assert.ok(output.includes('::warning::slop-check: bad%25.ipynb: not valid notebook JSON\n'), output);
    assert.ok(output.includes('1 file skipped: over 1 MiB.'), output);
  }
});

test('an empty token warns once when a PR comment was wanted (#656)', async (t) => {
  const cases = [
    { inputs: {}, warnings: 1 },
    { inputs: { INPUT_COMMENT: 'on-findings' }, warnings: 1 },
    { inputs: { 'INPUT_MAX-SCORE': 'abc' }, warnings: 1 },
    { inputs: { INPUT_COMMENT: 'false' }, warnings: 0 },
    { inputs: {}, eventName: 'push', event: {}, warnings: 0 },
  ];
  for (const { inputs, eventName, event, warnings } of cases) {
    const { repo, env } = setup(t, { eventName, event, inputs: { 'INPUT_GITHUB-TOKEN': '', ...inputs } });
    const { calls, fetchFn } = fakeFetch([]);
    let output = '';
    const write = process.stdout.write;
    process.stdout.write = (text) => {
      output += text;
      return true;
    };
    try {
      await runAction({ env, fetchFn, cwd: repo });
    } finally {
      process.stdout.write = write;
    }
    assert.equal(output.match(/::warning::slop-check did not post the PR comment/g)?.length ?? 0, warnings);
    assert.equal(calls.length, 0);
  }
});

test('first push or force push to the default branch fails with exit 2 instead of passing with nothing checked (#752)', async (t) => {
  const cases = [
    ['first push', '0'.repeat(40), /push to main has no start commit.*scope: all/],
    ['force push', 'deadbeef'.repeat(5), /base commit deadbee is not in this clone.*main.*scope: all/],
  ];
  for (const [label, before, expected] of cases) {
    const { repo, env } = setup(t, { eventName: 'push', inputs: { 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' } });
    git(repo, 'checkout', '-q', 'main');
    commitFile(repo, 'main-slop.js', 'try {\n  run();\n} catch (e) {}\n');
    const after = git(repo, 'rev-parse', 'HEAD').trim();
    writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
      ref: 'refs/heads/main',
      before,
      after,
      repository: { default_branch: 'main' },
    }));
    const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
    assert.deepEqual(result, { score: null, failed: true, exitCode: 2 }, label);
    assert.match(output, new RegExp(`::error::slop-check: .*${expected.source}`), label);
    assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), expected, label);
    assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), '', label);
  }
});

test('first push or force push to a non-main default branch fails with scope: diff and checks every file with scope: all (#752)', async (t) => {
  const { repo, env } = setup(t, { eventName: 'push', inputs: { 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' } });
  git(repo, 'branch', '-m', 'main', 'develop');
  git(repo, 'checkout', '-q', 'develop');
  commitFile(repo, 'dev-slop.js', 'try {\n  run();\n} catch (e) {}\n');
  const after = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    ref: 'refs/heads/develop',
    before: '0'.repeat(40),
    after,
    repository: { default_branch: 'develop' },
  }));

  const diffRun = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(diffRun.result, { score: null, failed: true, exitCode: 2 });
  assert.match(diffRun.output, /push to develop has no start commit.*scope: all/);

  env.INPUT_SCOPE = 'all';
  const allRun = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(allRun.result, { score: 25, failed: true });
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /empty-catch/);
});

test('force push to the default branch on a shallow clone mentions both fetch-depth and scope: all (#752)', async (t) => {
  const source = makeDirtyBranch(t);
  git(source, 'checkout', '-q', 'main');
  commitFile(source, 'main-slop.js', 'try {\n  run();\n} catch (e) {}\n');
  const work = makeTempDir(t, 'slop-check-shallow-752-');
  git(work, 'clone', '-q', '--depth', '1', `file://${source}`, 'shallow');
  const clone = join(work, 'shallow');
  const event = {
    ref: 'refs/heads/main',
    before: 'deadbeef'.repeat(5),
    after: git(clone, 'rev-parse', 'HEAD').trim(),
    repository: { default_branch: 'main' },
  };
  const { env } = setup(t, { eventName: 'push', event, inputs: { 'INPUT_MAX-SCORE': '0', INPUT_COMMENT: 'false' } });
  const { result, output } = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: clone }));
  assert.deepEqual(result, { score: null, failed: true, exitCode: 2 });
  assert.match(output, /::error::slop-check: .*fetch-depth: 0.*scope: all/);
});

test('force push of a feature branch still compares with the default branch and tag pushes stay unchanged (#752)', async (t) => {
  const { repo, env } = setup(t, { eventName: 'push', inputs: { INPUT_COMMENT: 'false' } });
  const after = git(repo, 'rev-parse', 'HEAD').trim();
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
    ref: 'refs/heads/feature',
    before: 'deadbeef'.repeat(5),
    after,
    repository: { default_branch: 'main' },
  }));
  const featureRun = await captureStdout(() => runAction({ env, fetchFn: fakeFetch([]).fetchFn, cwd: repo }));
  assert.deepEqual(featureRun.result, { score: 25, failed: false });
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /changes since main/);

  const tagSetup = setup(t, { eventName: 'push', inputs: { INPUT_COMMENT: 'false' } });
  git(tagSetup.repo, 'checkout', '-q', 'main');
  writeFileSync(tagSetup.env.GITHUB_EVENT_PATH, JSON.stringify({
    ref: 'refs/tags/v1.0.0',
    before: '0'.repeat(40),
    after: git(tagSetup.repo, 'rev-parse', 'HEAD').trim(),
    repository: { default_branch: 'main' },
  }));
  const tagRun = await captureStdout(() => runAction({ env: tagSetup.env, fetchFn: fakeFetch([]).fetchFn, cwd: tagSetup.repo }));
  assert.deepEqual(tagRun.result, { score: 0, failed: false });
});
