import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as api from '@tisankan/slop-check';
import { commitFile, git, makeDirtyBranch, makeRepo, makeTempDir } from './helpers.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIN = join(ROOT, 'bin', 'slop-check.js');
const { check, SlopCheckError } = api;

const DIFF = 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -0,0 +1 @@\n+debugger;\n';

test('only check and SlopCheckError are exported (#387)', async () => {
  assert.deepEqual(Object.keys(api).sort(), ['SlopCheckError', 'check']);
  await assert.rejects(import('@tisankan/slop-check/src/run.js'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
  for (const file of ['package.json', 'schema/slopcheckrc.schema.json']) {
    assert.ok(import.meta.resolve(`@tisankan/slop-check/${file}`).endsWith(file));
  }
});

test('check() returns the fields of --json in each mode (#387)', (t) => {
  const dir = makeDirtyBranch(t);
  writeFileSync(join(dir, 'c.js'), 'debugger;\n');
  git(dir, 'add', 'c.js');
  const modes = [
    [{}, []],
    [{ base: 'main', paths: ['b.js'] }, ['main', '--path', 'b.js']],
    [{ base: 'main..HEAD' }, ['main..HEAD']],
    [{ mode: 'staged' }, ['--staged']],
    [{ mode: 'all' }, ['--all']],
  ];
  for (const [options, flags] of modes) {
    const { warnings, ...fields } = check({ cwd: dir, ...options });
    const cli = spawnSync(process.execPath, [BIN, ...flags, '--json'], { cwd: dir, encoding: 'utf8' });
    assert.deepEqual(fields, JSON.parse(cli.stdout), flags.join(' '));
    assert.deepEqual(warnings, []);
    assert.ok(fields.findings.length > 0);
  }
  assert.deepEqual(check({ cwd: dir, mode: 'stdin', diffText: DIFF }).findings.map((f) => f.rule), ['debug-leftover']);
  assert.equal(check({ cwd: makeTempDir(t, 'slop-check-api-'), mode: 'stdin', diffText: DIFF }).score > 0, true);
});

test('check() reads the limits and the warnings of the config (#387)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a.js', 'debugger;\n');
  assert.equal(check({ cwd: dir, mode: 'all' }).passed, true);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{"failOn":"low","typo":1}');
  const result = check({ cwd: dir, mode: 'all' });
  assert.equal(result.passed, false);
  assert.equal(result.failOn, 'low');
  assert.match(result.warnings[0], /unknown key "typo"/);
  assert.deepEqual(check({ cwd: dir, mode: 'all', paths: ['none'] }).warnings.slice(1), ['paths selected no files to check']);
});

test('check() throws SlopCheckError for a broken config, a wrong option and a Git error (#387)', (t) => {
  const dir = makeRepo(t);
  const wrong = [
    [{ mode: 'every' }, /unknown mode "every"/],
    [{ ref: 'main' }, /unknown option "ref"/],
    [{ base: 'nope' }, /unknown base "nope"/],
    [{ mode: 'staged', base: 'main' }, /base only works/],
    [{ base: 1 }, /base must be a string/],
    [{ cwd: 5 }, /cwd must be a string/],
    [{ paths: 'src' }, /paths must be a list/],
    [{ mode: 'stdin' }, /needs diffText/],
    [{ mode: 'all', diffText: DIFF }, /no other mode takes it/],
    [{ mode: 'stdin', diffText: 'not a diff' }, /not a unified diff/],
  ];
  for (const [options, message] of wrong) {
    assert.throws(() => check({ cwd: dir, ...options }), (error) => error instanceof SlopCheckError && message.test(error.message));
  }
  assert.throws(() => check(null), SlopCheckError);
  assert.throws(() => check({ cwd: makeTempDir(t, 'slop-check-api-') }), SlopCheckError);
  writeFileSync(join(dir, '.slopcheckrc.json'), '{');
  assert.throws(() => check({ cwd: dir, mode: 'all' }), (error) => error instanceof SlopCheckError && /could not read \.slopcheckrc\.json/.test(error.message));
});

test('check() throws SlopCheckError for a file it cannot read (#387)', { skip: process.platform === 'win32' || process.getuid() === 0 }, (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a.js', 'run();\n');
  chmodSync(join(dir, 'a.js'), 0o000);
  assert.throws(() => check({ cwd: dir, mode: 'all' }), (error) => error instanceof SlopCheckError && error.cause.code === 'EACCES');
});

test('the packed package holds every file the API and the command import (#387)', (t) => {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const dir = makeTempDir(t, 'slop-check-api-');
  const output = execFileSync(npm, ['pack', '--json', '--pack-destination', dir], {
    cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32',
  });
  // npm 12 prints an object with the package name as its key, older versions print a list.
  const packed = new Set(Object.values(JSON.parse(output))[0].files.map((file) => file.path));
  const seen = new Set();
  const visit = (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    assert.ok(packed.has(path), `${path} is not in the package`);
    const folder = new URL(`../${path}`, import.meta.url);
    for (const [, name] of readFileSync(folder, 'utf8').matchAll(/^import .* from '(\.[^']+)';$/gm)) {
      visit(fileURLToPath(new URL(name, folder)).slice(ROOT.length).replaceAll('\\', '/'));
    }
  };
  visit('src/index.js');
  visit('bin/slop-check.js');
  assert.ok(seen.size > 10);
});
