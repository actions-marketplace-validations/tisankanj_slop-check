import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig } from '../src/config.js';
import { RULES } from '../src/rules.js';
import { formatAnnotations } from '../src/report.js';
import { runCheck } from '../src/run.js';
import { commitFile, git, initRepo, makeDirtyBranch, makeRepo, makeTempDir } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/slop-check.js', import.meta.url));

function run(cwd, args, env = {}, input = undefined) {
  const result = spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf8',
    // The test runner sets FORCE_COLOR in a terminal, and these tests compare plain text.
    env: { ...process.env, NO_COLOR: '', FORCE_COLOR: undefined, ...env },
    input,
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('--version prints the package version', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(run(tmpdir(), ['--version']).stdout.trim(), version);
});

test('--help lists every flag', () => {
  const { stdout, code } = run(tmpdir(), ['--help']);
  assert.equal(code, 0);
  for (const flag of ['--staged', '--all', '--baseline', '--update-baseline', '--report-unused-ignores', '--stdin', '--stdin-filename', '--commit-msg', '--quiet', '--stats', '--json', '--badge', '--format', '--output', '--max-score', '--fail-on', '--exit-zero', '--config', '--ignore', '--list-rules', '--init', '--print-config', '--explain', '--no-color', '--help', '--version', '--rule']) {
    assert.ok(stdout.includes(flag), flag);
  }
});

test('--all --stats replaces the details and keeps the score, counts and gates', (t) => {
  const dir = makeDirtyBranch(t);
  const args = ['--all', '--max-score', '0', '--fail-on', 'high'];
  const plain = run(dir, args);
  const summary = run(dir, [...args, '--stats']);
  assert.equal(summary.code, 1);
  assert.equal(summary.stderr, plain.stderr);
  assert.match(summary.stdout, /^empty-catch +1 +1$/m);
  assert.match(summary.stdout, /^b\.js +1 +5$/m);
  assert.equal(summary.stdout.split('Slop score:')[1], plain.stdout.split('Slop score:')[1]);

  const json = run(dir, [...args, '--stats', '--json', '--exit-zero']);
  assert.equal(json.code, 0);
  const { stats, ...report } = JSON.parse(json.stdout);
  assert.equal(report.passed, false);
  assert.deepEqual(report, JSON.parse(run(dir, [...args, '--json']).stdout));
  assert.deepEqual(stats.files, [{ file: 'b.js', findings: 1, points: 5 }]);
});

test('--stats rejects output formats without a stats report', () => {
  for (const args of [['--badge'], ['--format', 'github']]) {
    const result = run(tmpdir(), ['--stats', ...args]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /--stats cannot be combined/);
  }
});

test('--list-rules lists every rule with weight and status', () => {
  const { stdout } = run(tmpdir(), ['--list-rules']);
  const rows = stdout.trim().split('\n');
  assert.equal(rows.length, RULES.length);
  assert.match(stdout, /empty-catch\s+high\s+on/);
  assert.match(stdout, /lint-escape\s+low\s+on/);
  assert.match(stdout, /focused-test\s+high\s+on/);
  assert.match(stdout, /chat-reply-commit\s+medium\s+on/);
  assert.match(stdout, /ai-attribution\s+high\s+off/);
});

test('--list-rules --json includes every rule and its configured status', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{"rules":{"empty-catch":"off"}}');
  const { stdout, code } = run(dir, ['--list-rules', '--json']);
  assert.equal(code, 0);
  const rules = JSON.parse(stdout);
  assert.deepEqual(rules.map((rule) => rule.id), RULES.map((rule) => rule.id));
  const { id, weight, message } = RULES.find((rule) => rule.id === 'empty-catch');
  const version = run(dir, ['--version']).stdout.trim();
  assert.deepEqual(rules.find((rule) => rule.id === id), {
    id, weight, severity: 'high', enabled: false, message,
    docs: `https://github.com/tisankanj/slop-check/blob/v${version}/docs/rules.md#empty-catch`,
  });
  assert.equal(rules.find((rule) => rule.id === 'focused-test').enabled, true);
});

test('a dirty branch prints the score and exits 0', (t) => {
  const { stdout, code } = run(makeDirtyBranch(t), []);
  assert.equal(code, 0);
  assert.match(stdout, /Slop score: 25\/100/);
});

test('--quiet is silent when a run has no findings', (t) => {
  const { code, stdout, stderr } = run(makeRepo(t), ['--staged', '--quiet']);
  assert.equal(code, 0);
  assert.equal(stdout, '');
  assert.equal(stderr, '');
});

test('--quiet prints the normal report when a run has findings', (t) => {
  const dir = makeDirtyBranch(t);
  assert.deepEqual(run(dir, ['--quiet']), run(dir, []));
});

test('--quiet preserves exit codes and diagnostics', (t) => {
  const dir = makeDirtyBranch(t);
  const normal = run(dir, ['--max-score', '0']);
  const quiet = run(dir, ['--quiet', '--max-score', '0']);
  assert.deepEqual(quiet, normal);

  const clean = makeRepo(t);
  const normalWarning = run(clean, ['--all', '--path', 'missing']);
  const quietWarning = run(clean, ['--all', '--path', 'missing', '--quiet']);
  assert.equal(quietWarning.code, normalWarning.code);
  assert.equal(quietWarning.stdout, '');
  assert.equal(quietWarning.stderr, normalWarning.stderr);
});

test('--quiet rejects machine-readable output formats', (t) => {
  const dir = makeRepo(t);
  for (const args of [['--json'], ['--badge'], ['--format', 'gitlab'], ['--format', 'github'], ['--format', 'sarif'], ['--format', 'markdown']]) {
    const result = run(dir, ['--quiet', ...args]);
    assert.equal(result.code, 2, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /--quiet cannot be combined with --json, --badge or --format/);
  }
});

test('--max-score fails when the score is above it', (t) => {
  const fail = run(makeDirtyBranch(t), ['--max-score', '0']);
  assert.equal(fail.code, 1);
  assert.match(fail.stdout, /Score 25 is above the limit of 0\./);

  const pass = run(makeDirtyBranch(t), ['--max-score', '25']);
  assert.equal(pass.code, 0);
  assert.doesNotMatch(pass.stdout, /above the limit/);
});

test('Markdown names only the limits that failed', (t) => {
  const dir = makeDirtyBranch(t);
  const markdown = (...args) => run(dir, ['--format', 'markdown', ...args]).stdout;
  assert.match(markdown('--max-score', '0'), /max-score 0/);
  const severity = markdown('--max-score', '25', '--fail-on', 'high');
  assert.match(severity, /fail-on high/);
  assert.doesNotMatch(severity, /max-score/);
  assert.match(markdown('--max-score', '0', '--fail-on', 'medium'), /max-score 0.*fail-on medium/);
  assert.equal(markdown('--max-score', '25'), markdown());
});

test('--max-score explains the failure on stderr for machine-readable output', (t) => {
  const dir = makeDirtyBranch(t);
  for (const args of [['--format', 'gitlab'], ['--format', 'github'], ['--format', 'sarif'], ['--format', 'markdown'], ['--badge'], ['--json']]) {
    const { code, stderr } = run(dir, [...args, '--max-score', '0']);
    assert.equal(code, 1, args.join(' '));
    assert.match(stderr, /slop-check: score 25 is above --max-score 0/, args.join(' '));
  }

  // The text report already prints the reason, so stderr stays clean there.
  const text = run(dir, ['--max-score', '0']);
  assert.equal(text.code, 1);
  assert.doesNotMatch(text.stderr, /above --max-score/);

  // Under the limit, nothing is printed either.
  const passing = run(dir, ['--json', '--max-score', '25']);
  assert.equal(passing.code, 0);
  assert.doesNotMatch(passing.stderr, /above --max-score/);
});

test('--max-score only accepts digits', (t) => {
  const dir = makeDirtyBranch(t);
  for (const value of ['', '0x1e', '1e1', 'high', '101']) {
    const { code, stderr } = run(dir, ['--max-score', value]);
    assert.equal(code, 2, value);
    assert.match(stderr, /--max-score must be a whole number from 0 to 100/);
  }
  assert.equal(run(dir, ['--max-score', '7']).code, 1);
  assert.equal(run(dir, ['--max-score', ' 7 ']).code, 1);
});

test('--json prints parseable JSON', (t) => {
  const dir = makeDirtyBranch(t);
  const parsed = JSON.parse(run(dir, ['--json']).stdout);
  assert.equal(parsed.score, 25);
  assert.equal(parsed.maxScore, null);
  assert.equal(parsed.passed, true);
  assert.equal(parsed.findings[0].rule, 'empty-catch');

  const failing = run(dir, ['--max-score', '10', '--json']);
  assert.equal(failing.code, 1);
  const failJson = JSON.parse(failing.stdout);
  assert.equal(failJson.maxScore, 10);
  assert.equal(failJson.passed, false);

  const passing = run(dir, ['--max-score', '25', '--json']);
  assert.equal(passing.code, 0);
  const passJson = JSON.parse(passing.stdout);
  assert.equal(passJson.maxScore, 25);
  assert.equal(passJson.passed, true);
});

test('--badge prints only the badge', (t) => {
  assert.equal(
    run(makeDirtyBranch(t), ['--badge']).stdout,
    '[![slop score](https://img.shields.io/badge/slop_score-25-yellow)](https://github.com/tisankanj/slop-check)\n',
  );
});

test('FORCE_COLOR enables colour in a pipe unless explicitly disabled', (t) => {
  const dir = makeDirtyBranch(t);
  const forced = { FORCE_COLOR: '1' };
  const plain = run(dir, [], { FORCE_COLOR: '' }).stdout;
  assert.ok(!plain.includes('\x1b['));
  for (const value of ['1', '0', 'yes']) {
    assert.ok(run(dir, [], { FORCE_COLOR: value }).stdout.includes('\x1b['), value);
  }
  assert.equal(run(dir, ['--no-color'], forced).stdout, plain);
  assert.equal(run(dir, [], { ...forced, NO_COLOR: '1' }).stdout, plain);
});

test('FORCE_COLOR leaves non-text reports uncoloured', (t) => {
  const dir = makeDirtyBranch(t);
  for (const args of [['--json'], ['--badge'], ['--format', 'gitlab'], ['--format', 'github'], ['--format', 'sarif'], ['--format', 'markdown']]) {
    const { code, stdout } = run(dir, args, { FORCE_COLOR: '1' });
    assert.equal(code, 0);
    assert.ok(!stdout.includes('\x1b['), args.join(' '));
  }
});

test('NO_COLOR and --no-color turn colour off', (t) => {
  assert.ok(!run(makeDirtyBranch(t), [], { NO_COLOR: '1' }).stdout.includes('\x1b['));
  assert.ok(!run(makeDirtyBranch(t), ['--no-color']).stdout.includes('\x1b['));
});

test('outside a git repo it exits 2 with one line', (t) => {
  const dir = makeTempDir(t, 'slop-check-cli-');
  const { code, stderr } = run(dir, []);
  assert.equal(code, 2);
  assert.equal(stderr, 'slop-check: not inside a git repository\n');
});

test('an unknown flag exits 2', () => {
  const { code, stderr } = run(tmpdir(), ['--nope']);
  assert.equal(code, 2);
  assert.match(stderr, /^slop-check: /);
});

test('--output writes SARIF in the current folder and keeps the text log on a failed limit', (t) => {
  const dir = join(makeDirtyBranch(t), 'reports');
  mkdirSync(dir);
  const args = ['--max-score', '0'];
  const plain = run(dir, args);
  const result = run(dir, [...args, '--format', 'sarif', '--output', 'slop.sarif']);
  assert.equal(result.code, 1);
  assert.equal(result.stdout, plain.stdout);
  assert.equal(result.stderr, plain.stderr);
  const sarif = JSON.parse(readFileSync(join(dir, 'slop.sarif'), 'utf8'));
  assert.ok(sarif.runs[0].results.length > 0);
});

test('--output saves the selected report and keeps color on the terminal only', (t) => {
  const dir = makeDirtyBranch(t);
  const file = join(makeTempDir(t, 'slop-check-reports-'), 'report.txt');
  const forced = { FORCE_COLOR: '1' };
  const log = run(dir, [], forced).stdout;
  for (const args of [[], ['--json'], ['--badge'], ['--format', 'gitlab'], ['--format', 'github'], ['--format', 'markdown']]) {
    const expected = run(dir, args).stdout;
    const result = run(dir, [...args, `--output=${file}`], forced);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, log);
    assert.equal(readFileSync(file, 'utf8'), expected);
  }
});

test('--output skips its previous untracked report but still checks other untracked files', (t) => {
  const dir = makeDirtyBranch(t);
  writeFileSync(join(dir, 'other.js'), 'try { run(); } catch (e) {}\n');
  const args = ['--max-score', '0', '--output', 'report.txt'];
  const first = run(dir, args);
  assert.equal(first.code, 1);
  assert.match(first.stdout, /other\.js/);
  assert.deepEqual(run(dir, args), first);
});

test('--output reports a missing parent folder even with --exit-zero', (t) => {
  const result = run(makeDirtyBranch(t), ['--output', 'missing/report', '--exit-zero']);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /^slop-check: .*missing\/report/);
  assert.doesNotMatch(result.stderr, /\n    at /);
});

test('--output is an error with a flag that runs no check', (t) => {
  const dir = makeDirtyBranch(t);
  for (const args of [['--list-rules', '--json'], ['--explain', 'buzzword'], ['--init']]) {
    const { code, stdout, stderr } = run(dir, [...args, '--output', 'report.txt']);
    assert.equal(code, 2, args[0]);
    assert.equal(stdout, '');
    assert.match(stderr, /--output only works with a check/);
    assert.ok(!existsSync(join(dir, 'report.txt')));
  }
  assert.ok(!existsSync(join(dir, '.slopcheckrc.json')));
});

test('--output never replaces the baseline of the same run', (t) => {
  const dir = makeDirtyBranch(t);
  const saved = run(dir, ['--all', '--update-baseline', 'base.json']);
  assert.equal(saved.code, 0, saved.stderr);
  const before = readFileSync(join(dir, 'base.json'), 'utf8');
  for (const flag of ['--baseline', '--update-baseline']) {
    const { code, stderr } = run(dir, ['--all', flag, 'base.json', '--output', './base.json']);
    assert.equal(code, 2, flag);
    assert.match(stderr, /two different files/);
    assert.equal(readFileSync(join(dir, 'base.json'), 'utf8'), before);
  }
});

test('--output never replaces the config baseline (#720)', (t) => {
  const dir = makeDirtyBranch(t);
  const sub = join(dir, 'pkg');
  mkdirSync(sub);
  assert.equal(run(dir, ['--all', '--update-baseline', 'base.json']).code, 0);
  const before = readFileSync(join(dir, 'base.json'), 'utf8');
  writeFileSync(join(dir, '.slopcheckrc.json'), '{"baseline":"base.json"}');

  const cases = [
    [dir, 'base.json', '--all'], [dir, './base.json', '--all'], [sub, '../base.json', '--all'],
    [dir, 'base.json', '--staged'], [dir, 'base.json', 'main'],
  ];
  for (const [cwd, out, mode] of cases) {
    const { code, stderr } = run(cwd, [mode, '--json', '--output', out]);
    assert.equal(code, 2, `${cwd} ${out} ${mode}`);
    assert.match(stderr, /two different files/);
    assert.equal(readFileSync(join(dir, 'base.json'), 'utf8'), before);
  }

  const subOut = run(sub, ['--all', '--json', '--output', 'base.json']);
  assert.equal(subOut.code, 0, subOut.stderr);
  assert.equal(JSON.parse(readFileSync(join(sub, 'base.json'), 'utf8')).baselined, 1);
  assert.equal(readFileSync(join(dir, 'base.json'), 'utf8'), before);

  const other = run(dir, ['--all', '--json', '--output', 'other.json']);
  assert.equal(other.code, 0, other.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, 'other.json'), 'utf8')).baselined, 1);
  assert.equal(readFileSync(join(dir, 'base.json'), 'utf8'), before);
});

test('--output does not write through a link', { skip: process.platform === 'win32' }, (t) => {
  const dir = makeDirtyBranch(t);
  writeFileSync(join(dir, 'notes.txt'), 'keep me\n');
  symlinkSync('notes.txt', join(dir, 'report.txt'));
  const { code, stderr } = run(dir, ['--output', 'report.txt']);
  assert.equal(code, 2);
  assert.match(stderr, /must be a regular file/);
  assert.equal(readFileSync(join(dir, 'notes.txt'), 'utf8'), 'keep me\n');
});

test('--format gitlab prints a GitLab Code Quality report', (t) => {
  const { stdout, code } = run(makeDirtyBranch(t), ['--format', 'gitlab']);
  assert.equal(code, 0);
  const report = JSON.parse(stdout);
  assert.ok(report.length > 0);
  assert.ok(report.every((entry) => entry.check_name && entry.location.path));
});

test('--format github matches the Action annotation format', (t) => {
  const dir = makeDirtyBranch(t);
  const result = runCheck({ cwd: dir, mode: 'branch', config: loadConfig(dir) });
  const expected = formatAnnotations(result.findings);
  const { stdout, code } = run(dir, ['--format', 'github']);
  assert.equal(code, 0);
  assert.equal(stdout, `${expected.join('\n')}\n`);
});

test('--format github escapes workflow command characters', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a,b%c.js', 'debugger;\n');
  const { stdout, code } = run(dir, ['--all', '--format', 'github']);
  assert.equal(code, 0);
  assert.match(stdout, /^::warning file=a%2Cb%25c\.js,line=1,title=debug-leftover::/m);
  assert.doesNotMatch(stdout, /^::warning file=a,b%c\.js,/m);
});

test('--format github limits annotations and reports omitted findings', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'many.js', 'debugger;\n'.repeat(12));
  const { stdout, code } = run(dir, ['--all', '--format', 'github']);
  const annotations = stdout.match(/^::(?:error|warning|notice) file=.*$/gm) || [];
  assert.equal(code, 0);
  assert.equal(annotations.length, 10);
  assert.match(stdout, /slop-check: Annotated 10 of 12 file findings\. Run slop-check without --format to see the rest\./);
  assert.doesNotMatch(stdout, /job summary/);
});

test('--format github prints the same annotations as the Action when both are cut (#376)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'many.js', `${'debugger;\n'.repeat(12)}${'try { a(); } catch (e) {}\n'.repeat(9)}`);
  const isAnnotation = (line) => line.startsWith('::');
  const action = formatAnnotations(runCheck({ cwd: dir, mode: 'all' }).findings).filter(isAnnotation);
  const { stdout } = run(dir, ['--all', '--format', 'github']);
  assert.deepEqual(stdout.split('\n').filter(isAnnotation), action);
  assert.equal(action.filter((line) => line.startsWith('::error')).length, 8);
  assert.equal(action.filter((line) => line.startsWith('::warning')).length, 10);
});

test('--format github prints nothing when there are no findings', (t) => {
  const { stdout, code } = run(makeRepo(t), ['--all', '--format', 'github']);
  assert.equal(code, 0);
  assert.equal(stdout, '');
});

test('an unknown --format, or --format with --json or --badge, exits 2', (t) => {
  const dir = makeDirtyBranch(t);
  const unknown = run(dir, ['--format', 'xml']);
  assert.equal(unknown.code, 2);
  assert.equal(unknown.stderr, 'slop-check: unknown --format "xml". Use --format gitlab, --format github, --format sarif, --format markdown or --format junit.\n');
  for (const flag of ['--json', '--badge']) {
    const both = run(dir, ['--format', 'gitlab', flag]);
    assert.equal(both.code, 2);
    assert.equal(both.stderr, 'slop-check: use only one of --format, --json and --badge\n');
  }
  assert.equal(run(dir, ['--gitlab']).code, 2);
  assert.equal(run(dir, ['--sarif']).code, 2);
});

test('positionals that are paths give a --path hint without changing base errors', (t) => {
  const dir = makeRepo(t);
  const src = join(dir, 'src');
  mkdirSync(src);
  writeFileSync(join(src, 'b.js'), 'const b = 2;\n');
  for (const [cwd, args, message] of [
    [dir, ['src/b.js'], /unknown base "src\/b.js"/],
    [dir, ['--staged', 'src/b.js'], /a base only works/],
    [dir, ['--all', 'src'], /a base only works/],
    [dir, ['clean.js', 'src/b.js'], /give at most one base/],
    [src, ['b.js'], /unknown base "b.js"/],
    [src, ['../clean.js'], /invalid range "..\/clean.js"/],
  ]) {
    const { code, stderr, stdout } = run(cwd, args);
    assert.equal(code, 2);
    assert.equal(stdout, '');
    assert.match(stderr, message);
    assert.match(stderr, /--path/);
  }

  const typo = run(dir, ['missing-branch']);
  assert.equal(typo.code, 2);
  assert.equal(typo.stderr, 'slop-check: unknown base "missing-branch"\n');

  assert.doesNotMatch(run(dir, ['..missing']).stderr, /--path/);

  git(dir, 'branch', 'src');
  assert.equal(run(dir, ['src']).code, 0);
  assert.equal(run(dir, ['--all', 'src']).stderr, 'slop-check: a base only works without --staged or --all\n');
});

test('--staged and --all together exit 2', (t) => {
  assert.equal(run(makeDirtyBranch(t), ['--staged', '--all']).code, 2);
});

test('--staged or --all with a base argument exit 2', (t) => {
  for (const flag of ['--staged', '--all']) {
    const { code, stderr } = run(makeDirtyBranch(t), [flag, 'develop']);
    assert.equal(code, 2);
    assert.equal(stderr, 'slop-check: a base only works without --staged or --all\n');
  }
});

test('maxScore from config is used and the flag wins', (t) => {
  const dir = makeDirtyBranch(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{ "maxScore": 10 }');
  assert.equal(run(dir, []).code, 1);
  assert.equal(run(dir, ['--max-score', '50']).code, 0);
});

test('the CLI honours maxScore from a config with a UTF-8 BOM', (t) => {
  const dir = makeDirtyBranch(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), '\uFEFF{"maxScore": 0}');
  const { code, stderr } = run(dir, []);
  assert.equal(code, 1);
  assert.equal(stderr, '');
});

test('config warnings go to stderr', (t) => {
  const dir = makeDirtyBranch(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{ "rules": { "nope": "off" } }');
  const { stderr, code } = run(dir, []);
  assert.equal(code, 0);
  assert.match(stderr, /slop-check: warning: unknown rule "nope"/);
});

test('a broken config stops the run with exit 2', (t) => {
  const dir = makeDirtyBranch(t);
  for (const content of ['{ "maxScore": 0, }', '{ "maxScore": "0" }']) {
    writeFileSync(join(dir, '.slopcheckrc.json'), content);
    const normal = run(dir, []);
    const quiet = run(dir, ['--quiet']);
    assert.equal(normal.code, 2, content);
    assert.equal(normal.stdout, '');
    assert.match(normal.stderr, /slop-check: error: .*\.slopcheckrc\.json/);
    assert.deepEqual(quiet, normal, content);
  }
});

test('--ignore skips matching paths in addition to config ignore', (t) => {
  const dir = makeRepo(t);
  const sloppy = 'try {\n  run();\n} catch (e) {}\n';
  mkdirSync(join(dir, 'vendor'), { recursive: true });
  commitFile(dir, 'vendor/a.js', sloppy);
  commitFile(dir, 'api.pb.go', 'if err != nil {}\n');
  commitFile(dir, 'cfg.js', sloppy);
  commitFile(dir, 'keep.js', sloppy);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{ "ignore": ["cfg.js"] }');

  const { code, stdout } = run(dir, ['--all', '--json', '--ignore', 'vendor/**', '--ignore', '**/*.pb.go']);
  assert.equal(code, 0);
  const parsed = JSON.parse(stdout);
  assert.deepEqual(parsed.findings.map((f) => f.file), ['keep.js']);
});

test('a leading ! in ignore checks a folder the built-in list skips (#484)', (t) => {
  const dir = makeRepo(t);
  mkdirSync(join(dir, 'tools/build'), { recursive: true });
  mkdirSync(join(dir, 'other/build'), { recursive: true });
  commitFile(dir, 'tools/build/release.js', 'try { run(); } catch (e) {}\n');
  commitFile(dir, 'other/build/release.js', 'try { run(); } catch (e) {}\n');
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({ ignore: ['!tools/build/**'] }));

  const { code, stdout } = run(dir, ['--all', '--json']);
  assert.equal(code, 0);
  const parsed = JSON.parse(stdout);
  assert.deepEqual(parsed.findings.map((f) => f.file), ['tools/build/release.js']);

  const cli = run(dir, ['--all', '--json', '--ignore', '!other/build/**']);
  assert.deepEqual(JSON.parse(cli.stdout).findings.map((f) => f.file).sort(), ['other/build/release.js', 'tools/build/release.js']);
});

test('--all checks Makefiles, Containerfiles and Objective-C comments', (t) => {
  const dir = makeRepo(t);
  const narration = "I've added the build step";
  commitFile(dir, 'Makefile', '# ' + narration + '\napp:\n\t# ' + narration + '\n\tcc -o app main.c\n');
  commitFile(dir, 'app.mk', '# ' + narration + '\n');
  commitFile(dir, 'Containerfile', 'FROM node:22\n# ' + narration + '\nRUN npm ci\n');
  commitFile(dir, 'main.m', '// ' + narration + '\nint main(void) { return 0; }\n');
  commitFile(dir, 'bridge.mm', '// ' + narration + '\n');

  const { code, stdout } = run(dir, ['--all', '--json']);
  assert.equal(code, 0);
  const parsed = JSON.parse(stdout);
  assert.deepEqual(parsed.findings.map((finding) => finding.file).sort(),
    ['Containerfile', 'Makefile', 'app.mk', 'bridge.mm', 'main.m']);
});

test('an unexpected crash exits 2 and still prints its stack trace', (t) => {
  const dir = makeTempDir(t, 'slop-check-crash-');
  cpSync(fileURLToPath(new URL('../bin', import.meta.url)), join(dir, 'bin'), { recursive: true });
  cpSync(fileURLToPath(new URL('../src', import.meta.url)), join(dir, 'src'), { recursive: true });
  const result = spawnSync(process.execPath, [join(dir, 'bin', 'slop-check.js'), '--version'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /ENOENT/);
  assert.match(result.stderr, /at readVersion/);
});

// Runs slop-check on a large report and closes the pipe after the first chunk,
// like `slop-check ... | head -1`. Resolves to the exit code and stderr.
async function runWithClosedPipe(t, extraArgs) {
  const dir = makeRepo(t);
  // Enough output that the report is still being written after the reader leaves.
  commitFile(dir, 'big.js', 'try {\n  run();\n} catch (e) {}\n'.repeat(3000));

  const child = spawn(process.execPath, [BIN, '--all', '--json', ...extraArgs], { cwd: dir });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  child.stdout.once('data', () => child.stdout.destroy());
  const code = await new Promise((resolve) => child.on('close', resolve));
  return { code, stderr };
}

test('a closed stdout pipe ends the run quietly with exit 0', async (t) => {
  const { code, stderr } = await runWithClosedPipe(t, []);

  assert.equal(code, 0);
  assert.equal(stderr, '');
});

test('a closed stdout pipe keeps exit 1 when the score is above --max-score', async (t) => {
  const { code, stderr } = await runWithClosedPipe(t, ['--max-score', '0']);

  assert.equal(code, 1);
  assert.equal(stderr, 'slop-check: score 100 is above --max-score 0\n');
});

// Linux never reports ENOTCONN on its own, so a preload makes the first stdout
// write fail with the given code, as a reader that has gone away would.
function runWithStdoutError(t, code, args) {
  const dir = makeDirtyBranch(t);
  const preload = join(makeTempDir(t, 'slop-check-preload-'), 'fail-stdout.mjs');
  writeFileSync(
    preload,
    [
      'const error = Object.assign(new Error(`write ${process.env.STDOUT_ERROR_CODE}`), {',
      '  code: process.env.STDOUT_ERROR_CODE,',
      '});',
      'process.stdout.write = () => {',
      "  setImmediate(() => process.stdout.emit('error', error));",
      '  return true;',
      '};',
      '',
    ].join('\n'),
  );
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, BIN, '--all', ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, STDOUT_ERROR_CODE: code },
  });
  return { code: result.status, stderr: result.stderr };
}

test('a reader that closes stdout with ENOTCONN ends the run quietly', (t) => {
  const noLimit = runWithStdoutError(t, 'ENOTCONN', []);
  assert.equal(noLimit.code, 0);
  assert.equal(noLimit.stderr, '');

  const overLimit = runWithStdoutError(t, 'ENOTCONN', ['--max-score', '0']);
  assert.equal(overLimit.code, 1);
  assert.equal(overLimit.stderr, '');
});

test('a reader that closes stdout with EPIPE keeps exit 1 when the score is above --max-score', (t) => {
  const { code, stderr } = runWithStdoutError(t, 'EPIPE', ['--max-score', '0']);
  assert.equal(code, 1);
  assert.equal(stderr, '');
});

test('other stdout write errors still exit 2 with the error', (t) => {
  const { code, stderr } = runWithStdoutError(t, 'EIO', []);
  assert.equal(code, 2);
  assert.match(stderr, /write EIO/);
});

test('warns on stderr and in text scope when no base branch is found', (t) => {
  const dir = makeTempDir(t, 'slop-check-trunk-');
  initRepo(dir, 'trunk');
  commitFile(dir, 'base.js', 'export const ok = 1;\n');
  git(dir, 'checkout', '-b', 'feature');
  commitFile(dir, 'a.js', 'const a = 1;\n// ... existing code ...\n');

  const noBase = run(dir, []);
  assert.equal(noBase.code, 0);
  assert.match(noBase.stderr, /no base branch found, checking uncommitted changes only/i);
  assert.match(noBase.stderr, /slop-check trunk/);
  assert.match(noBase.stdout, /uncommitted changes \(no base branch found\)/);

  const withBase = run(dir, ['trunk']);
  assert.equal(withBase.code, 0);
  assert.equal(withBase.stderr, '');
  assert.match(withBase.stdout, /changes since trunk/);
  assert.match(withBase.stdout, /placeholder-code/);
});

test('--explain prints severity, default status, why, and examples for a rule', () => {
  const emptyCatch = run(tmpdir(), ['--explain', 'empty-catch']);
  assert.equal(emptyCatch.code, 0);
  assert.equal(emptyCatch.stderr, '');
  assert.match(emptyCatch.stdout, /^## empty-catch\n/);
  assert.match(emptyCatch.stdout, /High\./);
  assert.match(emptyCatch.stdout, /On by default\./);
  assert.match(emptyCatch.stdout, /Why:/);
  assert.match(emptyCatch.stdout, /\/\/ Bad/);
  assert.match(emptyCatch.stdout, /\/\/ Good/);

  const emDash = run(tmpdir(), ['--explain', 'em-dash']);
  assert.equal(emDash.code, 0);
  assert.match(emDash.stdout, /Off by default\./);
  assert.match(emDash.stdout, /Why it is off:/);
});

test('--explain documents every rule with severity, default status, why, and Bad/Good examples', () => {
  for (const rule of RULES) {
    const result = run(tmpdir(), ['--explain', rule.id]);
    assert.equal(result.code, 0, rule.id);
    assert.equal(result.stderr, '', rule.id);
    assert.ok(result.stdout.startsWith(`## ${rule.id}\n`), rule.id);
    assert.deepEqual(result.stdout.match(/^## .+$/gm), [`## ${rule.id}`]);
    const severity = rule.weight >= 5 ? 'High' : (rule.weight >= 3 ? 'Medium' : 'Low');
    assert.match(result.stdout, new RegExp(`\\b${severity}\\.`), rule.id);
    const expectedDefault = rule.defaultOn ? 'On by default\\.' : 'Off by default\\.';
    assert.match(result.stdout, new RegExp(expectedDefault), rule.id);
    assert.match(result.stdout, /\bWhy(?: it is off)?:/, rule.id);
    assert.match(result.stdout, /\bBad[:\s]/, rule.id);
    assert.match(result.stdout, /\bGood[:\s]/, rule.id);
    // A JavaScript escape in a Markdown example prints as six plain characters.
    assert.doesNotMatch(result.stdout, /\\u[0-9a-f]{4}/i, rule.id);
  }
});

test('--explain with an unknown or missing rule exits 2 and lists valid ids', () => {
  const unknown = run(tmpdir(), ['--explain', 'nope']);
  assert.equal(unknown.code, 2);
  assert.equal(unknown.stdout, '');
  assert.match(unknown.stderr, /^slop-check: unknown rule "nope"/);
  assert.match(unknown.stderr, /empty-catch/);
  assert.match(unknown.stderr, /ai-attribution/);

  const missing = run(tmpdir(), ['--explain']);
  assert.equal(missing.code, 2);
  assert.equal(missing.stdout, '');
});

test('package.json includes docs/rules.md in files', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.files.includes('docs/rules.md'));
});

test('--format junit prints a JUnit XML report (#375)', (t) => {
  const dir = makeDirtyBranch(t);
  const { code, stdout } = run(dir, ['main', '--format', 'junit']);
  assert.equal(code, 0);
  assert.match(stdout, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<testsuite name="slop-check" tests="1" failures="1">/);
  assert.match(stdout, /<testcase name="b\.js" classname="slop-check"><failure type="empty-catch"/);
  const unknown = run(dir, ['--format', 'nope']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Use --format gitlab, --format github, --format sarif, --format markdown or --format junit/);
});

test('--stdin checks a piped diff and matches branch mode findings and score (#193)', (t) => {
  const dir = makeDirtyBranch(t);
  const diff = spawnSync('git', ['diff', 'main'], { cwd: dir, encoding: 'utf8' }).stdout;

  const branchJson = JSON.parse(run(dir, ['main', '--json']).stdout);
  const stdinRun = run(dir, ['--stdin', '--json'], {}, diff);
  assert.equal(stdinRun.code, 0);
  const stdinJson = JSON.parse(stdinRun.stdout);
  assert.equal(stdinJson.mode, 'stdin');
  assert.equal(stdinJson.base, null);
  assert.equal(stdinJson.score, branchJson.score);
  assert.equal(stdinJson.files, branchJson.files);
  assert.equal(stdinJson.addedLines, branchJson.addedLines);
  assert.deepEqual(stdinJson.findings, branchJson.findings);

  const textRun = run(dir, ['--stdin'], {}, diff);
  assert.equal(textRun.code, 0);
  assert.match(textRun.stdout, /diff from stdin/);
  assert.match(textRun.stdout, /empty-catch/);
});

test('--stdin works outside a git repo, reads local config and handles empty input (#193)', (t) => {
  const dir = makeTempDir(t, 'slop-check-stdin-');
  const diff = [
    'diff --git a/app.js b/app.js',
    '--- /dev/null',
    '+++ b/app.js',
    '@@ -0,0 +1,2 @@',
    '+try { run(); } catch (e) {}',
    '+debugger;',
    '',
  ].join('\n');

  const empty = run(dir, ['--stdin'], {}, '');
  assert.equal(empty.code, 0);
  assert.match(empty.stdout, /diff from stdin/);
  assert.match(empty.stdout, /Nothing to check\.\n$/);
  assert.doesNotMatch(empty.stdout, /Use --all/);

  writeFileSync(join(dir, '.slopcheckrc.json'), '{ "maxScore": 10 }');
  const over = run(dir, ['--stdin'], {}, diff);
  assert.equal(over.code, 1);
  assert.match(over.stdout, /empty-catch/);
  assert.match(over.stdout, /debug-leftover/);

  const ignored = run(dir, ['--stdin', '--ignore', 'app.js'], {}, diff);
  assert.equal(ignored.code, 0);
  assert.match(ignored.stdout, /Nothing to check\./);
});

test('--stdin with a base, --staged or --all exits 2 (#193)', (t) => {
  const dir = makeTempDir(t, 'slop-check-stdin-err-');
  for (const args of [['--stdin', 'main'], ['--stdin', '--staged'], ['--stdin', '--all']]) {
    const { code, stderr } = run(dir, args, {}, '');
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, /^slop-check: --stdin cannot be used with /);
  }
});

test('--stdin-filename checks one unsaved file from standard input (#456)', (t) => {
  const dir = makeRepo(t);
  const res = run(dir, ['--stdin-filename', 'src/a.js', '--json'], {}, 'debugger;\n');
  assert.equal(res.code, 0);
  const json = JSON.parse(res.stdout);
  assert.equal(json.mode, 'stdin-file');
  assert.equal(json.files, 1);
  assert.equal(json.addedLines, 1);
  assert.deepEqual(json.findings.map((f) => [f.file, f.line, f.rule]), [['src/a.js', 1, 'debug-leftover']]);

  const text = run(dir, ['--stdin-filename', 'src/a.js'], {}, 'debugger;\n');
  assert.match(text.stdout, /file from stdin/);
  assert.match(text.stdout, /debug-leftover/);

  const ignored = run(dir, ['--stdin-filename', 'src/a.js', '--ignore', 'src/a.js', '--json'], {}, 'debugger;\n');
  assert.equal(JSON.parse(ignored.stdout).files, 0);
  const unsupported = run(dir, ['--stdin-filename', 'image.png', '--json'], {}, 'debugger;\n');
  assert.equal(JSON.parse(unsupported.stdout).files, 0);
  const marker = run(dir, ['--stdin-filename', 'src/a.js', '--json'], {}, '// slop-check-ignore-next-line debug-leftover\ndebugger;\n');
  assert.deepEqual(JSON.parse(marker.stdout).findings, []);
});

test('--stdin-filename rejects other modes and bases (#456)', (t) => {
  const dir = makeRepo(t);
  for (const args of [
    ['--stdin-filename', 'a.js', '--stdin'],
    ['--stdin-filename', 'a.js', '--staged'],
    ['--stdin-filename', 'a.js', '--all'],
    ['--stdin-filename', 'a.js', 'main'],
  ]) {
    const { code, stderr } = run(dir, args, {}, '');
    assert.equal(code, 2, args.join(' '));
    assert.match(stderr, /^slop-check: --stdin-filename cannot be used with /);
  }
});

test('--commit-msg flags buzzwords, skips # lines and respects --max-score', (t) => {
  const dir = makeRepo(t);
  const msgFile = join(dir, '.git', 'COMMIT_EDITMSG');
  writeFileSync(
    msgFile,
    [
      'feat: supercharge retries',
      '',
      '# Please enter the commit message for your changes.',
      '# Co-Authored-By: Claude <noreply@anthropic.com>',
      '# ------------------------ >8 ------------------------',
      'diff --git a/a.js b/a.js',
      '+// cutting-edge tapestry',
      '',
    ].join('\n'),
  );

  const report = run(dir, ['--commit-msg', msgFile]);
  assert.equal(report.code, 0);
  assert.equal(report.stderr, '');
  assert.match(report.stdout, /commit message/);
  assert.match(report.stdout, /buzzword/);
  assert.match(report.stdout, /Slop score: 5\/100/);

  const fail = run(dir, ['--commit-msg', msgFile, '--max-score', '0']);
  assert.equal(fail.code, 1);
  assert.match(fail.stdout, /Score 5 is above the limit of 0\./);

  const pass = run(dir, ['--commit-msg', msgFile, '--max-score', '5']);
  assert.equal(pass.code, 0);
  assert.doesNotMatch(pass.stdout, /above the limit/);
});

test('--commit-msg reports ai-attribution only when enabled in config', (t) => {
  const dir = makeRepo(t);
  const msgFile = join(dir, 'COMMIT_EDITMSG');
  writeFileSync(
    msgFile,
    'feat: add cache\r\n\r\nCo-Authored-By: Claude <noreply@anthropic.com>\r\n# Co-Authored-By: Copilot <copilot@github.com>\r\n',
  );

  const off = run(dir, ['--commit-msg', msgFile, '--max-score', '0', '--json']);
  assert.equal(off.code, 0);
  assert.deepEqual(JSON.parse(off.stdout).findings, []);

  writeFileSync(join(dir, '.slopcheckrc.json'), '{ "rules": { "ai-attribution": "on" }, "maxScore": 0 }');
  const on = run(dir, ['--commit-msg', msgFile, '--json']);
  assert.equal(on.code, 1);
  const parsed = JSON.parse(on.stdout);
  assert.equal(parsed.mode, 'commit-msg');
  assert.equal(parsed.base, null);
  assert.equal(parsed.files, 0);
  assert.equal(parsed.addedLines, 2);
  assert.equal(parsed.score, 25);
  assert.equal(parsed.passed, false);
  assert.deepEqual(parsed.findings.map((f) => [f.rule, f.commit]), [['ai-attribution', 'message']]);

  const override = run(dir, ['--commit-msg', msgFile, '--max-score', '25']);
  assert.equal(override.code, 0);
});

test('--commit-msg ignores buzzwords in # comment lines and accepts clean messages', (t) => {
  const dir = makeRepo(t);
  const msgFile = join(dir, 'COMMIT_EDITMSG');
  writeFileSync(
    msgFile,
    '\uFEFFfeat: cache user lookups\n\n# supercharge cutting-edge tapestry\n',
  );

  const result = run(dir, ['--commit-msg', msgFile, '--max-score', '0']);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /Slop score: 0\/100/);
  assert.match(result.stdout, /No slop found\./);
});

test('--commit-msg supports pre-commit argument order and --commit-msg=<file>', (t) => {
  const dir = makeRepo(t);
  const msgFile = join(dir, 'COMMIT_EDITMSG');
  writeFileSync(msgFile, 'feat: supercharge retries\n');

  // pre-commit runs: <entry> <args...> <filename>
  const preCommitOrder = run(dir, ['--commit-msg', '--max-score', '0', msgFile]);
  assert.equal(preCommitOrder.code, 1);
  assert.match(preCommitOrder.stdout, /buzzword/);

  const equalsForm = run(dir, [`--commit-msg=${msgFile}`, '--max-score', '0']);
  assert.equal(equalsForm.code, 1);
  assert.match(equalsForm.stdout, /buzzword/);
});

test('--commit-msg validates usage and unreadable files with exit 2', (t) => {
  const dir = makeRepo(t);
  const msgFile = join(dir, 'COMMIT_EDITMSG');
  writeFileSync(msgFile, 'feat: clean message\n');

  const missingArg = run(dir, ['--commit-msg']);
  assert.equal(missingArg.code, 2);
  assert.match(missingArg.stderr, /^slop-check: /);

  const emptyEquals = run(dir, ['--commit-msg=']);
  assert.equal(emptyEquals.code, 2);
  assert.match(emptyEquals.stderr, /^slop-check: /);

  const extraArg = run(dir, ['--commit-msg', msgFile, 'main']);
  assert.equal(extraArg.code, 2);
  assert.match(extraArg.stderr, /^slop-check: /);

  const missingFile = run(dir, ['--commit-msg', join(dir, 'nope.txt')]);
  assert.equal(missingFile.code, 2);
  assert.match(missingFile.stderr, /^slop-check: could not read commit message file/);

  for (const other of ['--staged', '--all']) {
    const conflict = run(dir, ['--commit-msg', other, msgFile]);
    assert.equal(conflict.code, 2);
    assert.match(conflict.stderr, /^slop-check: /);
  }

  for (const repeated of [
    ['--commit-msg', '--commit-msg', msgFile],
    [`--commit-msg=${msgFile}`, `--commit-msg=${msgFile}`],
    ['--commit-msg', `--commit-msg=${msgFile}`],
    [`--commit-msg=${msgFile}`, '--commit-msg'],
    ['--commit-msg', msgFile, `--commit-msg=${msgFile}`],
  ]) {
    const dup = run(dir, repeated);
    assert.equal(dup.code, 2, repeated.join(' '));
    assert.match(dup.stderr, /^slop-check: use --commit-msg only once\n$/);
  }
});

test('--commit-msg respects git core.commentChar and falls back to #', (t) => {
  const dir = makeRepo(t);
  const emptyConfig = join(dir, 'empty.gitconfig');
  writeFileSync(emptyConfig, '');
  const isolatedEnv = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: emptyConfig };
  const msgFile = join(dir, '.git', 'COMMIT_EDITMSG');

  // With core.commentChar set to ';', ';' comments and scissors are skipped while '#' stays part of the message.
  spawnSync('git', ['config', 'core.commentChar', ';'], { cwd: dir, encoding: 'utf8' });
  writeFileSync(
    msgFile,
    [
      'feat: clean title',
      '',
      '; supercharge comment line',
      '; ------------------------ >8 ------------------------',
      'diff --git a/a.js b/a.js',
      '+// cutting-edge tapestry',
    ].join('\n'),
  );
  const clean = run(dir, ['--commit-msg', msgFile, '--max-score', '0'], isolatedEnv);
  assert.equal(clean.code, 0);
  assert.match(clean.stdout, /Slop score: 0\/100/);

  writeFileSync(msgFile, 'feat: clean title\n\n# supercharge heading\n; ignored comment\n');
  const hashKept = run(dir, ['--commit-msg', msgFile, '--max-score', '0'], isolatedEnv);
  assert.equal(hashKept.code, 1);
  assert.match(hashKept.stdout, /buzzword/);

  // 'auto' detects a non-# Git comment prefix (scissors or template block) and falls back to '#'.
  spawnSync('git', ['config', 'core.commentChar', 'auto'], { cwd: dir, encoding: 'utf8' });
  writeFileSync(
    msgFile,
    [
      'feat: clean title',
      '',
      '# supercharge heading',
      '',
      '; Please enter the commit message for your changes.',
      '; cutting-edge comment',
      '; ------------------------ >8 ------------------------',
      '+// unleash the beast',
    ].join('\n'),
  );
  const autoSemicolon = run(dir, ['--commit-msg', msgFile, '--max-score', '0', '--json'], isolatedEnv);
  assert.equal(autoSemicolon.code, 1);
  const autoParsed = JSON.parse(autoSemicolon.stdout);
  assert.equal(autoParsed.addedLines, 2);
  assert.deepEqual(autoParsed.findings.map((f) => f.rule), ['buzzword']);

  writeFileSync(msgFile, 'auto: clean title\n\n# supercharge comment\n');
  const autoFallback = run(dir, ['--commit-msg', msgFile, '--max-score', '0', '--json'], isolatedEnv);
  assert.equal(autoFallback.code, 0);
  assert.equal(JSON.parse(autoFallback.stdout).addedLines, 1);

  // core.commentString overrides an earlier core.commentChar (and vice versa).
  spawnSync('git', ['config', 'core.commentChar', '#'], { cwd: dir, encoding: 'utf8' });
  spawnSync('git', ['config', 'core.commentString', '//'], { cwd: dir, encoding: 'utf8' });
  writeFileSync(
    msgFile,
    [
      'feat: clean title',
      '',
      '// supercharge comment',
      '// ------------------------ >8 ------------------------',
      'diff --git a/a.js b/a.js',
      '+// cutting-edge tapestry',
    ].join('\n'),
  );
  const commentStringWins = run(dir, ['--commit-msg', msgFile, '--max-score', '0', '--json'], isolatedEnv);
  assert.equal(commentStringWins.code, 0);
  assert.equal(JSON.parse(commentStringWins.stdout).addedLines, 1);

  writeFileSync(msgFile, 'feat: clean title\n\n# supercharge heading\n// ignored comment\n');
  const hashKeptUnderCommentString = run(dir, ['--commit-msg', msgFile, '--max-score', '0'], isolatedEnv);
  assert.equal(hashKeptUnderCommentString.code, 1);
  assert.match(hashKeptUnderCommentString.stdout, /buzzword/);

  const nonRepo = makeTempDir(t, 'slop-check-msg-nogit-');
  const outsideMsg = join(nonRepo, 'COMMIT_EDITMSG');
  writeFileSync(outsideMsg, 'feat: clean title\n\n# supercharge comment\n');
  const outside = run(nonRepo, ['--commit-msg', outsideMsg, '--max-score', '0', '--json'], isolatedEnv);
  assert.equal(outside.code, 0);
  assert.equal(JSON.parse(outside.stdout).addedLines, 1);
});

test('.pre-commit-hooks.yaml defines a commit-msg hook whose entry works with args', (t) => {
  const hooksYaml = readFileSync(new URL('../.pre-commit-hooks.yaml', import.meta.url), 'utf8');
  assert.match(hooksYaml, /id:\s*slop-check-commit-msg/);
  assert.match(hooksYaml, /entry:\s*slop-check --commit-msg/);
  assert.match(hooksYaml, /stages:\s*\[commit-msg\]/);

  const dir = makeRepo(t);
  const msgFile = join(dir, 'COMMIT_EDITMSG');
  writeFileSync(msgFile, 'feat: elevate your workflow\n');
  const result = run(dir, ['--commit-msg', '--max-score', '0', msgFile]);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /buzzword/);
});

test('--path keeps only the files under that folder', (t) => {
  const repo = makeRepo(t);
  const dir = join(repo, 'packages/api');
  mkdirSync(join(repo, 'packages/web'), { recursive: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.js'), 'try {\n  run();\n} catch (e) {}\n');
  writeFileSync(join(repo, 'packages/web/b.js'), 'try {\n  run();\n} catch (e) {}\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'feat: two packages'], { cwd: repo });

  const all = JSON.parse(run(repo, ['--all', '--json']).stdout);
  assert.deepEqual([...new Set(all.findings.map((finding) => finding.file))].sort(), ['packages/api/a.js', 'packages/web/b.js']);

  const scoped = JSON.parse(run(repo, ['--all', '--json', '--path', 'packages/api']).stdout);
  assert.deepEqual([...new Set(scoped.findings.map((finding) => finding.file))], ['packages/api/a.js']);

  // Paths are read from the folder the command runs in, and reported repo-relative.
  const fromPackage = JSON.parse(run(dir, ['--all', '--json', '--path', '.']).stdout);
  assert.deepEqual([...new Set(fromPackage.findings.map((finding) => finding.file))], ['packages/api/a.js']);

  const pattern = JSON.parse(run(repo, ['--all', '--json', '--path', 'packages/*/b.js']).stdout);
  assert.deepEqual([...new Set(pattern.findings.map((finding) => finding.file))], ['packages/web/b.js']);

  assert.equal(spawnSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' }).stdout.includes('--path <path>'), true);
});

test('--path . at the repository root keeps every file', (t) => {
  const repo = makeRepo(t);
  mkdirSync(join(repo, 'packages/api'), { recursive: true });
  writeFileSync(join(repo, 'packages/api/a.js'), 'try {\n  run();\n} catch (e) {}\n');
  writeFileSync(join(repo, 'top.js'), 'try {\n  run();\n} catch (e) {}\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'feat: two files'], { cwd: repo });

  const all = JSON.parse(run(repo, ['--all', '--json']).stdout);
  const root = JSON.parse(run(repo, ['--all', '--json', '--path', '.']).stdout);
  assert.deepEqual(
    [...new Set(root.findings.map((finding) => finding.file))].sort(),
    [...new Set(all.findings.map((finding) => finding.file))].sort(),
  );
});

test('--path .. at the repository root keeps every file', (t) => {
  const repo = makeRepo(t);
  writeFileSync(join(repo, 'top.js'), 'debugger;\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'feat: add debugger'], { cwd: repo });

  const ancestor = JSON.parse(run(repo, ['--all', '--json', '--path', '..']).stdout);
  assert.equal(ancestor.files, 2);
  assert.deepEqual([...new Set(ancestor.findings.map((finding) => finding.file))], ['top.js']);
});

test('--path with a wildcard ancestor matches the checkout folder', (t) => {
  const repo = makeRepo(t);
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src/a.js'), 'debugger;\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'feat: add debugger'], { cwd: repo });

  const wildcard = JSON.parse(run(repo, ['--all', '--json', '--path', '../*/src']).stdout);
  assert.equal(wildcard.files, 1);
  assert.deepEqual([...new Set(wildcard.findings.map((finding) => finding.file))], ['src/a.js']);
});

test('--path / keeps every file in the repository', (t) => {
  const repo = makeRepo(t);
  writeFileSync(join(repo, 'top.js'), 'debugger;\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'feat: add debugger'], { cwd: repo });

  const rootScope = JSON.parse(run(repo, ['--all', '--json', '--path', '/']).stdout);
  assert.equal(rootScope.files, 2);
  assert.deepEqual([...new Set(rootScope.findings.map((finding) => finding.file))], ['top.js']);
});

test('--path leaves out a commit that touches another folder', (t) => {
  // A commit-message finding used to score even when the commit touched no selected
  // file, so an unrelated package failed this one's gate.
  const repo = makeRepo(t);
  mkdirSync(join(repo, 'packages/api'), { recursive: true });
  mkdirSync(join(repo, 'packages/web'), { recursive: true });
  writeFileSync(join(repo, 'packages/api/a.js'), 'const a = 1;\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'chore: the two packages'], { cwd: repo });
  spawnSync('git', ['checkout', '-q', '-b', 'feature'], { cwd: repo });
  writeFileSync(join(repo, 'packages/web/b.js'), 'const b = 1;\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'feat: supercharge web'], { cwd: repo });

  const unscoped = JSON.parse(run(repo, ['--json']).stdout);
  assert.ok(unscoped.score > 0, 'the commit message must score without --path');

  const scoped = JSON.parse(run(repo, ['--json', '--path', 'packages/api']).stdout);
  assert.equal(scoped.files, 0);
  assert.equal(scoped.score, 0, 'a commit outside the selected path must not score');
});

test('--path with a wildcard folder keeps the files below it', (t) => {
  const repo = makeRepo(t);
  mkdirSync(join(repo, 'packages/api/src'), { recursive: true });
  mkdirSync(join(repo, 'packages/web'), { recursive: true });
  writeFileSync(join(repo, 'packages/api/src/a.js'), 'try {\n  run();\n} catch (e) {}\n');
  writeFileSync(join(repo, 'packages/web/b.js'), 'try {\n  run();\n} catch (e) {}\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'feat: two packages'], { cwd: repo });

  const scoped = JSON.parse(run(repo, ['--all', '--json', '--path', 'packages/*/src']).stdout);
  assert.deepEqual([...new Set(scoped.findings.map((finding) => finding.file))], ['packages/api/src/a.js']);
});

test('--fail-on exits 1 on a high finding under any score limit', (t) => {
  const dir = makeDirtyBranch(t);
  const { code, stderr } = run(dir, ['--max-score', '100', '--fail-on', 'high']);
  assert.equal(code, 1);
  assert.match(stderr, /high finding is at or above --fail-on high/);
});

test('--exit-zero keeps the report and diagnostics for failed limits', (t) => {
  const dir = makeDirtyBranch(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{"failOn":"high"}');
  for (const args of [['--all', '--max-score', '100'], ['--json', '--max-score', '0']]) {
    const report = run(dir, args);
    assert.equal(report.code, 1);
    if (args.includes('--json')) assert.equal(JSON.parse(report.stdout).passed, false);
    assert.deepEqual(run(dir, [...args, '--exit-zero']), { ...report, code: 0 });
  }
});

test('--exit-zero still reports usage, git and config errors with exit 2', (t) => {
  const dir = makeRepo(t);
  function checkError(args) {
    const error = run(dir, args);
    assert.equal(error.code, 2);
    assert.deepEqual(run(dir, [...args, '--exit-zero']), error);
  }
  checkError(['--fail-on', 'severe']);
  checkError(['missing-base']);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{');
  checkError(['--all']);
});

test('--fail-on under a score limit does not report a score-limit failure', (t) => {
  // Before this, a --fail-on hit under a high --max-score printed "Score 25 is
  // above the limit of 100.": the text report read `passed === false` as a score
  // failure, and --fail-on makes it false too.
  const dir = makeDirtyBranch(t);
  const { code, stdout, stderr } = run(dir, ['--max-score', '100', '--fail-on', 'high']);
  assert.equal(code, 1);
  assert.match(stderr, /high finding is at or above --fail-on high/);
  assert.doesNotMatch(stdout, /is above the limit of 100/);
});

test('a score over the limit still says so', (t) => {
  const dir = makeDirtyBranch(t);
  const { code, stdout } = run(dir, ['--max-score', '1']);
  assert.equal(code, 1);
  assert.match(stdout, /is above the limit of 1/);
});

test('--fail-on low exits 1 for text and json output', (t) => {
  const dir = makeDirtyBranch(t);
  assert.equal(run(dir, ['--fail-on', 'low', '--json']).code, 1);
  assert.equal(run(dir, ['--fail-on', 'low'], {}).code, 1);
});

test('--fail-on rejects an unknown level', () => {
  const { code, stderr } = run(tmpdir(), ['--fail-on', 'severe']);
  assert.equal(code, 2);
  assert.match(stderr, /high, medium or low/);
});

test('--fail-on rejects a key inherited from Object.prototype', () => {
  // `constructor` and `__proto__` are inherited keys, not levels: they used to be
  // accepted, and the comparison against them always passed (codex P2 on #200).
  for (const level of ['constructor', '__proto__', 'toString']) {
    const { code, stderr } = run(tmpdir(), ['--fail-on', level]);
    assert.equal(code, 2, `--fail-on ${level} must be a usage error`);
    assert.match(stderr, /high, medium or low/);
  }
});
// One medium finding (narration-comment) and no high one.
function makeMediumOnlyBranch(t) {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'm.js', "// I've added a guard so this doesn't crash\nif (!user) return null;\n");
  return dir;
}

test('--fail-on high exits 0 when the only findings are medium or low', (t) => {
  const dir = makeMediumOnlyBranch(t);
  const high = run(dir, ['--fail-on', 'high']);
  assert.equal(high.code, 0);
  assert.equal(high.stderr, '');
  assert.equal(run(dir, ['--fail-on', 'medium']).code, 1);
});

test('--json reports the active failOn and passed covers both checks', (t) => {
  const dir = makeDirtyBranch(t);
  const blocked = JSON.parse(run(dir, ['--fail-on', 'high', '--max-score', '100', '--json']).stdout);
  assert.equal(blocked.score, 25);
  assert.equal(blocked.maxScore, 100);
  assert.equal(blocked.failOn, 'high');
  assert.equal(blocked.passed, false);

  const open = JSON.parse(run(dir, ['--max-score', '100', '--json']).stdout);
  assert.equal(open.failOn, null);
  assert.equal(open.passed, true);
});

test('failOn in the config applies, the flag wins, and a non-string value exits 2', (t) => {
  const dir = makeMediumOnlyBranch(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{ "failOn": "medium" }');
  assert.equal(run(dir, []).code, 1);
  assert.equal(run(dir, ['--fail-on', 'high']).code, 0);

  writeFileSync(join(dir, '.slopcheckrc.json'), '{ "failOn": 3 }');
  const bad = run(dir, []);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /failOn/);
});

function findingFiles(result) {
  return [...new Set(result.findings.filter((finding) => finding.file).map((finding) => finding.file))].sort();
}

test('--path reads * and ** like ignore does', (t) => {
  const repo = makeRepo(t);
  mkdirSync(join(repo, 'packages/api/src'), { recursive: true });
  writeFileSync(join(repo, 'packages/api/src/a.js'), 'try {\n  run();\n} catch (e) {}\n');
  writeFileSync(join(repo, 'top.js'), 'try {\n  run();\n} catch (e) {}\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'feat: two files'], { cwd: repo });

  // `**/` also stands for no folder at all, so it finds a file at the top.
  const topFile = JSON.parse(run(repo, ['--all', '--json', '--path', '**/top.js']).stdout);
  assert.deepEqual(findingFiles(topFile), ['top.js']);

  // `*` stays inside one folder name, so it does not reach `packages/api/src/a.js`.
  const oneFolder = JSON.parse(run(repo, ['--all', '--json', '--path', 'packages/*/a.js']).stdout);
  assert.deepEqual(findingFiles(oneFolder), []);
  const twoFolders = JSON.parse(run(repo, ['--all', '--json', '--path', 'packages/*/*/a.js']).stdout);
  assert.deepEqual(findingFiles(twoFolders), ['packages/api/src/a.js']);
});

test('--path keeps signed commit findings when log.showSignature is on', (t) => {
  const repo = makeRepo(t);
  const keys = makeTempDir(t, 'slop-check-keys-');
  const key = join(keys, 'signing');
  const generated = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
  if (generated.error?.code === 'ENOENT') return t.skip('ssh-keygen is unavailable');
  assert.equal(generated.status, 0);
  const signers = join(keys, 'allowed_signers');
  writeFileSync(signers, 'test@example.com ' + readFileSync(key + '.pub', 'utf8'));
  git(repo, 'config', 'gpg.format', 'ssh');
  git(repo, 'config', 'gpg.ssh.allowedSignersFile', signers);
  git(repo, 'config', 'user.signingkey', key);
  git(repo, 'config', 'commit.gpgsign', 'true');
  git(repo, 'config', 'log.showSignature', 'true');
  git(repo, 'checkout', '-q', '-b', 'feature');
  commitFile(repo, 'a.js', 'const a = 2;\n', 'feat: supercharge api');
  const sha = git(repo, 'rev-parse', 'HEAD').trim();

  for (const args of [[], ['--path', 'a.js']]) {
    const result = run(repo, ['--json', '--max-score', '0', ...args]);
    assert.equal(result.code, 1);
    assert.equal(JSON.parse(result.stdout).findings[0].commit, sha.slice(0, 7));
  }
});

test('--path scores a commit that renamed a file out of the selected folder', (t) => {
  const repo = makeRepo(t);
  mkdirSync(join(repo, 'packages/api'), { recursive: true });
  mkdirSync(join(repo, 'packages/web'), { recursive: true });
  writeFileSync(join(repo, 'packages/api/a.js'), 'const a = 1;\nconst b = 2;\nconst c = 3;\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'chore: the api package'], { cwd: repo });
  spawnSync('git', ['checkout', '-q', '-b', 'feature'], { cwd: repo });
  spawnSync('git', ['mv', 'packages/api/a.js', 'packages/web/a.js'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'refactor: supercharge packages'], { cwd: repo });

  const fromApi = JSON.parse(run(repo, ['--json', '--path', 'packages/api']).stdout);
  assert.ok(fromApi.findings.some((finding) => finding.commit), 'the commit removed a file the api package owned');
});

test('--path scores a commit whose file name git quotes', { skip: process.platform === 'win32' }, (t) => {
  const repo = makeRepo(t);
  mkdirSync(join(repo, 'packages/api'), { recursive: true });
  writeFileSync(join(repo, 'packages/api/seed.js'), 'const a = 1;\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'chore: the api package'], { cwd: repo });
  spawnSync('git', ['checkout', '-q', '-b', 'feature'], { cwd: repo });
  writeFileSync(join(repo, 'packages/api/a"b.js'), 'const q = 1;\n');
  spawnSync('git', ['add', '.'], { cwd: repo });
  spawnSync('git', ['commit', '-q', '-m', 'feat: supercharge api'], { cwd: repo });

  const scoped = JSON.parse(run(repo, ['--json', '--path', 'packages/api']).stdout);
  assert.ok(scoped.findings.some((finding) => finding.commit), 'a quoted file name must not hide its commit');
});

test('--path that matches no files says so on stderr and still exits 0', (t) => {
  const repo = makeRepo(t);
  const result = run(repo, ['--all', '--path', 'nope', '--max-score', '0']);
  assert.equal(result.code, 0);
  assert.match(result.stderr, /--path selected no files to check/);
  const some = run(repo, ['--all', '--path', '.', '--max-score', '0']);
  assert.doesNotMatch(some.stderr, /--path selected no files to check/);
});

test('the README says the pre-commit hook checks only staged changes and shows a CI alternative', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const start = readme.indexOf('## pre-commit framework');
  const section = readme.slice(start, readme.indexOf('## In AI coding agents'));
  assert.ok(start > 0, 'the pre-commit section is missing');
  assert.match(section, /for the commit stage only/);
  assert.match(section, /pre-commit run --all-files/);
  assert.match(section, /fetch-depth: 0/);
  assert.ok(section.includes('npx @tisankan/slop-check origin/main --max-score 30'));
});

test('--format markdown prints the report with links to the docs of this version', (t) => {
  const { stdout, code } = run(makeDirtyBranch(t), ['--format', 'markdown']);
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(code, 0);
  assert.match(stdout, /^### Slop score: 25\/100 \(Needs a once-over\)\n\n```text\n/);
  assert.ok(stdout.includes(`/blob/v${version}/docs/rules.md#empty-catch`));
  assert.doesNotMatch(stdout, /<!-- slop-check/);
});

test('--format markdown leaves out the badge hint; the text report keeps it (#491)', (t) => {
  const dir = makeDirtyBranch(t);
  const md = run(dir, ['--format', 'markdown']);
  const text = run(dir, ['--no-color']);
  assert.equal(md.code, 0);
  assert.equal(text.code, 0);
  assert.equal(md.stderr, '');
  assert.equal(text.stderr, '');
  assert.match(md.stdout, /^1 high, 0 medium, 0 low\.$/m);
  assert.doesNotMatch(md.stdout, /Run with --badge/);
  assert.match(text.stdout, /^1 high, 0 medium, 0 low\.  Run with --badge to add it to your README\.$/m);
});

test('--format markdown checks notebooks, and github, gitlab and sarif do not', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a.ipynb', JSON.stringify({ cells: [{ cell_type: 'code', source: 'print("here")' }] }));
  assert.match(run(dir, ['--all', '--format', 'markdown']).stdout, /a\.ipynb\n {2}cell 1, line 1 {2}debug-leftover/);
  assert.equal(run(dir, ['--all', '--format', 'github']).stdout, '');
  assert.equal(run(dir, ['--all', '--format', 'gitlab']).stdout, '[]\n');
  assert.deepEqual(JSON.parse(run(dir, ['--all', '--format', 'sarif']).stdout).runs[0].results, []);
});

test('--stdin reads .slopcheckrc.json from the repository root when run from a subfolder (#246)', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({ ignore: ['pkg/**'] }));
  const pkgDir = join(dir, 'pkg');
  mkdirSync(pkgDir, { recursive: true });
  const diff = [
    'diff --git a/pkg/a.js b/pkg/a.js',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/pkg/a.js',
    '@@ -0,0 +1 @@',
    '+try { work(); } catch (e) {}',
    '',
  ].join('\n');
  const res = run(pkgDir, ['--stdin', '--json'], {}, diff);
  assert.equal(res.code, 0);
  assert.equal(JSON.parse(res.stdout).files, 0);

  const otherDiff = diff.replaceAll('pkg/a.js', 'other/a.js');
  const otherRes = run(pkgDir, ['--stdin', '--json'], {}, otherDiff);
  assert.equal(otherRes.code, 0);
  assert.equal(JSON.parse(otherRes.stdout).files, 1);
});

test('--stdin exits 2 for non-diff input and 0 for deletion-only diffs (#245)', (t) => {
  const dir = makeRepo(t);
  const html = run(dir, ['--stdin', '--max-score', '0'], {}, '<html><body>404 Not Found</body></html>\n');
  assert.equal(html.code, 2);
  assert.match(html.stderr, /not a unified diff/);

  const deletion = [
    'diff --git a/old.js b/old.js',
    'deleted file mode 100644',
    '--- a/old.js',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-const a = 1;',
    '',
  ].join('\n');
  const delRes = run(dir, ['--stdin', '--max-score', '0'], {}, deletion);
  assert.equal(delRes.code, 0);

  for (const noAddedLines of ['', 'Binary files a/logo.png and b/logo.png differ\n']) {
    assert.equal(run(dir, ['--stdin', '--max-score', '0'], {}, noAddedLines).code, 0);
  }
});

test('--no-untracked skips untracked files in branch mode while default includes them (#263)', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, 'generated.js'), 'try { work(); } catch (e) {}\n');

  const withDefault = run(dir, ['--max-score', '0']);
  assert.equal(withDefault.code, 1);
  assert.match(withDefault.stdout, /generated\.js/);
  assert.match(withDefault.stdout, /empty-catch/);

  const skipped = run(dir, ['--no-untracked', '--max-score', '0']);
  assert.equal(skipped.code, 0);
  assert.match(skipped.stdout, /Nothing to check\./);
  assert.doesNotMatch(skipped.stdout, /generated\.js/);

  const help = run(dir, ['--help']);
  assert.match(help.stdout, /--no-untracked/);
});

test('baseline config is relative to the root and only used for full checks', (t) => {
  const dir = makeDirtyBranch(t);
  const sub = join(dir, 'pkg');
  mkdirSync(sub);
  const config = join(dir, '.slopcheckrc.json');
  writeFileSync(config, '{"baseline":"missing.json"}');
  assert.equal(run(dir, ['--all', '--update-baseline', 'known.json']).code, 0);
  assert.equal(run(sub, ['--all', '--baseline', '../known.json', '--max-score', '0']).code, 0);
  assert.equal(run(dir, ['--all']).code, 2);
  writeFileSync(config, '{"baseline":"known.json"}');
  const full = run(sub, ['--all', '--json', '--max-score', '0']);
  assert.equal(full.code, 0, full.stderr);
  assert.equal(JSON.parse(full.stdout).baselined, 1);
  const diff = run(dir, ['main', '--json']);
  assert.equal(diff.code, 0, diff.stderr);
  assert.equal(JSON.parse(diff.stdout).findings.length, 1);
});

test('--baseline filters before both gates and reports the hidden count', (t) => {
  const dir = makeDirtyBranch(t);
  const file = '.slop-baseline.json';
  const update = run(dir, ['--all', '--update-baseline', file]);
  assert.equal(update.code, 0, update.stderr);
  assert.doesNotMatch(readFileSync(join(dir, file), 'utf8'), /catch/);

  const args = ['--all', '--baseline', file, '--max-score', '0', '--fail-on', 'high'];
  const text = run(dir, args);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /Baseline hid 1 finding\./);
  assert.match(run(dir, ['--all', '--path', 'typo', '--baseline', file]).stdout, /Nothing to check\..*\nBaseline hid 0 findings\./);
  const clean = JSON.parse(run(dir, [...args, '--json']).stdout);
  assert.equal(clean.score, 0);
  assert.equal(clean.baselined, 1);
  assert.equal(clean.passed, true);
  assert.deepEqual(clean.findings, []);

  writeFileSync(join(dir, 'b.js'), 'try {} catch (e) {}\n');
  const changed = run(dir, [...args, '--json']);
  assert.equal(changed.code, 1);
  assert.equal(JSON.parse(changed.stdout).baselined, 0);
  assert.match(changed.stderr, /--fail-on/);
  assert.match(changed.stderr, /--max-score/);
  // The count is part of the summary, not the first line of the findings.
  assert.match(run(dir, args).stdout, /all tracked files.*\n\nb\.js\n[\s\S]*Slop score.*\n.*\nBaseline hid 0 findings\./);
});

test('a baseline run counts the entries that match no finding (#462)', (t) => {
  const dir = makeDirtyBranch(t);
  const file = '.slop-baseline.json';
  writeFileSync(join(dir, 'c.js'), 'debugger;\ndebugger;\n');
  writeFileSync(join(dir, 'n.ipynb'), JSON.stringify({ cells: [{ cell_type: 'code', source: 'breakpoint()' }] }));
  git(dir, 'add', '.');
  assert.equal(run(dir, ['--all', '--update-baseline', file]).code, 0);
  const scan = (...flags) => run(dir, ['--all', '--baseline', file, ...flags]);
  const stale = (...flags) => JSON.parse(scan('--json', ...flags).stdout).staleBaseline;
  assert.equal(stale(), 0);
  assert.doesNotMatch(scan().stdout, /no longer match/);

  writeFileSync(join(dir, 'c.js'), 'debugger;\n');
  assert.equal(stale(), 1);
  assert.match(scan().stdout, /Baseline hid 3 findings\.\n1 baseline entry no longer matches\. Run --update-baseline\./);
  assert.equal(scan('--max-score', '0').code, 0);
  writeFileSync(join(dir, 'c.js'), 'run();\n');
  assert.equal(stale(), 2);
  assert.match(scan().stdout, /2 baseline entries no longer match\. Run --update-baseline\./);

  // These runs leave files or rules out, so their entries only look stale.
  for (const flags of [['--path', 'b.js'], ['--ignore', 'b.js'], ['--rule', 'em-dash']]) {
    assert.equal(stale(...flags), undefined, flags.join(' '));
    assert.doesNotMatch(scan(...flags).stdout, /no longer match/);
  }
  const annotated = scan('--format', 'gitlab', '--output', 'report.json');
  assert.doesNotMatch(annotated.stdout, /no longer match/);

  // So does a run that could not read every file.
  const code = readFileSync(join(dir, 'b.js'));
  writeFileSync(join(dir, 'b.js'), `// ${'a'.repeat(1024 * 1024)}\n`);
  assert.equal(stale(), undefined);
  rmSync(join(dir, 'b.js'));
  assert.equal(stale(), undefined);
  writeFileSync(join(dir, 'b.js'), code);
  assert.equal(stale(), 2);

  assert.equal(JSON.parse(run(dir, ['--all', '--update-baseline', file, '--json']).stdout).staleBaseline, undefined);
  assert.equal(stale(), 0);
});

test('--update-baseline saves the file even when the run is over the limit', (t) => {
  const dir = makeDirtyBranch(t);
  const file = '.slop-baseline.json';
  assert.equal(run(dir, ['--all', '--update-baseline', file, '--max-score', '0']).code, 1);
  assert.equal(run(dir, ['--all', '--baseline', file, '--max-score', '0']).code, 0);
});

test('the baseline flags need --all and a run that checked something', (t) => {
  const dir = makeDirtyBranch(t);
  const file = '.slop-baseline.json';
  run(dir, ['--all', '--update-baseline', file]);
  const saved = readFileSync(join(dir, file), 'utf8');
  for (const flag of ['--baseline', '--update-baseline']) {
    for (const args of [[], ['--staged'], ['--stdin'], ['--commit-msg', 'b.js']]) {
      const result = run(dir, [flag, file, ...args]);
      assert.equal(result.code, 2);
      assert.match(result.stderr, /only work with --all/);
    }
  }
  const typo = run(dir, ['--all', '--path', 'typo', '--update-baseline', file]);
  assert.equal(typo.code, 2);
  assert.match(typo.stderr, /no files were checked/);
  assert.equal(readFileSync(join(dir, file), 'utf8'), saved);
});

test('baseline errors are actionable and never replace unrelated files', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, 'bad.json'), '{"version":1,"findings":["bad"]}');
  for (const args of [
    ['--baseline', 'missing.json'],
    ['--baseline', 'bad.json'],
    ['--update-baseline', 'missing/out.json'],
    ['--baseline', 'clean.js'],
    ['--update-baseline', 'clean.js'],
    ['--baseline', 'a', '--update-baseline', 'b'],
  ]) {
    const result = run(dir, ['--all', ...args]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /baseline/i);
    assert.doesNotMatch(result.stderr, /const a = 1/);
    assert.doesNotMatch(result.stderr, /\n +at /);
  }
  assert.equal(readFileSync(join(dir, 'clean.js'), 'utf8'), 'const a = 1;\n');
});

test('CLI supports A..B and A...B ranges and exits 2 on bad or incompatible range flags (#275)', (t) => {
  const dir = makeRepo(t);
  spawnSync('git', ['checkout', '-q', '-b', 'feat'], { cwd: dir });
  commitFile(dir, 'feat.js', 'try {\n  work();\n} catch (e) {}\n');
  spawnSync('git', ['checkout', '-q', 'main'], { cwd: dir });

  for (const range of ['main..feat', 'main...feat']) {
    const res = run(dir, [range, '--max-score', '0']);
    assert.equal(res.code, 1, range);
    assert.match(res.stdout, /empty-catch/);
    assert.equal(JSON.parse(run(dir, [range, '--json']).stdout).range, range);
  }

  for (const args of [['main..'], ['..feat'], ['main....feat'], ['main..missing'], ['--staged', 'main..feat'], ['--all', 'main..feat']]) {
    const bad = run(dir, args);
    assert.equal(bad.code, 2, args.join(' '));
  }
  const withStdin = run(dir, ['--stdin', 'main..feat'], {}, 'diff --git a/a.js b/a.js\n');
  assert.equal(withStdin.code, 2);
});

test('--init writes the config in the repo root and never replaces it', (t) => {
  const dir = makeRepo(t);
  const sub = join(dir, 'sub');
  mkdirSync(sub);
  const file = join(dir, '.slopcheckrc.json');

  assert.equal(run(sub, ['--init']).code, 0);
  const written = readFileSync(file, 'utf8');
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(JSON.parse(written).$schema.includes(`/v${version}/`));
  const { warnings, errors, failOn } = loadConfig(dir);
  assert.deepEqual({ warnings, errors, failOn }, { warnings: [], errors: [], failOn: 'high' });

  const second = run(dir, ['--init']);
  assert.equal(second.code, 2);
  assert.match(second.stderr, /already exists/);
  assert.equal(readFileSync(file, 'utf8'), written);
});

test('--init names the file it could not write, without a stack trace', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const dir = makeRepo(t);
  chmodSync(dir, 0o555);
  const { code, stderr } = run(dir, ['--init']);
  chmodSync(dir, 0o755);
  assert.equal(code, 2);
  assert.match(stderr, /^slop-check: could not write .*\.slopcheckrc\.json: EACCES/);
  assert.doesNotMatch(stderr, /\n +at /);
});

test('--init outside a git repository is an error', (t) => {
  const { code, stderr } = run(makeTempDir(t, 'slop-check-init-'), ['--init']);
  assert.equal(code, 2);
  assert.match(stderr, /not inside a git repository/);
});

// The root config hides the empty catch in b.js, and `ci/strict.json` does not.
function setupTwoConfigs(t) {
  const dir = makeDirtyBranch(t);
  mkdirSync(join(dir, 'ci'));
  writeFileSync(join(dir, '.slopcheckrc.json'), '{ "rules": { "empty-catch": "off" }, "ignore": ["b.js"], "typo": 1 }');
  writeFileSync(join(dir, 'ci', 'strict.json'), '{ "maxScore": 0 }');
  return dir;
}

test('--config reads the named file in place of the root config (#383)', (t) => {
  const dir = setupTwoConfigs(t);
  assert.equal(run(dir, []).code, 0);
  for (const args of [[], ['--all'], ['main']]) {
    const { code, stdout, stderr } = run(dir, [...args, '--json', '--config', 'ci/strict.json']);
    assert.equal(code, 1);
    assert.equal(JSON.parse(stdout).maxScore, 0);
    assert.deepEqual(JSON.parse(stdout).findings.map((finding) => finding.rule), ['empty-catch']);
    assert.doesNotMatch(stderr, /typo/);
  }
});

test('--config is read from the current folder, its paths from the repository root (#383)', (t) => {
  const dir = setupTwoConfigs(t);
  assert.equal(run(dir, ['--all', '--config', 'ci/strict.json', '--update-baseline', 'ci/known.json']).code, 1);
  writeFileSync(join(dir, 'ci', 'strict.json'), '{ "maxScore": 0, "baseline": "ci/known.json" }');
  const hidden = run(join(dir, 'ci'), ['--all', '--json', '--config=strict.json']);
  assert.equal(hidden.code, 0, hidden.stderr);
  assert.equal(JSON.parse(hidden.stdout).baselined, 1);

  writeFileSync(join(dir, 'ci', 'strict.json'), '{ "ignore": ["/b.js"] }');
  const ignored = run(join(dir, 'ci'), ['--all', '--json', '--config', 'strict.json']);
  assert.deepEqual(JSON.parse(ignored.stdout).findings, []);
});

test('--config works with --stdin and --commit-msg (#383)', (t) => {
  const dir = setupTwoConfigs(t);
  const diff = git(dir, 'diff', 'main');
  assert.equal(run(dir, ['--stdin', '--config', 'ci/strict.json'], {}, diff).code, 1);
  writeFileSync(join(dir, 'msg'), 'feat: add x\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n');
  writeFileSync(join(dir, 'ci', 'strict.json'), '{ "rules": { "ai-attribution": "on" }, "maxScore": 0 }');
  assert.equal(run(dir, ['--commit-msg', 'msg']).code, 0);
  assert.equal(run(dir, ['--config', 'ci/strict.json', '--commit-msg', 'msg']).code, 1);
});

test('--list-rules --config shows the rules of that file (#383)', (t) => {
  const dir = setupTwoConfigs(t);
  assert.match(run(dir, ['--list-rules']).stdout, /empty-catch\s+high\s+off/);
  writeFileSync(join(dir, 'ci', 'strict.json'), '{ "rules": { "em-dash": "on" } }');
  const { code, stdout } = run(dir, ['--list-rules', '--config', 'ci/strict.json']);
  assert.equal(code, 0);
  assert.match(stdout, /empty-catch\s+high\s+on/);
  assert.match(stdout, /em-dash\s+low\s+on/);
});

test('a --config file that is missing or broken exits 2 and is named (#383)', (t) => {
  const dir = setupTwoConfigs(t);
  writeFileSync(join(dir, 'ci', 'broken.json'), '{ "maxScore": "0" }');
  for (const args of [[], ['--all'], ['--list-rules']]) {
    const missing = run(dir, [...args, '--config', 'ci/missing.json']);
    assert.equal(missing.code, 2);
    assert.equal(missing.stdout, '');
    assert.match(missing.stderr, /slop-check: error: could not read ci\/missing\.json: ENOENT/);
    const broken = run(dir, [...args, '--config', 'ci/broken.json']);
    assert.equal(broken.code, 2);
    assert.match(broken.stderr, /"maxScore" in ci\/broken\.json must be a whole number/);
  }
  const empty = run(dir, ['--config', '']);
  assert.equal(empty.code, 2);
  assert.match(empty.stderr, /--config needs a config file/);
});

test('an empty --path refuses instead of checking the whole folder', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, 'a.js'), 'try { a(); } catch (e) {}\n');
  const empty = run(dir, ['--all', '--path', '']);
  assert.equal(empty.code, 2);
  assert.equal(empty.stdout, '');
  assert.match(empty.stderr, /slop-check: --path needs a file or folder/);
  // "." still means the current folder.
  const here = run(dir, ['--all', '--path', '.']);
  assert.equal(here.code, 0);
  assert.match(here.stdout, /1 file, 1 line/);
});

test('--init with --config exits 2 and writes nothing', (t) => {
  const dir = makeRepo(t);
  const { code, stderr } = run(dir, ['--init', '--config', 'ci/strict.json']);
  assert.equal(code, 2);
  assert.match(stderr, /--init cannot be used with --config/);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('--report-unused-ignores lists the markers that hide nothing (#386)', (t) => {
  const dir = makeRepo(t);
  mkdirSync(join(dir, 'src'));
  commitFile(dir, 'src/u.js', 'save();\n// slop-check-ignore-next-line empty-catch\nsave();\n');
  commitFile(dir, 'src/used.js', 'try { a(); } catch (e) {} // slop-check-ignore empty-catch\n');
  const row = 'src/u.js:2  slop-check-ignore-next-line empty-catch';

  const text = run(dir, ['--all', '--report-unused-ignores', '--max-score', '0']);
  assert.equal(text.code, 0);
  assert.ok(text.stdout.includes(`Unused slop-check-ignore markers and rule ids:\n  ${row}\n`), text.stdout);
  assert.doesNotMatch(text.stdout, /used\.js/);

  const json = run(dir, ['--all', '--json', '--report-unused-ignores']);
  assert.deepEqual(JSON.parse(json.stdout).unusedIgnores, [
    { file: 'src/u.js', line: 2, marker: 'slop-check-ignore-next-line', rules: ['empty-catch'] },
  ]);
  assert.ok(run(dir, ['--all', '--format', 'markdown', '--report-unused-ignores']).stdout.includes(row));
  for (const output of [['--format', 'gitlab'], ['--format', 'github'], ['--format', 'sarif'], ['--badge']]) {
    const { stdout, stderr } = run(dir, ['--all', ...output, '--report-unused-ignores']);
    assert.ok(stderr.includes(row));
    assert.equal(stdout, run(dir, ['--all', ...output]).stdout);
  }

  const without = run(dir, ['--all']).stdout;
  assert.doesNotMatch(without, /Unused/);
  assert.equal('unusedIgnores' in JSON.parse(run(dir, ['--all', '--json']).stdout), false);
  const clean = run(dir, ['--all', '--report-unused-ignores', '--path', 'src/used.js']);
  assert.match(clean.stdout, /No unused slop-check-ignore markers\./);
  const quiet = run(dir, ['--all', '--report-unused-ignores', '--quiet']);
  assert.ok(quiet.stdout.includes(row));
  assert.equal(run(dir, ['--all', '--report-unused-ignores', '--quiet', '--path', 'src/used.js']).stdout, '');
});

test('--report-unused-ignores needs --all (#386)', (t) => {
  const dir = makeRepo(t);
  for (const args of [[], ['--staged'], ['main']]) {
    const { code, stderr } = run(dir, [...args, '--report-unused-ignores']);
    assert.equal(code, 2);
    assert.match(stderr, /--report-unused-ignores only works with --all/);
  }
});

test('ignore markers report suppressed findings and skipped files without changing the exit code (#476)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'app.js', 'debugger; // slop-check-ignore\n');
  commitFile(dir, 'skipped.js', '// slop-check-ignore-file\ndebugger;\n');

  const json = run(dir, ['--all', '--json', '--max-score', '0']);
  assert.equal(json.code, 0);
  const parsed = JSON.parse(json.stdout);
  assert.equal(parsed.score, 0);
  assert.equal(parsed.suppressed, 1);
  assert.equal(parsed.suppressedFiles, 1);
  assert.deepEqual(parsed.findings, []);

  const text = run(dir, ['--all', '--max-score', '0']);
  assert.equal(text.code, 0);
  assert.match(text.stdout, /Markers hid 1 finding\./);
  assert.match(text.stdout, /1 file skipped by file markers\./);
});

test('extends in .slopcheckrc.json applies base maxScore and exits 2 on missing or looping base (#286)', (t) => {
  const dir = makeDirtyBranch(t);
  writeFileSync(join(dir, 'base.json'), JSON.stringify({ maxScore: 10 }));
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({ extends: './base.json' }));

  const failed = run(dir, []);
  assert.equal(failed.code, 1);
  assert.match(failed.stdout, /Score \d+ is above the limit of 10\./);
  assert.doesNotMatch(failed.stderr, /unknown key "extends"/);

  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({ extends: './missing.json' }));
  const missing = run(dir, []);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /could not read missing\.json/);

  writeFileSync(join(dir, 'a.json'), JSON.stringify({ extends: './b.json' }));
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ extends: './a.json' }));
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({ extends: './a.json' }));
  const loop = run(dir, []);
  assert.equal(loop.code, 2);
  assert.match(loop.stderr, /a\.json -> b\.json -> a\.json/);
});

test('--rule runs only the selected rules and ignores config and overrides (#381)', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    rules: { 'empty-catch': 'off', 'em-dash': 'off' },
    overrides: [{ files: ['src/**'], rules: { 'empty-catch': 'off', 'em-dash': 'off' } }],
  }));
  mkdirSync(join(dir, 'src'), { recursive: true });
  commitFile(dir, 'src/a.js', 'try {\n  run();\n} catch (e) {}\ndebugger;\n// hello — world\n');

  const single = JSON.parse(run(dir, ['--all', '--json', '--rule', 'empty-catch']).stdout);
  assert.deepEqual(single.findings.map((f) => f.rule), ['empty-catch']);
  assert.equal(single.score, 25);

  const repeated = JSON.parse(run(dir, ['--all', '--json', '--rule', 'empty-catch', '--rule', 'em-dash']).stdout);
  assert.deepEqual(repeated.findings.map((f) => f.rule).sort(), ['em-dash', 'empty-catch']);
  assert.equal(repeated.score, 30);
});

test('--rule works in branch, --staged, --stdin, --all and --commit-msg modes (#381)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'a.js', 'try {\n  run();\n} catch (e) {}\ndebugger;\n');
  const diff = git(dir, 'diff', 'main');

  const branch = JSON.parse(run(dir, ['main', '--json', '--rule', 'empty-catch']).stdout);
  assert.deepEqual(branch.findings.map((f) => f.rule), ['empty-catch']);

  const all = JSON.parse(run(dir, ['--all', '--json', '--rule', 'debug-leftover']).stdout);
  assert.deepEqual(all.findings.map((f) => f.rule), ['debug-leftover']);

  const stdin = JSON.parse(run(dir, ['--stdin', '--json', '--rule', 'empty-catch'], {}, diff).stdout);
  assert.deepEqual(stdin.findings.map((f) => f.rule), ['empty-catch']);

  writeFileSync(join(dir, 'b.js'), 'try {\n  work();\n} catch (e) {}\ndebugger;\n');
  git(dir, 'add', 'b.js');
  const staged = JSON.parse(run(dir, ['--staged', '--json', '--rule', 'debug-leftover']).stdout);
  assert.deepEqual(staged.findings.map((f) => f.rule), ['debug-leftover']);

  const msgFile = join(dir, 'COMMIT_EDITMSG');
  writeFileSync(msgFile, 'feat: supercharge retries\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n');
  const commitMsg = JSON.parse(run(dir, ['--commit-msg', msgFile, '--json', '--rule', 'ai-attribution']).stdout);
  assert.deepEqual(commitMsg.findings.map((f) => f.rule), ['ai-attribution']);
});

test('--rule rejects unknown rule ids and --update-baseline with exit 2 (#381)', (t) => {
  const dir = makeRepo(t);
  const unknown = run(dir, ['--all', '--rule', 'nope']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /^slop-check: unknown rule "nope"/);
  assert.match(unknown.stderr, /empty-catch/);
  assert.match(unknown.stderr, /ai-attribution/);

  const conflict = run(dir, ['--all', '--rule', 'empty-catch', '--update-baseline', 'base.json']);
  assert.equal(conflict.code, 2);
  assert.match(conflict.stderr, /--rule cannot be used with --update-baseline/);

  for (const args of [['--list-rules'], ['--explain', 'buzzword'], ['--init']]) {
    const { code, stdout, stderr } = run(dir, [...args, '--rule', 'empty-catch']);
    assert.equal(code, 2, args[0]);
    assert.equal(stdout, '');
    assert.match(stderr, /--rule only works with a check/);
  }
  assert.equal(run(dir, ['--all', '--report-unused-ignores', '--rule', 'empty-catch']).code, 2);
});

test('a rule set to "warn" reports findings without counting in score or gates (#283)', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{"rules":{"empty-catch":"warn"}}');
  writeFileSync(join(dir, 'old.js'), 'try {\n  work();\n} catch (e) {}\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'add old.js');

  const text = run(dir, ['--all', '--max-score', '0', '--fail-on', 'low']);
  assert.equal(text.code, 0, text.stderr);
  assert.equal(text.stderr, '');
  assert.match(text.stdout, /3\s+empty-catch\s+\[warn\] Error swallowed/);
  assert.match(text.stdout, /Slop score: 0\/100 {2}Hand-written/);
  assert.match(text.stdout, /^1 warning\.  Run with --badge/m);

  const jsonRun = run(dir, ['--all', '--json', '--max-score', '0', '--fail-on', 'low']);
  assert.equal(jsonRun.code, 0);
  const parsed = JSON.parse(jsonRun.stdout);
  assert.equal(parsed.score, 0);
  assert.equal(parsed.passed, true);
  assert.equal(parsed.findings[0].level, 'warn');
  assert.equal(parsed.findings[0].severity, 'high');

  const listed = run(dir, ['--list-rules']);
  assert.match(listed.stdout, /empty-catch\s+high\s+warn/);
  const listedJson = JSON.parse(run(dir, ['--list-rules', '--json']).stdout);
  assert.equal(listedJson.find((rule) => rule.id === 'empty-catch').level, 'warn');

  const forced = run(dir, ['--all', '--rule', 'empty-catch', '--max-score', '0']);
  assert.equal(forced.code, 1);
});

test('--stdin-filename reads absolute, dotted and subfolder names from the repository root (#456)', (t) => {
  const dir = makeRepo(t);
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    ignore: ['src/legacy/**'],
    overrides: [{ files: ['src/quiet/**'], rules: { 'debug-leftover': 'off' } }],
  }));
  const files = (cwd, name) => JSON.parse(run(cwd, ['--stdin-filename', name, '--json'], {}, 'debugger;\n').stdout);
  for (const [cwd, name] of [
    [dir, './src/legacy/a.js'], [dir, join(dir, 'src/legacy/a.js')], [join(dir, 'src'), 'legacy/a.js'],
  ]) {
    assert.equal(files(cwd, name).files, 0, name);
  }
  assert.deepEqual(files(dir, join(dir, 'src/quiet/a.js')).findings, []);
  assert.equal(files(join(dir, 'src'), 'new/a.js').findings[0].file, 'src/new/a.js');

  const outside = run(dir, ['--stdin-filename', '../a.js'], {}, 'debugger;\n');
  assert.equal(outside.code, 2);
  assert.match(outside.stderr, /--stdin-filename "\.\.\/a\.js" must be a file inside the repository/);
});

test('--print-config names the first reason a file is not checked (#385)', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, 'base.json'), '{"ignore":["old/**"]}');
  writeFileSync(join(dir, '.slopcheckrc.json'), '{"extends":"base.json","ignore":["gen/**","!gen/keep.js"]}');
  writeFileSync(join(dir, '.gitattributes'), 'vendored.js linguist-vendored\n');
  writeFileSync(join(dir, '.gitignore'), '*.log.js\n');
  const files = {
    'vendored.js': 'run();\n',
    'made.js': '// @generated\n',
    'off.js': 'run();\n// slop-check-ignore-file\n',
    'large.js': 'x'.repeat(1024 * 1024 + 1),
    'binary.js': 'a\0b',
    'a.log.js': 'run();\n',
    'kept.log.js': 'run();\n',
    'code.ipynb': JSON.stringify({ cells: [{ cell_type: 'markdown', source: 'text' }] }),
    'picture.png': 'x',
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  git(dir, 'add', '-f', 'kept.log.js');
  const reasonFor = (path, ...flags) => {
    const { stdout, stderr, code } = run(dir, ['--print-config', path, ...flags]);
    assert.equal(code, 0, stderr);
    return stdout.split('\n')[0];
  };
  const expected = {
    'node_modules/a.js': '"**/node_modules/**" in the built-in ignore list',
    'gen/a.js': '"gen/**" in ignore of .slopcheckrc.json',
    'old/a.js': '"old/**" in ignore of base.json',
    'picture.png': 'slop-check does not read this type of file',
    'large.js': 'it is over 1 MiB',
    'binary.js': 'it is a binary file',
    'a.log.js': 'Git ignores it and does not track it',
    'vendored.js': 'linguist-vendored in the Git attributes',
    'made.js': 'it has a generated-code header',
    'off.js': 'slop-check-ignore-file in the file',
    'code.ipynb': 'the notebook has no code cells',
  };
  for (const [path, reason] of Object.entries(expected)) {
    assert.equal(reasonFor(path), `${path} is not checked: ${reason}`);
  }
  assert.equal(reasonFor('kept.log.js'), 'kept.log.js is checked as js');
  assert.match(reasonFor('gen/keep.js'), /^gen\/keep\.js is checked as js \(there is no such file/);
  assert.equal(reasonFor('kept.log.js', '--ignore', 'kept*'), 'kept.log.js is not checked: "kept*" given with --ignore');
});

test('--print-config lists each rule with the setting that decides it (#385)', (t) => {
  const dir = makeRepo(t);
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'base.json'), '{"rules":{"buzzword":"on"}}');
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    extends: 'base.json',
    rules: { 'em-dash': 'on' },
    overrides: [{ files: ['sub/**'], rules: { 'em-dash': 'warn', 'empty-catch': 'off' } }],
  }));
  writeFileSync(join(dir, 'sub', 'a.js'), '// slop-check-ignore-file debug-leftover\n');
  const { stdout } = run(join(dir, 'sub'), ['--print-config', 'a.js']);
  const [heading, ...rows] = stdout.trimEnd().split('\n');
  assert.equal(heading, 'sub/a.js is checked as js');
  assert.deepEqual(rows.map((row) => row.split(/\s+/)[1]), RULES.map((rule) => rule.id));
  const row = (id) => rows.find((line) => line.split(/\s+/)[1] === id).replace(/ +/g, ' ');
  assert.equal(row('em-dash'), 'warn em-dash overrides for "sub/**" of .slopcheckrc.json');
  assert.equal(row('empty-catch'), 'off empty-catch overrides for "sub/**" of .slopcheckrc.json');
  assert.equal(row('buzzword'), 'on buzzword rules of base.json');
  assert.equal(row('debug-leftover'), 'on debug-leftover slop-check-ignore-file in the file hides it');
  assert.equal(row('focused-test'), 'on focused-test does not run on this kind of file');
  assert.equal(row('chat-reply-commit'), 'on chat-reply-commit reads commit messages only');
  assert.equal(row('placeholder-code'), 'on placeholder-code');

  writeFileSync(join(dir, 'n.ipynb'), JSON.stringify({ cells: [{ cell_type: 'code', source: 'x = 1' }] }));
  assert.match(run(dir, ['--print-config', 'n.ipynb']).stdout, /^n\.ipynb is checked as py\n/);
  // The first cell can be in another language than the notebook.
  writeFileSync(join(dir, 'n.ipynb'), JSON.stringify({ cells: ['%%bash\nls', 'x = 1'].map((source) => ({ cell_type: 'code', source })) }));
  assert.match(run(dir, ['--print-config', 'n.ipynb']).stdout, /^n\.ipynb is checked as py\n/);
});

test('--print-config gives a notebook the settings a run uses (#385)', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    overrides: [
      { files: ['**/*.ipynb'], rules: { 'debug-leftover': 'off' } },
      { files: ['**/*.py'], rules: { 'placeholder-code': 'off' } },
    ],
  }));
  const cell = { cell_type: 'code', source: ['# ... rest of the code\n', 'breakpoint()'] };
  writeFileSync(join(dir, 'n.ipynb'), JSON.stringify({ cells: [cell] }));
  git(dir, 'add', '.');
  const found = JSON.parse(run(dir, ['--all', '--json']).stdout).findings.map((finding) => finding.rule);
  assert.deepEqual(found, ['placeholder-code']);
  for (const name of ['n.ipynb', 'new.ipynb']) {
    const { stdout } = run(dir, ['--print-config', name]);
    assert.match(stdout, /^\S+ is checked as py/);
    assert.match(stdout, /^off +debug-leftover/m);
    assert.match(stdout, /^on +placeholder-code/m);
  }
});

test('--print-config knows a file of another repository and a path below a file (#385)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a.js', 'run();\n');
  mkdirSync(join(dir, 'inner', 'src'), { recursive: true });
  git(join(dir, 'inner'), 'init', '-q');
  writeFileSync(join(dir, 'inner', 'src', 'b.js'), 'run();\n');
  assert.match(run(dir, ['--print-config', 'inner/src/b.js']).stdout, /^inner\/src\/b\.js is not checked: it belongs to a submodule/);
  const below = run(dir, ['--print-config', 'a.js/b.js']);
  assert.equal(below.code, 0);
  assert.match(below.stdout, /there is no such file/);
});

test('--print-config refuses a folder, a path outside the repository, other flags and a broken config (#385)', (t) => {
  const dir = makeRepo(t);
  mkdirSync(join(dir, 'sub'));
  const errors = [
    [['--print-config', 'sub'], /is a folder/],
    [['--print-config', '../a.js'], /must be a file inside the repository/],
    [['--print-config', ''], /needs a file/],
    [['--print-config', 'a.js', '--all'], /cannot be used with --all/],
    [['--print-config', 'a.js', '--rule', 'em-dash'], /cannot be used with --rule/],
    [['--print-config', 'a.js', 'main'], /cannot be used with a base/],
  ];
  for (const [args, message] of errors) {
    const { code, stdout, stderr } = run(dir, args);
    assert.equal(code, 2, args.join(' '));
    assert.equal(stdout, '');
    assert.match(stderr, message);
  }
  writeFileSync(join(dir, '.slopcheckrc.json'), '{');
  assert.equal(run(dir, ['--print-config', 'a.js']).code, 2);
});

test('--no-commits skips commit messages without affecting file findings (#762)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'clean.js', 'export const value = 1;\n', 'feat: supercharge retries');

  const withCommits = run(dir, ['--max-score', '0']);
  assert.equal(withCommits.code, 1);
  assert.match(withCommits.stdout, /buzzword/);

  const skipped = run(dir, ['--no-commits', '--max-score', '0']);
  assert.equal(skipped.code, 0, skipped.stdout + skipped.stderr);
  assert.doesNotMatch(skipped.stdout, /buzzword/);

  commitFile(dir, 'dirty.js', '// Updated to use the new cache API\n', 'chore: supercharge again');

  const fileOnly = run(dir, ['--no-commits', '--json']);
  assert.equal(fileOnly.code, 0);
  const parsed = JSON.parse(fileOnly.stdout);
  assert.equal(parsed.findings.filter((f) => f.commit).length, 0);
  const fileFindings = parsed.findings.filter((f) => f.file);
  assert.equal(fileFindings.length, 1);
  assert.equal(fileFindings[0].file, 'dirty.js');

  const conflict = run(dir, ['--no-commits', '--commit-msg', 'msg.txt']);
  assert.equal(conflict.code, 2);
  assert.match(conflict.stderr, /cannot be used with --commit-msg/);
});

test('checks extensionless scripts by shebang across --all, --staged, branch and --print-config (#742)', (t) => {
  const dir = makeRepo(t);
  mkdirSync(join(dir, 'bin'), { recursive: true });
  commitFile(dir, 'bin/deploy', '#!/usr/bin/env bash\necho ok\n', 'add deploy');
  commitFile(dir, 'bin/release', '#!/usr/bin/env node\nconsole.log("ok");\n', 'add release');
  commitFile(dir, 'bin/deploy.sh', '#!/usr/bin/env bash\n# Updated to use the new cache API\n', 'add deploy.sh');
  commitFile(dir, 'LICENSE', 'MIT License\n', 'add license');

  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'bin/deploy', '#!/usr/bin/env bash\necho ok\n# Updated to use the new cache API\n', 'edit deploy');
  commitFile(dir, 'bin/release', '#!/usr/bin/env node\nconsole.log("ok");\n// Updated to use the new cache API\n', 'edit release');

  const branchRes = JSON.parse(run(dir, ['--json']).stdout);
  assert.deepEqual(
    branchRes.findings.filter((f) => f.file).map((f) => f.file).sort(),
    ['bin/deploy', 'bin/release']
  );

  const allRes = JSON.parse(run(dir, ['--all', '--json']).stdout);
  assert.deepEqual(
    allRes.findings.filter((f) => f.file).map((f) => f.file).sort(),
    ['bin/deploy', 'bin/deploy.sh', 'bin/release']
  );

  writeFileSync(join(dir, 'bin/staged-tool'), '#!/usr/bin/env python3\n# Updated to use the new cache API\n');
  git(dir, 'add', 'bin/staged-tool');
  const stagedRes = JSON.parse(run(dir, ['--staged', '--json']).stdout);
  assert.deepEqual(
    stagedRes.findings.filter((f) => f.file).map((f) => f.file),
    ['bin/staged-tool']
  );

  const printDeploy = run(dir, ['--print-config', 'bin/deploy']);
  assert.equal(printDeploy.code, 0);
  assert.match(printDeploy.stdout, /bin\/deploy is checked as sh/);

  const printLicense = run(dir, ['--print-config', 'LICENSE']);
  assert.equal(printLicense.code, 0);
  assert.match(printLicense.stdout, /LICENSE is not checked: slop-check does not read this type of file/);
});
