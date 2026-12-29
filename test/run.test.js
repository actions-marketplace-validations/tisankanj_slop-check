import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, symlinkSync, chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePathFilter, runCheck } from '../src/run.js';
import { git as runGit, readFilesAtRevision, SlopCheckError } from '../src/git.js';
import { formatJson, formatText } from '../src/report.js';
import { initRepo, makeTempDir } from './helpers.js';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

test('a wildcard --path does not backtrack on a long path', (t) => {
  // One `.*` per `*` took seconds on a long nonmatching path, and the filter runs
  // before every other one.
  const dir = makeTempDir(t, 'slop-check-path-');
  const filter = makePathFilter(dir, dir, ['**/**/**/**/x.js']);
  const long = `${'a/'.repeat(25)}y.js`;
  assert.equal(filter(long), false);
});

test('notebook cell magics select their own language and preserve Python line magics', (t) => {
  const dir = makeRepo(t);
  const cells = [
    { cell_type: 'code', source: '%%javascript\n// Let me check this\n' },
    { cell_type: 'code', source: '%%js\n// Let me check this\n' },
    { cell_type: 'code', source: '%%sql\n-- Let me check this\n' },
    { cell_type: 'code', source: '%%writefile notes.md\n# Project notes\n' },
    { cell_type: 'code', source: '%%time\n# Let me check this\n' },
    { cell_type: 'code', source: '%%capture\n# Let me check this\n' },
    { cell_type: 'code', source: '%%bash\n# Let me check this\n' },
    { cell_type: 'code', source: '%%ruby\n# Let me check this\n' },
    { cell_type: 'code', source: '%%perl\n# Let me check this\n' },
  ];
  commitFile(dir, 'magics.ipynb', JSON.stringify({ cells }));
  const result = runCheck({ cwd: dir, mode: 'all', paths: ['magics.ipynb'], notebooks: true });
  assert.deepEqual(result.findings.map(({ cell }) => cell), [1, 2, 3, 5, 6, 7, 8, 9]);
});

test('Python cell magics are checked, and a %%writefile cell of a test notebook is test code', (t) => {
  const dir = makeRepo(t);
  const cells = ['%%timeit -n 10', '%%prun', '%%python3', '%%writefile -a "app.py"', '%%html'].map((magic) => (
    { cell_type: 'code', source: `${magic}\nbreakpoint()\n` }
  ));
  commitFile(dir, 'magics.ipynb', JSON.stringify({ cells }));
  mkdirSync(join(dir, 'tests'));
  commitFile(dir, 'tests/magics.ipynb', JSON.stringify({ cells }));
  const result = runCheck({ cwd: dir, mode: 'all', notebooks: true });
  assert.deepEqual(result.findings.map(({ file, cell }) => [file, cell]), [1, 2, 3, 4].map((cell) => ['magics.ipynb', cell]));
});

function makeRepo(t) {
  const dir = makeTempDir(t, 'slop-check-run-');
  initRepo(dir);
  writeFileSync(join(dir, 'clean.js'), 'const a = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'chore: start');
  return dir;
}

function commitFile(dir, path, content, message = 'feat: change') {
  writeFileSync(join(dir, path), content);
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', message);
}

function ruleIds(result) {
  return result.findings.map((finding) => finding.rule);
}

test('branch, staged and all scans skip generated and vendored paths', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, '.gitattributes'), '*.js linguist-generated=true\nkeep.js linguist-generated=false\nlib.js -linguist-generated linguist-vendored\n');
  for (const file of ['two words.js', 'keep.js', 'lib.js']) writeFileSync(join(dir, file), 'debugger;\n');
  git(dir, 'add', '.');
  const check = (mode, extra = {}) => runCheck({ cwd: dir, mode, paths: ['two words.js', 'keep.js', 'lib.js'], ...extra });
  for (const mode of ['branch', 'all', 'staged']) {
    const result = check(mode);
    assert.equal(result.ignoredFiles, 2);
    assert.deepEqual(result.findings.map(f => f.file), ['keep.js']);
  }
  writeFileSync(join(dir, '.gitattributes'), '');
  assert.equal(check('staged').ignoredFiles, 2);
  git(dir, 'commit', '-q', '-m', 'feat: add client');
  assert.equal(check('branch', { committedOnly: true }).ignoredFiles, 2);
  assert.equal(check('branch').ignoredFiles, 0);
});

test('a Git without check-attr --source still checks the marked files', { skip: process.platform === 'win32' }, (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, '.gitattributes'), '*.js linguist-generated\n');
  commitFile(dir, 'client.js', 'debugger;\n');
  const check = () => runCheck({ cwd: dir, mode: 'branch', committedOnly: true });
  const rangeCheck = () => runCheck({ cwd: dir, mode: 'branch', ref: 'main..feature' });
  assert.equal(check().ignoredFiles, 1);
  assert.equal(rangeCheck().ignoredFiles, 1);

  const bin = makeTempDir(t, 'slop-check-old-git-');
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *-source=*) echo "error: unknown option" >&2; exit 129;; esac\nexec "${realGit}" "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = `${bin}:${path}`;
  for (const result of [check(), rangeCheck()]) {
    assert.equal(result.ignoredFiles, 0);
    assert.deepEqual(ruleIds(result), ['debug-leftover']);
  }
});

test('branch mode finds only lines added on the branch', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'old.js', 'debugger;\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'new.js', 'const b = 2;\ndebugger;\n');
  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings.map((f) => [f.rule, f.file, f.line]), [['debug-leftover', 'new.js', 2]]);
  assert.equal(result.base, 'main');
  assert.equal(result.files, 1);
  assert.equal(result.addedLines, 2);
});

test('branch mode falls back when origin/HEAD points to a deleted branch', (t) => {
  const dir = makeRepo(t);
  git(dir, 'update-ref', 'refs/remotes/origin/master', 'HEAD');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/master');
  commitFile(dir, 'old.js', 'debugger;\n');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(dir, 'update-ref', '-d', 'refs/remotes/origin/master');
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'new.js', 'debugger;\n');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.equal(result.base, 'origin/main');
  assert.deepEqual(result.findings.map((f) => f.file), ['new.js']);
});

test('branch mode still prefers a valid remote default branch', (t) => {
  const dir = makeRepo(t);
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  commitFile(dir, 'old.js', 'debugger;\n');
  git(dir, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'new.js', 'debugger;\n');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.equal(result.base, 'origin/trunk');
  assert.deepEqual(result.findings.map((f) => f.file), ['new.js']);
});

test('branch mode includes uncommitted changes to tracked files', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  appendFileSync(join(dir, 'clean.js'), 'debugger;\n');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch' })), ['debug-leftover']);
});

test('on main with no changes there is nothing to check', (t) => {
  const dir = makeRepo(t);
  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.equal(result.base, null);
  assert.equal(result.addedLines, 0);
  assert.equal(result.score, 0);
});

test('on main, uncommitted changes are checked against HEAD', (t) => {
  const dir = makeRepo(t);
  appendFileSync(join(dir, 'clean.js'), 'debugger;\n');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch' })), ['debug-leftover']);
});

test('staged mode ignores unstaged edits', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, 'staged.js'), 'debugger;\n');
  git(dir, 'add', 'staged.js');
  appendFileSync(join(dir, 'clean.js'), '// Let me check this\n');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), ['debug-leftover']);
});

test('all mode checks notebook code cells and reports one-based cell/line locations', (t) => {
  const dir = makeRepo(t);
  const code = ['try:\n', '    load()\n', 'except:\n', '    pass\n', 'print("here")'];
  commitFile(dir, 'same.py', code.join(''));
  commitFile(dir, 'example.ipynb', JSON.stringify({
    cells: [
      { cell_type: 'markdown', source: code },
      { cell_type: 'code', source: code, outputs: [{ text: code }] },
      { cell_type: 'code', source: code.join('') },
    ],
  }));
  const result = runCheck({ cwd: dir, mode: 'all', paths: ['example.ipynb'], notebooks: true });
  assert.equal(result.files, 1);
  assert.equal(result.addedLines, 10);
  const json = JSON.parse(formatJson(result));
  const locations = json.findings.map(({ file, cell, line, rule }) => [file, cell, line, rule]);
  const sameRules = runCheck({ cwd: dir, mode: 'all', paths: ['same.py'] }).findings;
  assert.deepEqual(locations, [2, 3].flatMap((cell) =>
    sameRules.map(({ line, rule }) => ['example.ipynb', cell, line, rule])));
  const text = formatText(result, { color: false });
  assert.match(text, /cell 2, line 3 {2}empty-catch/);
  assert.match(text, /cell 3, line 3 {2}empty-catch/);
  assert.match(text, /cell 3, line 5 {2}debug-leftover/);
});

test('notebooks use the comment syntax of C#, F#, PowerShell and C++ kernels (#713)', (t) => {
  const dir = makeRepo(t);
  const kernels = {
    cs: 'C#', fs: 'F#', ps: 'PowerShell', cpp: 'C++',
    cpp11: 'C++11', cpp14: 'C++14', cpp17: 'C++17', cpp20: 'C++20',
  };
  for (const [name, language] of Object.entries({ ...kernels, unknown: 'C++unknown' })) {
    const source = language === 'PowerShell' ? '# Let me check this' : '// Let me check this';
    writeFileSync(join(dir, `${name}.ipynb`), JSON.stringify({
      metadata: { kernelspec: { language } },
      cells: [{ cell_type: 'code', source }],
    }));
  }
  git(dir, 'add', '.');
  const result = runCheck({ cwd: dir, mode: 'all', notebooks: true });
  const expected = Object.keys(kernels).map(name => `${name}.ipynb`);
  assert.deepEqual(result.findings.map(f => f.file).sort(), expected.sort());
  assert.deepEqual(result.notebookWarnings, ['unknown.ipynb: notebook language is not supported']);
});

test('the kernel sets the comment syntax but the notebook name still marks test code', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'Dockerfile.test.ipynb', JSON.stringify({
    metadata: { language_info: { name: 'C#' } },
    cells: [{ cell_type: 'code', source: '// Let me check this\nConsole.WriteLine("here");' }],
  }));
  const result = runCheck({ cwd: dir, mode: 'all', notebooks: true });
  assert.deepEqual(ruleIds(result), ['narration-comment']);
});

test('staged notebooks read the index, not the worktree, and keep original path configuration', (t) => {
  const dir = makeRepo(t);
  const path = join(dir, 'staged.ipynb');
  const notebook = (source) => JSON.stringify({
    metadata: { kernelspec: { language: 'javascript' } },
    cells: [{ cell_type: 'code', source }],
  });
  writeFileSync(path, notebook('debugger;\n'));
  git(dir, 'add', 'staged.ipynb');
  writeFileSync(path, notebook('const x = 1;\n'));
  const result = runCheck({ cwd: dir, mode: 'staged', notebooks: true });
  assert.deepEqual(result.findings.map(({ file, cell, line, rule }) => [file, cell, line, rule]),
    [['staged.ipynb', 1, 1, 'debug-leftover']]);

  const branch = runCheck({ cwd: dir, mode: 'branch', notebooks: true });
  assert.deepEqual(branch.findings, []);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    overrides: [{ files: ['staged.ipynb'], rules: { 'debug-leftover': 'off' } }],
  }));
  const overridden = runCheck({ cwd: dir, mode: 'staged', notebooks: true });
  assert.equal(overridden.files, 1);
  assert.deepEqual(overridden.findings, []);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({ ignore: ['staged.ipynb'] }));
  assert.equal(runCheck({ cwd: dir, mode: 'staged', notebooks: true }).files, 0);
});

test('staged notebook deletion-only edits still check the whole index copy', (t) => {
  const dir = makeRepo(t);
  const notebook = JSON.stringify({ cells: [{ cell_type: 'code', source: 'print("here")' }] });
  commitFile(dir, 'trimmed.ipynb', notebook + '\n\n');
  writeFileSync(join(dir, 'trimmed.ipynb'), notebook + '\n');
  git(dir, 'add', 'trimmed.ipynb');
  const result = runCheck({ cwd: dir, mode: 'staged', notebooks: true });
  assert.deepEqual(result.findings.map(({ file, cell, line }) => [file, cell, line]),
    [['trimmed.ipynb', 1, 1]]);
});

const cellPlaces = (result) => result.findings.map(({ file, cell, line, rule }) => [file, cell, line, rule]);

test('branch mode checks only the notebook code cells whose source changed', (t) => {
  const dir = makeRepo(t);
  const code = (source, run = 1) => ({ cell_type: 'code', execution_count: run, source, outputs: [{ text: `run ${run}` }] });
  const text = (source) => ({ cell_type: 'markdown', source });
  const notebook = (...cells) => JSON.stringify({ cells }, null, 1);
  const branch = (extra) => runCheck({ cwd: dir, mode: 'branch', ref: 'main', notebooks: true, ...extra });
  commitFile(dir, 'old.ipynb', notebook(text('Intro'), code('print("here")'), code('x = 1')));
  git(dir, 'checkout', '-q', '-b', 'feature');

  // Outputs, execution counts and Markdown change, and a cell moves.
  commitFile(dir, 'old.ipynb', notebook(code('x = 1', 7), text('New intro'), code('print("here")', 8)));
  const untouched = branch();
  assert.deepEqual([untouched.findings, untouched.files, untouched.addedLines], [[], 0, 0]);

  commitFile(dir, 'old.ipynb', notebook(code('x = 1'), text('Intro'), code('print("here")'), code('x = 2\nprint("here")')));
  commitFile(dir, 'new.ipynb', notebook(code('print("here")')));
  const changed = branch();
  assert.deepEqual(cellPlaces(changed), [['new.ipynb', 1, 1, 'debug-leftover'], ['old.ipynb', 4, 2, 'debug-leftover']]);
  assert.equal(changed.addedLines, 3);

  // The base has this cell once, so the copy is new.
  commitFile(dir, 'old.ipynb', notebook(code('print("here")'), code('x = 1'), code('print("here")')));
  assert.deepEqual(cellPlaces(branch({ paths: ['old.ipynb'] })), [['old.ipynb', 3, 1, 'debug-leftover']]);

  // Like other files, a branch run reads the notebook on disk, and new files git does not track.
  writeFileSync(join(dir, 'new.ipynb'), notebook(code('x = 3')));
  writeFileSync(join(dir, 'untracked.ipynb'), notebook(code('print("here")')));
  assert.deepEqual(cellPlaces(branch({ untracked: true })), [
    ['old.ipynb', 3, 1, 'debug-leftover'], ['untracked.ipynb', 1, 1, 'debug-leftover'],
  ]);
});

test('branch mode compares a renamed notebook with its old path and respects markers in unchanged cells', (t) => {
  const dir = makeRepo(t);
  const notebook = (...sources) => JSON.stringify({ cells: sources.map((source) => ({ cell_type: 'code', source })) }, null, 1);
  const kept = Array.from({ length: 20 }, (_, i) => `value_${i} = ${i}`);
  commitFile(dir, 'a.ipynb', notebook(...kept, 'print("here")'));
  commitFile(dir, 'ignored.ipynb', notebook('# slop-check-ignore-file'));
  git(dir, 'checkout', '-q', '-b', 'feature');
  git(dir, 'mv', 'a.ipynb', 'b.ipynb');
  commitFile(dir, 'b.ipynb', notebook(...kept, 'print("here")', 'y = 1\nprint("here")'));
  commitFile(dir, 'ignored.ipynb', notebook('# slop-check-ignore-file', 'print("here")'));
  const result = runCheck({ cwd: dir, mode: 'branch', ref: 'main', notebooks: true });
  assert.deepEqual(cellPlaces(result), [['b.ipynb', 22, 2, 'debug-leftover']]);
  assert.equal(result.ignoredFiles, 1);
});

test('clearing the outputs of a notebook over the size limit does not make its old cells new', (t) => {
  const dir = makeRepo(t);
  const notebook = (outputs, ...sources) => JSON.stringify({ cells: sources.map((source) => ({ cell_type: 'code', source, outputs })) });
  commitFile(dir, 'a.ipynb', notebook(['x'.repeat(1024 * 1024)], 'print("here")'));
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'a.ipynb', notebook([], 'print("here")', 'x = 1'));
  const result = runCheck({ cwd: dir, mode: 'branch', ref: 'main', notebooks: true });
  assert.deepEqual([result.findings, result.addedLines, result.skippedLarge], [[], 1, 0]);
});

test('a range reads notebooks from its two commits, not from disk', (t) => {
  const dir = makeRepo(t);
  const notebook = (...sources) => JSON.stringify({ cells: sources.map((source) => ({ cell_type: 'code', source })) }, null, 1);
  commitFile(dir, 'a.ipynb', notebook('x = 1'));
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'a.ipynb', notebook('x = 1', 'print("here")'));
  commitFile(dir, 'big.ipynb', notebook('y'.repeat(1024 * 1024)));
  git(dir, 'checkout', '-q', 'main');
  writeFileSync(join(dir, 'a.ipynb'), notebook('x = 1', 'x = 2', 'print("here")'));
  writeFileSync(join(dir, 'untracked.ipynb'), notebook('print("here")'));
  const check = (ref) => runCheck({ cwd: dir, mode: 'branch', ref, notebooks: true, untracked: true });
  const result = check('main..feature');
  assert.deepEqual(cellPlaces(result), [['a.ipynb', 2, 1, 'debug-leftover']]);
  assert.equal(result.skippedLarge, 1);
  assert.equal(check('feature..main').files, 0);
});

test('oversized notebooks stay outside the source file limit', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'large.ipynb', JSON.stringify({
    cells: [{ cell_type: 'code', source: 'print("here")', outputs: ['x'.repeat(1024 * 1024)] }],
  }));
  for (const mode of ['all', 'staged', 'branch']) {
    if (mode === 'staged') {
      appendFileSync(join(dir, 'large.ipynb'), '\n');
      git(dir, 'add', 'large.ipynb');
    }
    const result = runCheck({ cwd: dir, mode, paths: ['large.ipynb'], notebooks: true });
    assert.equal(result.files, 0);
    assert.equal(result.skippedLarge, 1, mode);
  }
});

test('slop-check-ignore-file in one cell counts for the whole notebook', (t) => {
  const dir = makeRepo(t);
  const code = 'try:\n    load()\nexcept:\n    pass\nprint("here")';
  const notebook = (marker) => JSON.stringify({
    cells: [{ cell_type: 'code', source: code }, { cell_type: 'code', source: marker }],
  });
  commitFile(dir, 'a.ipynb', notebook('# slop-check-ignore-file'));
  const skipped = runCheck({ cwd: dir, mode: 'all', paths: ['a.ipynb'], notebooks: true });
  assert.deepEqual([skipped.files, skipped.ignoredFiles, skipped.findings.length], [0, 1, 0]);

  commitFile(dir, 'a.ipynb', notebook('# slop-check-ignore-file empty-catch'));
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'all', paths: ['a.ipynb'], notebooks: true })), ['debug-leftover']);
});

test('a malformed notebook is skipped with a warning and does not suppress other files', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'broken.ipynb', '{invalid');
  const result = runCheck({ cwd: dir, mode: 'all', notebooks: true });
  assert.deepEqual(result.notebookWarnings, ['broken.ipynb: not valid notebook JSON']);
  assert.equal(result.files, 1);
});

test('focused tests are flagged in branch, staged and all modes', (t) => {
  const dir = makeRepo(t);
  const path = 'cart.test.js';
  commitFile(dir, path, 'const example = `\ncart\n`;\n/* Example:\ncart\n*/\n');
  git(dir, 'checkout', '-q', '-b', 'feature');

  const callees = ['describe.only', 'it.only', 'test.only', 'context.only', 'suite.only',
    'test.describe.only', 'fit', 'fdescribe'];
  const focused = callees.map((callee) => `${callee}('cart', checkCart);`);
  const lines = ['const example = `', focused[0], '`;', '/* Example:', focused[1], '*/', ...focused];
  writeFileSync(join(dir, path), lines.join('\n') + '\n');
  git(dir, 'add', path);

  for (const mode of ['branch', 'staged', 'all']) {
    const result = runCheck({ cwd: dir, mode, ref: mode === 'branch' ? 'main' : undefined });
    assert.deepEqual(result.findings.map(({ rule, file, line, weight }) => [rule, file, line, weight]),
      callees.map((_, index) => ['focused-test', path, index + 7, 5]), mode);
  }
});

test('diff modes read multiline openers on unchanged lines', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'prompt.js', 'const prompt = `\nWelcome\n`;\n// Let me check\n');
  writeFileSync(join(dir, 'prompt.js'), 'const prompt = `\n// Let me know the total\n`;\n// Let me check\n');
  git(dir, 'add', 'prompt.js');

  const branch = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(branch.findings, []);
  assert.equal(branch.addedLines, 1);

  writeFileSync(join(dir, 'prompt.js'), 'const prompt = 1;\n// Let me know the total\n');
  const staged = runCheck({ cwd: dir, mode: 'staged' });
  assert.deepEqual(staged.findings, []);
  assert.equal(staged.addedLines, 1);
});

test('diff modes read heredoc openers on unchanged lines', (t) => {
  const dir = makeRepo(t);
  const paths = ['notes.rb', 'run.sh', 'run.bash', 'run.zsh', 'Rakefile'];
  for (const path of paths) {
    const open = path.endsWith('.rb') || path === 'Rakefile' ? 'text = <<~EOF' : 'cat <<EOF';
    commitFile(dir, path, `${open}\nWelcome\nEOF\n# Let me check\n`);
  }
  for (const path of paths) {
    const open = path.endsWith('.rb') || path === 'Rakefile' ? 'text = <<~EOF' : 'cat <<EOF';
    writeFileSync(join(dir, path), `${open}\n# Let me check the total\nEOF\n# Let me check\n`);
    git(dir, 'add', path);
  }

  for (const mode of ['branch', 'staged', 'all']) {
    const result = runCheck({ cwd: dir, mode });
    if (mode === 'all') {
      assert.equal(result.findings.length, 5);
      assert.ok(result.findings.every((finding) => finding.line === 4 && finding.rule === 'narration-comment'));
    } else {
      assert.deepEqual(result.findings, []);
      assert.equal(result.addedLines, 5);
    }
  }
});

test('diff modes read multi-line string openers on unchanged lines', (t) => {
  const dir = makeRepo(t);
  const files = [
    ['notes.dart', "var s = '''", "''';", '//'],
    ['notes.cpp', 'auto s = R"(', ')";', '//'],
    ['notes.php', '<?php $s = <<<TEXT', 'TEXT;', '//'],
    ['notes.ex', 's = """', '"""', '#'],
  ];
  for (const [path, open, close] of files) {
    commitFile(dir, path, `${open}\nWelcome\n${close}\n`);
  }
  for (const [path, open, close, marker] of files) {
    writeFileSync(join(dir, path), `${open}\n${marker} Let me add this for you\n${close}\n`);
    git(dir, 'add', path);
  }

  const result = runCheck({ cwd: dir, mode: 'staged' });
  assert.deepEqual(result.findings, []);
  assert.equal(result.addedLines, 4);
});

// A root user can read any file, so the test cannot make one unreadable there.
const canDenyRead = process.platform !== 'win32' && process.getuid?.() !== 0;

test('all mode fails on a tracked file it cannot read instead of leaving it out', { skip: !canDenyRead }, (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'secret.js', 'debugger;\n');
  chmodSync(join(dir, 'secret.js'), 0o000);
  try {
    assert.throws(() => runCheck({ cwd: dir, mode: 'all' }), { code: 'EACCES' });
  } finally {
    chmodSync(join(dir, 'secret.js'), 0o644);
  }
});

test('all mode scans every tracked file', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'old.js', 'debugger;\n');
  const result = runCheck({ cwd: dir, mode: 'all' });
  assert.deepEqual(ruleIds(result), ['debug-leftover']);
  assert.equal(result.files, 2);
  assert.equal(result.base, null);
});

test('commit messages are checked in branch mode', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'b.js', 'const b = 2;\n', 'feat: supercharge b');
  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].rule, 'buzzword');
  assert.equal(result.findings[0].commit.length, 7);
});

test('ignored and unknown files do not count', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  mkdirSync(join(dir, 'node_modules'));
  writeFileSync(join(dir, 'node_modules', 'x.js'), 'debugger;\n');
  writeFileSync(join(dir, 'notes.xyz'), 'debugger;\n');
  git(dir, 'add', '-f', '.');
  git(dir, 'commit', '-q', '-m', 'chore: add files');
  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.equal(result.files, 0);
  assert.equal(result.addedLines, 0);
  assert.deepEqual(result.findings, []);
});

test('config passed in is used', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'b.js', 'debugger;\n');
  const config = { rules: { 'debug-leftover': 'off' }, ignore: [], maxScore: null, warnings: [] };
  assert.deepEqual(runCheck({ cwd: dir, mode: 'branch', config }).findings, []);
});

test('a renamed file with a space in its new name reports the new path', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  git(dir, 'mv', 'clean.js', 'new name.js');
  appendFileSync(join(dir, 'new name.js'), 'debugger;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'refactor: rename');
  assert.deepEqual(runCheck({ cwd: dir, mode: 'branch' }).findings.map((f) => f.file), ['new name.js']);
});

test('a base commit missing from the clone names fetch-depth', (t) => {
  const dir = makeRepo(t);
  assert.throws(
    () => runCheck({ cwd: dir, mode: 'branch', baseSha: 'deadbeef'.repeat(5) }),
    (error) => error instanceof SlopCheckError && /fetch-depth: 0/.test(error.message),
  );
});

test('outside a git repository it throws a readable error', (t) => {
  const dir = makeTempDir(t, 'slop-check-nogit-');
  assert.throws(
    () => runCheck({ cwd: dir, mode: 'branch' }),
    (error) => error instanceof SlopCheckError && error.message === 'not inside a git repository',
  );
});

test('a repository with no commits throws a readable error', (t) => {
  const dir = makeTempDir(t, 'slop-check-empty-');
  initRepo(dir);
  assert.throws(
    () => runCheck({ cwd: dir, mode: 'branch' }),
    (error) => error instanceof SlopCheckError && /no commits yet/.test(error.message),
  );
});

test('a submodule bump adds no files even when Git expands submodule diffs', (t) => {
  const dir = makeRepo(t);
  const lib = join(dir, 'lib');
  mkdirSync(lib);
  initRepo(lib);
  commitFile(lib, 's.js', 'const x = 1;\n');
  git(dir, 'submodule', 'add', '-q', './lib', 'lib');
  git(dir, 'commit', '-q', '-m', 'chore: add lib');
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(lib, 's.js', 'const x = 1;\ndebugger;\n');
  git(dir, 'add', 'lib');

  for (const format of ['diff', 'log']) {
    git(dir, 'config', 'diff.submodule', format);
    for (const mode of ['branch', 'staged']) {
      const result = runCheck({ cwd: dir, mode });
      assert.equal(result.files, 0, `${mode} with diff.submodule=${format}`);
      assert.deepEqual(result.findings, []);
    }
  }
});

test('all mode skips tracked directories such as submodules or symlinks', (t) => {
  const dir = makeRepo(t);
  mkdirSync(join(dir, 'real'));
  writeFileSync(join(dir, 'real', 'x.txt'), 'x\n');
  symlinkSync('real', join(dir, 'linked.js'));
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'chore: link');
  assert.doesNotThrow(() => runCheck({ cwd: dir, mode: 'all' }));
});

test('a new file with a tab in its name keeps its path in branch mode', { skip: process.platform === 'win32' }, (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'a\tb.js', 'debugger;\n');
  assert.deepEqual(runCheck({ cwd: dir, mode: 'branch' }).findings.map((f) => f.file), ['a\tb.js']);
});

test('renamed files are not treated as new even when diff.renames is off', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'old.js', 'debugger;\n');
  git(dir, 'config', 'diff.renames', 'false');
  git(dir, 'checkout', '-q', '-b', 'feature');
  git(dir, 'mv', 'old.js', 'new.js');
  git(dir, 'commit', '-q', '-m', 'refactor: rename');
  assert.deepEqual(runCheck({ cwd: dir, mode: 'branch' }).findings, []);
});

test('a low diff.renameLimit does not make moved files and notebooks count as new', (t) => {
  const dir = makeRepo(t);
  const kept = Array.from({ length: 20 }, (_, i) => `const value${i} = ${i};`);
  const text = {
    js: (...lines) => ['debugger;', ...kept, ...lines, ''].join('\n'),
    ipynb: (...lines) => JSON.stringify({ cells: ['print("here")', ...kept, ...lines].map((source) => ({ cell_type: 'code', source })) }, null, 1),
  };
  const moves = [['a.js', 'c.js'], ['b.js', 'd.js'], ['a.ipynb', 'c.ipynb'], ['b.ipynb', 'd.ipynb']];
  for (const [from] of moves) {
    commitFile(dir, from, text[from.split('.')[1]](`from = "${from}"`));
  }
  git(dir, 'config', 'diff.renameLimit', '1');
  git(dir, 'checkout', '-q', '-b', 'feature');
  for (const [from, to] of moves) {
    git(dir, 'mv', from, to);
    writeFileSync(join(dir, to), text[to.split('.')[1]](`from = "${from}"`, 'last = 1'));
  }
  git(dir, 'commit', '-q', '-a', '-m', 'refactor: move');
  const result = runCheck({ cwd: dir, mode: 'branch', ref: 'main', notebooks: true });
  assert.deepEqual([result.findings, result.addedLines], [[], 4]);
});

test('branch mode explains when the branch and base have no common history', (t) => {
  const dir = makeRepo(t);
  git(dir, 'switch', '--orphan', 'fresh-start');
  commitFile(dir, 'independent.js', 'const b = 2;\n');

  assert.throws(
    () => runCheck({ cwd: dir, mode: 'branch', ref: 'main' }),
    (error) => error instanceof SlopCheckError &&
      error.message === 'HEAD and "main" share no history. Choose another base or use --all.',
  );
});

test('a git command that produces no stderr has no empty or raw error suffix', (t) => {
  const dir = makeRepo(t);
  assert.throws(
    () => runGit(['show-ref', '--verify', '--quiet', 'refs/heads/missing'], dir),
    { name: 'Error', message: 'git show-ref failed' },
  );
});

test('a missing git command is named in the error', (t) => {
  const dir = makeRepo(t);
  const { PATH } = process.env;
  t.after(() => {
    process.env.PATH = PATH;
  });
  process.env.PATH = makeTempDir(t, 'slop-check-no-git-');
  assert.throws(() => runGit(['status'], dir), { message: 'git status failed: spawnSync git ENOENT' });
});

test('a shallow clone gets a hint about fetching full history', (t) => {
  const origin = makeRepo(t);
  commitFile(origin, 'b.js', 'const b = 2;\n');
  git(origin, 'checkout', '-q', '-b', 'feature');
  commitFile(origin, 'c.js', 'const c = 3;\n');
  commitFile(origin, 'd.js', 'const d = 4;\n');
  git(origin, 'checkout', '-q', 'main');
  commitFile(origin, 'e.js', 'const e = 5;\n');
  const clone = makeTempDir(t, 'slop-check-shallow-');
  git(clone, 'clone', '-q', '--depth', '1', '--no-single-branch', `file://${origin}`, 'repo');
  const repo = join(clone, 'repo');
  git(repo, 'checkout', '-q', 'feature');
  assert.throws(
    () => runCheck({ cwd: repo, mode: 'branch' }),
    (error) => error instanceof SlopCheckError && /shallow/.test(error.message) && /fetch-depth: 0/.test(error.message),
  );
});

test('staged mode works in a repo with no commits yet', (t) => {
  const dir = makeTempDir(t, 'slop-check-first-');
  initRepo(dir);
  writeFileSync(join(dir, 'a.js'), 'debugger;\n');
  git(dir, 'add', 'a.js');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), ['debug-leftover']);
});

test('branch mode flags empty Go if err != nil block and ignores handled errors', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(
    dir,
    'main.go',
    'package main\n\nfunc run() error {\n\tif err != nil {\n\t}\n\tif err != nil {\n\t\treturn err\n\t}\n\treturn nil\n}\n',
  );
  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings.map((f) => [f.rule, f.file, f.line]), [['empty-catch', 'main.go', 4]]);
});

test('a Go file with the generated-code header is skipped', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'real.js', 'try {\n  run();\n} catch (e) {}\n');
  commitFile(dir, 'mock_store.go', '// Code generated by MockGen. DO NOT EDIT.\n\npackage store\n\nconst apiKey = "YOUR_API_KEY"\n');

  const branch = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(branch.findings.map((f) => [f.rule, f.file]), [['empty-catch', 'real.js']]);
  assert.equal(branch.files, 1);
  assert.equal(branch.score, 25);

  const all = runCheck({ cwd: dir, mode: 'all' });
  assert.deepEqual(all.findings.map((f) => [f.rule, f.file]), [['empty-catch', 'real.js']]);
  assert.equal(all.files, 2);
});

test('a modified Go file is skipped even when its header is not in the diff', (t) => {
  const dir = makeRepo(t);
  const header = '// Code generated by "stringer -type=Pill"; DO NOT EDIT.\n\npackage main\n';
  commitFile(dir, 'pill_string.go', header);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'pill_string.go', `${header}\nconst apiKey = "YOUR_API_KEY"\n`);

  const branch = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(branch.findings, []);
  assert.equal(branch.files, 0);
});

test('all and branch modes skip tracked symlinks to source files', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'real.js'), 'const a = 1;\ndebugger;\n');
  symlinkSync('real.js', join(dir, 'link.js'));
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'feat: add file and symlink');

  const all = runCheck({ cwd: dir, mode: 'all' });
  assert.deepEqual(all.findings.map((f) => [f.rule, f.file, f.line]), [['debug-leftover', 'real.js', 2]]);
  assert.equal(all.files, 2);
  assert.equal(all.addedLines, 3);

  const branch = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(branch.findings.map((f) => [f.rule, f.file, f.line]), [['debug-leftover', 'real.js', 2]]);
  assert.equal(branch.files, 1);
  assert.equal(branch.addedLines, 2);
});

test('slop-check-ignore skips only named rules when followed by known rule ids', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(
    dir,
    'ignore.js',
    [
      'try { load(); } catch (err) {} // slop-check-ignore restating-comment',
      'try { save(); } catch (err) {} // slop-check-ignore empty-catch',
      'debugger; // slop-check-ignore',
      'debugger; // slop-check-ignore: test fixture',
      'try { run(); } catch (err) { debugger; } // slop-check-ignore empty-catch, debug-leftover',
    ].join('\n') + '\n',
  );

  const branch = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(
    branch.findings.map((f) => [f.rule, f.file, f.line]),
    [['empty-catch', 'ignore.js', 1]],
  );
});

test('slop-check-ignore-next-line skips exactly the next line, or only named rules (#278)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(
    dir,
    'ignore.js',
    [
      '// slop-check-ignore-next-line',
      'try { b(); } catch (e) {}',
      '// slop-check-ignore-next-line empty-catch',
      'try { c(); } catch (e) {} // TODO: implement',
      'debugger;',
      '// slop-check-ignore-next-line',
      'const x = 1;',
      'debugger;',
    ].join('\n') + '\n',
  );

  const branch = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(
    branch.findings.map((f) => [f.rule, f.file, f.line]),
    [
      ['placeholder-code', 'ignore.js', 4],
      ['debug-leftover', 'ignore.js', 5],
      ['debug-leftover', 'ignore.js', 8],
    ],
  );
});

test('slop-check-ignore-next-line on an unchanged line covers an added line below it (#278)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'app.js', '// slop-check-ignore-next-line\nconst a = 1;\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'app.js'), '// slop-check-ignore-next-line\ndebugger;\n');
  git(dir, 'add', 'app.js');

  assert.deepEqual(runCheck({ cwd: dir, mode: 'branch' }).findings, []);
});

const EM_DASH = String.fromCharCode(0x2014);

test('slop-check-ignore supports comma- and space-separated rule ids in commit messages', (t) => {
  const dir = makeRepo(t);
  const config = { rules: { 'em-dash': 'on' }, ignore: [], maxScore: null, warnings: [] };
  git(dir, 'checkout', '-q', '-b', 'feature');

  commitFile(dir, 'a.js', 'const a = 1;\n', `feat: supercharge ${EM_DASH} cache <!-- slop-check-ignore buzzword, em-dash -->`);
  assert.deepEqual(runCheck({ cwd: dir, mode: 'branch', config }).findings, []);

  commitFile(dir, 'b.js', 'const b = 2;\n', `feat: supercharge ${EM_DASH} cache <!-- slop-check-ignore buzzword em-dash -->`);
  assert.deepEqual(runCheck({ cwd: dir, mode: 'branch', config }).findings, []);

  commitFile(dir, 'c.js', 'const c = 3;\n', `feat: supercharge ${EM_DASH} cache <!-- slop-check-ignore em-dash -->`);
  assert.deepEqual(
    runCheck({ cwd: dir, mode: 'branch', config }).findings.map((f) => f.rule),
    ['buzzword'],
  );
});

test('overrides turn rules off only for matching paths in branch, staged and all modes', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    rules: { 'em-dash': 'on' },
    overrides: [
      { files: ['docs/**'], rules: { 'em-dash': 'off' } },
      { files: ['tools/dev-server/**'], rules: { 'debug-leftover': 'off' } },
    ],
  }));
  git(dir, 'add', '.slopcheckrc.json');
  git(dir, 'commit', '-q', '-m', 'chore: add config');

  git(dir, 'checkout', '-q', '-b', 'feature');
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });
  mkdirSync(join(dir, 'tools', 'dev-server'), { recursive: true });

  writeFileSync(join(dir, 'src', 'app.js'), `// hello \u2014 world\ndebugger;\n`);
  writeFileSync(join(dir, 'docs', 'guide.md'), `Supercharge your workflow \u2014 read on.\n`);
  writeFileSync(join(dir, 'tools', 'dev-server', 'index.js'), `// dev \u2014 server\ndebugger;\n`);
  git(dir, 'add', '.');

  const expected = [
    ['buzzword', 'docs/guide.md'],
    ['em-dash', 'src/app.js'],
    ['debug-leftover', 'src/app.js'],
    ['em-dash', 'tools/dev-server/index.js'],
  ];

  const staged = runCheck({ cwd: dir, mode: 'staged' });
  assert.deepEqual(staged.findings.map((f) => [f.rule, f.file]), expected);

  git(dir, 'commit', '-q', '-m', 'feat: add files');
  const branch = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(branch.findings.map((f) => [f.rule, f.file]), expected);

  const all = runCheck({ cwd: dir, mode: 'all' });
  assert.deepEqual(all.findings.map((f) => [f.rule, f.file]), expected);
});

test('later overrides win over earlier ones during runCheck', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    rules: { 'em-dash': 'on' },
    overrides: [
      { files: ['docs/**'], rules: { 'em-dash': 'off' } },
      { files: ['docs/strict/**'], rules: { 'em-dash': 'on' } },
    ],
  }));
  git(dir, 'add', '.slopcheckrc.json');
  git(dir, 'commit', '-q', '-m', 'chore: add config');

  git(dir, 'checkout', '-q', '-b', 'feature');
  mkdirSync(join(dir, 'docs', 'strict'), { recursive: true });
  commitFile(dir, 'docs/casual.md', `Plain note \u2014 fine here.\n`);
  commitFile(dir, 'docs/strict/policy.md', `Strict note \u2014 flagged here.\n`);

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings.map((f) => [f.rule, f.file]), [['em-dash', 'docs/strict/policy.md']]);
});

test('overrides never apply to commit messages', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    rules: { 'em-dash': 'on', buzzword: 'on' },
    overrides: [
      { files: ['**'], rules: { 'em-dash': 'off', buzzword: 'off', 'ai-attribution': 'on' } },
    ],
  }));
  git(dir, 'add', '.slopcheckrc.json');
  git(dir, 'commit', '-q', '-m', 'chore: add config');

  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(
    dir,
    'note.md',
    `Supercharge this note \u2014 quiet in files.\n`,
    `feat: supercharge note \u2014 fast\n\nCo-Authored-By: Claude <noreply@anthropic.com>`,
  );

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(
    result.findings.map((f) => [f.rule, Boolean(f.commit), f.file || null]),
    [
      ['em-dash', true, null],
      ['buzzword', true, null],
    ],
  );
});

test('stdin mode checks a diff without a git repo and does not read files from disk (#193)', (t) => {
  const dir = makeTempDir(t, 'slop-check-stdin-run-');
  // A different version on disk with a generated header must not affect the piped diff.
  writeFileSync(join(dir, 'app.go'), '// Code generated by tool. DO NOT EDIT.\npackage main\n');
  const diffText = [
    'diff --git a/app.go b/app.go',
    '--- a/app.go',
    '+++ b/app.go',
    '@@ -1,2 +1,3 @@',
    ' package main',
    '+if err != nil {}',
    '',
  ].join('\n');

  const result = runCheck({ cwd: dir, mode: 'stdin', diffText });
  assert.equal(result.mode, 'stdin');
  assert.equal(result.base, null);
  assert.equal(result.files, 1);
  assert.equal(result.addedLines, 1);
  assert.deepEqual(result.findings.map((f) => [f.rule, f.file, f.line]), [['empty-catch', 'app.go', 2]]);
});

test('stdin --path resolves against the repository root from a subfolder', (t) => {
  const repo = makeRepo(t);
  mkdirSync(join(repo, 'packages/api/src'), { recursive: true });
  const diffText = [
    'diff --git a/packages/api/src/a.js b/packages/api/src/a.js',
    '--- a/packages/api/src/a.js',
    '+++ b/packages/api/src/a.js',
    '@@ -0,0 +1 @@',
    '+debugger;',
    '',
  ].join('\n');

  const result = runCheck({ cwd: join(repo, 'packages/api'), mode: 'stdin', diffText, paths: ['src/a.js'] });
  assert.equal(result.files, 1);
  assert.deepEqual(result.findings.map((f) => [f.rule, f.file, f.line]), [['debug-leftover', 'packages/api/src/a.js', 1]]);
});

test('--path works from a folder written in another letter case', (t) => {
  const dir = makeRepo(t);
  mkdirSync(join(dir, 'src'));
  commitFile(dir, 'src/a.js', 'debugger;\n');
  const cwd = join(dir, 'SRC');
  if (!existsSync(cwd)) {
    t.skip('this disk tells letter case apart');
    return;
  }
  assert.equal(runCheck({ cwd, mode: 'all', paths: ['a.js'] }).files, 1);
});

test('stdin --path matches an absolute diff filename', (t) => {
  const dir = makeTempDir(t, 'slop-check-stdin-abs-');
  const file = join(dir, 'src/a.js');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(file, 'debugger;\n');
  const diffText = [
    '--- /dev/null',
    `+++ ${file}`,
    '@@ -0,0 +1 @@',
    '+debugger;',
    '',
  ].join('\n');

  const result = runCheck({ cwd: dir, mode: 'stdin', diffText, paths: [file] });
  assert.equal(result.files, 1);
  assert.deepEqual(result.findings.map((f) => [f.rule, f.file, f.line]), [['debug-leftover', file, 1]]);
});

test('stdin mode ignores the file on disk when it decides what a comment line sits in (#193)', (t) => {
  const dir = makeTempDir(t, 'slop-check-stdin-source-');
  // On disk, line 2 is inside a template literal, so branch mode would not call it a comment.
  // The piped diff is the only truth in stdin mode: sourceLines stays null and the line is checked.
  writeFileSync(join(dir, 'app.js'), "const text = `\n// I've added a guard so this doesn't crash\n`;\n");
  const diffText = [
    'diff --git a/app.js b/app.js',
    '--- a/app.js',
    '+++ b/app.js',
    '@@ -1,2 +1,3 @@',
    ' const text = `',
    "+// I've added a guard so this doesn't crash",
    ' `;',
    '',
  ].join('\n');

  const result = runCheck({ cwd: dir, mode: 'stdin', diffText });
  assert.deepEqual(result.findings.map((f) => [f.rule, f.file, f.line]), [['narration-comment', 'app.js', 2]]);
});

test('commit-msg mode checks a commit message file and skips # lines and scissors diff', (t) => {
  const dir = makeRepo(t);
  const msgPath = join(dir, '.git', 'COMMIT_EDITMSG');
  writeFileSync(
    msgPath,
    [
      'fix: keep #123 references and skip comment lines',
      '  # indented supercharge is kept by git',
      '# top-level cutting-edge comment is ignored',
      'feat: delve into details slop-check-ignore',
      '# ------------------------ >8 ------------------------',
      '+// unleash the beast',
    ].join('\n'),
  );

  const result = runCheck({ cwd: dir, mode: 'commit-msg', commitMsg: msgPath });
  assert.equal(result.mode, 'commit-msg');
  assert.equal(result.base, null);
  assert.equal(result.files, 0);
  assert.equal(result.addedLines, 3);
  assert.deepEqual(result.findings.map((f) => [f.rule, f.commit]), [['buzzword', 'message']]);
});

test('commit-msg mode respects core.commentChar for comments and scissors', (t) => {
  const dir = makeRepo(t);
  git(dir, 'config', 'core.commentChar', ';');
  const msgPath = join(dir, '.git', 'COMMIT_EDITMSG');
  writeFileSync(
    msgPath,
    [
      'feat: clean title',
      '# keep markdown heading with supercharge',
      '; skip semicolon comment with cutting-edge',
      '; ------------------------ >8 ------------------------',
      '+// unleash the beast',
    ].join('\n'),
  );

  const result = runCheck({ cwd: dir, mode: 'commit-msg', commitMsg: msgPath });
  assert.equal(result.addedLines, 2);
  assert.deepEqual(result.findings.map((f) => [f.rule, f.commit]), [['buzzword', 'message']]);
});

test('commit-msg mode resolves precedence between core.commentChar and core.commentString', (t) => {
  const dir = makeRepo(t);
  const msgPath = join(dir, '.git', 'COMMIT_EDITMSG');

  git(dir, 'config', 'core.commentChar', '#');
  git(dir, 'config', 'core.commentString', '//');
  writeFileSync(
    msgPath,
    [
      'feat: clean title',
      '// supercharge comment',
      '// ------------------------ >8 ------------------------',
      '+// cutting-edge',
    ].join('\n'),
  );
  const afterCommentString = runCheck({ cwd: dir, mode: 'commit-msg', commitMsg: msgPath });
  assert.equal(afterCommentString.addedLines, 1);
  assert.deepEqual(afterCommentString.findings, []);

  // Re-setting core.commentChar after core.commentString makes core.commentChar win.
  git(dir, 'config', '--unset', 'core.commentChar');
  git(dir, 'config', 'core.commentChar', ';');
  writeFileSync(msgPath, 'feat: clean title\n// supercharge kept\n; cutting-edge skipped\n');
  const afterCommentChar = runCheck({ cwd: dir, mode: 'commit-msg', commitMsg: msgPath });
  assert.equal(afterCommentChar.addedLines, 2);
  assert.deepEqual(afterCommentChar.findings.map((f) => f.rule), ['buzzword']);
});

test('commit-msg mode detects non-# auto comment prefix without scissors', (t) => {
  const dir = makeRepo(t);
  git(dir, 'config', 'core.commentChar', 'auto');
  const msgPath = join(dir, '.git', 'COMMIT_EDITMSG');
  writeFileSync(
    msgPath,
    [
      'feat: clean title',
      '',
      '# keep heading with supercharge',
      '',
      '; Please enter the commit message for your changes.',
      '; On branch main',
      '; cutting-edge comment',
    ].join('\n'),
  );

  const result = runCheck({ cwd: dir, mode: 'commit-msg', commitMsg: msgPath });
  assert.equal(result.addedLines, 2);
  assert.deepEqual(result.findings.map((f) => f.rule), ['buzzword']);
});

// An AI assistant writes a file and runs the check before `git add`, so branch mode has to
// see it. A file git ignores stays out, and --staged stays staged-only (#11).
function makeUntrackedRepo(t, ignoreLine) {
  const dir = makeTempDir(t, 'slop-check-untracked-');
  initRepo(dir);
  writeFileSync(join(dir, 'clean.js'), 'const a = 1;\n');
  if (ignoreLine) {
    writeFileSync(join(dir, '.gitignore'), `${ignoreLine}\n`);
  }
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'chore: start');
  writeFileSync(join(dir, 'untracked.js'), 'function f() {\n  debugger;\n}\n');
  return dir;
}

test('branch mode checks untracked files', (t) => {
  const dir = makeUntrackedRepo(t);
  const result = runCheck({ cwd: dir, mode: 'branch', untracked: true });
  assert.deepEqual([...new Set(result.findings.map((finding) => finding.file))], ['untracked.js']);
  assert.deepEqual(ruleIds(result), ['debug-leftover']);
});

test('the Action does not check untracked files a workflow step made', (t) => {
  const dir = makeUntrackedRepo(t);
  const head = git(dir, 'rev-parse', 'HEAD').trim();
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch', baseSha: head })), []);
});

test('branch mode skips untracked files that git ignores', (t) => {
  const dir = makeUntrackedRepo(t, 'untracked.js');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch', untracked: true })), []);
});

test('staged mode still checks staged changes only', (t) => {
  const dir = makeUntrackedRepo(t);
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged', untracked: true })), []);
});

test('--path from a working folder reached through a symlink still selects its files', { skip: process.platform === 'win32' }, (t) => {
  const repo = makeRepo(t);
  mkdirSync(join(repo, 'packages/api'), { recursive: true });
  mkdirSync(join(repo, 'packages/web'), { recursive: true });
  writeFileSync(join(repo, 'packages/api/a.js'), 'debugger;\n');
  writeFileSync(join(repo, 'packages/web/b.js'), 'debugger;\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'chore: two packages');
  const link = join(makeTempDir(t, 'slop-check-link-'), 'checkout');
  symlinkSync(repo, link);

  const result = runCheck({ cwd: join(link, 'packages/api'), mode: 'all', paths: ['.'] });
  assert.deepEqual([...new Set(result.findings.map((f) => f.file))], ['packages/api/a.js']);
});

test('slop-check-ignore-file skips a whole file in branch, staged and all modes (#49)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'fixture.js', '// slop-check-ignore-file\nconst a = 1;\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'fixture.js'), '// slop-check-ignore-file\nconst a = 1;\ndebugger;\n');
  writeFileSync(join(dir, 'real.js'), 'debugger;\n');
  git(dir, 'add', 'fixture.js', 'real.js');

  for (const mode of ['branch', 'staged', 'all']) {
    const result = runCheck({ cwd: dir, mode });
    assert.deepEqual(result.findings.map((f) => [f.rule, f.file]), [['debug-leftover', 'real.js']]);
  }
  assert.equal(runCheck({ cwd: dir, mode: 'branch' }).files, 1);
  assert.equal(runCheck({ cwd: dir, mode: 'staged' }).files, 1);
  assert.equal(runCheck({ cwd: dir, mode: 'all' }).files, 2);
});

test('slop-check-ignore-file works anywhere in a file and respects staged content (#49)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'doc.md', 'Intro\n\n<!-- slop-check-ignore-file -->\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'doc.md'), 'Intro\nIt is a game-changer.\n\n<!-- slop-check-ignore-file -->\n');
  git(dir, 'add', 'doc.md');
  // Remove the marker in the working tree without staging it.
  writeFileSync(join(dir, 'doc.md'), 'Intro\nIt is a game-changer.\n');

  assert.deepEqual(runCheck({ cwd: dir, mode: 'staged' }).findings, []);
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch' })), ['buzzword']);
});

test('slop-check-ignore-start and slop-check-ignore-end skip a block in branch, staged and all modes (#49)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'app.js', 'const a = 1;\n// slop-check-ignore-start\nconst b = 2;\n// slop-check-ignore-end\nconst c = 3;\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(
    join(dir, 'app.js'),
    'const a = 1;\n// slop-check-ignore-start\ndebugger;\nconst b = 2;\n// slop-check-ignore-end\nconst k = "YOUR_API_KEY";\nconst c = 3;\n',
  );
  git(dir, 'add', 'app.js');

  for (const mode of ['branch', 'staged', 'all']) {
    const result = runCheck({ cwd: dir, mode });
    assert.deepEqual(result.findings.map((f) => [f.rule, f.file, f.line]), [['placeholder-value', 'app.js', 6]]);
  }
});

test('slop-check-ignore-start and end respect staged content when working tree differs (#49)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'app.js', '// slop-check-ignore-start\nconst a = 1;\n// slop-check-ignore-end\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'app.js'), '// slop-check-ignore-start\ndebugger;\n// slop-check-ignore-end\n');
  git(dir, 'add', 'app.js');
  // Remove the ignore markers in the working tree without staging.
  writeFileSync(join(dir, 'app.js'), 'debugger;\n');

  assert.deepEqual(runCheck({ cwd: dir, mode: 'staged' }).findings, []);
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch' })), ['debug-leftover']);
});

test('a block marker on an unchanged line skips an added line in a language without string tracking (#49)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'doc.md', '<!-- slop-check-ignore-start -->\nIntro\n<!-- slop-check-ignore-end -->\nEnd\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'doc.md'), '<!-- slop-check-ignore-start -->\nIntro\nIt is a game-changer.\n<!-- slop-check-ignore-end -->\nIt is cutting-edge.\n');
  git(dir, 'add', 'doc.md');

  for (const mode of ['branch', 'staged', 'all']) {
    const result = runCheck({ cwd: dir, mode });
    assert.deepEqual(result.findings.map((f) => [f.rule, f.line]), [['buzzword', 5]]);
  }
});

test('a marker does not change how other rules read comments in a language without string tracking (#49)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a.c', '/*\nnotes\n*/\nint a;\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'a.c'), '/*\nnotes\ndebugger;\n*/\nint a;\n');
  git(dir, 'add', 'a.c');

  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch' })), ['debug-leftover']);
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), ['debug-leftover']);
});

test('slop-check-ignore-file with rule ids skips only those rules and still counts the file (#49)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'fixture.js', '// slop-check-ignore-file empty-catch, typo-rule, debug-leftover\nconst a = 1;\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(
    join(dir, 'fixture.js'),
    '// slop-check-ignore-file empty-catch, typo-rule, debug-leftover\nconst a = 1;\ndebugger;\nconst k = "YOUR_API_KEY";\n',
  );
  git(dir, 'add', 'fixture.js');

  for (const mode of ['branch', 'staged', 'all']) {
    const result = runCheck({ cwd: dir, mode });
    assert.deepEqual(result.findings.map((f) => [f.rule, f.line]), [['placeholder-value', 4]]);
    assert.equal(result.ignoredFiles, 0);
  }
});

test('a file skipped by slop-check-ignore-file is counted as skipped, not as checked (#49)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'fixture.js', '// slop-check-ignore-file\nconst a = 1;\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'fixture.js'), '// slop-check-ignore-file\nconst a = 1;\ndebugger;\n');
  git(dir, 'add', 'fixture.js');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.equal(result.files, 0);
  assert.equal(result.ignoredFiles, 1);
  assert.equal(result.addedLines, 0);
});

test('the report counts findings hidden by line, next-line and block markers (#476)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(
    dir,
    'app.js',
    [
      'debugger; // slop-check-ignore',
      '// slop-check-ignore-next-line',
      'try { save(); } catch (e) {}',
      '// slop-check-ignore-start',
      'const key = "YOUR_API_KEY";',
      '// slop-check-ignore-end',
      'save();',
    ].join('\n') + '\n',
  );

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings, []);
  assert.equal(result.suppressed, 3);
  assert.equal(result.suppressedFiles, 0);
  assert.equal(result.score, 0);
  assert.equal(result.label, 'Hand-written');
});

test('staged changes report the findings two markers hid (#476)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'app.js'), 'debugger; // slop-check-ignore\ndebugger; // slop-check-ignore\n');
  git(dir, 'add', 'app.js');

  const result = runCheck({ cwd: dir, mode: 'staged' });
  assert.deepEqual(result.findings, []);
  assert.equal(result.files, 1);
  assert.equal(result.addedLines, 2);
  assert.equal(result.suppressed, 2);
  assert.equal(result.suppressedFiles, 0);
  assert.equal(result.score, 0);
});

test('a marker in a stdin diff counts the finding it hid (#476)', (t) => {
  const dir = makeTempDir(t, 'slop-check-stdin-');
  const diffText = '--- a/app.js\n+++ b/app.js\n@@ -0,0 +1,2 @@\n+debugger; // slop-check-ignore\n+debugger; // slop-check-ignore\n';
  const result = runCheck({ cwd: dir, mode: 'stdin', diffText });
  assert.deepEqual(result.findings, []);
  assert.equal(result.suppressed, 2);
  assert.equal(result.suppressedFiles, 0);

  const skipped = '--- a/skipped.js\n+++ b/skipped.js\n@@ -0,0 +1,2 @@\n+// slop-check-ignore-file\n+debugger;\n';
  const skippedResult = runCheck({ cwd: dir, mode: 'stdin', diffText: skipped });
  assert.equal(skippedResult.suppressedFiles, 1);
  assert.equal(skippedResult.suppressed, 0);
});

test('a file marker with rule ids counts the findings it hides (#476)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(
    dir,
    'app.js',
    [
      '// slop-check-ignore-file empty-catch',
      'try { save(); } catch (e) {}',
      'debugger;',
    ].join('\n') + '\n',
  );

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings.map((f) => [f.rule, f.line]), [['debug-leftover', 3]]);
  assert.equal(result.suppressed, 1);
  assert.equal(result.suppressedFiles, 0);
});

test('a file marker with rule ids on an unchanged line counts the findings it hid (#476)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'fixture.js', '// slop-check-ignore-file empty-catch, debug-leftover\nconst a = 1;\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(
    join(dir, 'fixture.js'),
    '// slop-check-ignore-file empty-catch, debug-leftover\nconst a = 1;\ndebugger;\nconst k = "YOUR_API_KEY";\n',
  );
  git(dir, 'add', 'fixture.js');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings.map((f) => [f.rule, f.line]), [['placeholder-value', 4]]);
  assert.equal(result.suppressed, 1);
});

test('a whole-file marker counts the file it skipped, and a marker that hides nothing adds 0 (#476)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'skipped.js', '// slop-check-ignore-file\ndebugger;\n');
  commitFile(dir, 'real.js', 'debugger;\n');
  commitFile(dir, 'quiet.js', 'save(); // slop-check-ignore\n');
  commitFile(dir, 'quiet-rule.js', 'save(); // slop-check-ignore empty-catch\n');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings.map((f) => [f.rule, f.file]), [['debug-leftover', 'real.js']]);
  assert.equal(result.suppressed, 0);
  assert.equal(result.suppressedFiles, 1);
  assert.equal(result.ignoredFiles, 1);
});

test('a marker on an unchanged line counts the finding it hid on an added line (#476)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'app.js', '// slop-check-ignore-next-line\nconst a = 1;\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'app.js'), '// slop-check-ignore-next-line\ndebugger;\n');
  git(dir, 'add', 'app.js');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings, []);
  assert.equal(result.suppressed, 1);
});

test('a block marker on unchanged lines counts the finding it hid on an added line (#476)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'app.js', '// slop-check-ignore-start\nconst a = 1;\n// slop-check-ignore-end\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'app.js'), '// slop-check-ignore-start\ndebugger;\n// slop-check-ignore-end\n');
  git(dir, 'add', 'app.js');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings, []);
  assert.equal(result.suppressed, 1);
});

test('a rule-id marker counts a finding that only appears without the comment (#476)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'app.js', 'debugger; // slop-check-ignore debug-leftover\n');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings, []);
  assert.equal(result.suppressed, 1);
});

test('a marker that names another rule hides nothing (#476)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'app.js', 'try { save(); } catch (e) {} // slop-check-ignore debug-leftover\n');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings.map((f) => f.rule), ['empty-catch']);
  assert.equal(result.suppressed, 0);
});

test('a marker in a commit message counts the finding it hid (#476)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'a.js', 'const a = 1;\n', 'feat: delve into details slop-check-ignore');

  const result = runCheck({ cwd: dir, mode: 'branch' });
  assert.deepEqual(result.findings, []);
  assert.equal(result.suppressed, 1);
});

test('notebook markers count hidden findings and skipped files (#476)', (t) => {
  const dir = makeRepo(t);
  const code = 'try:\n    load()\nexcept:\n    pass\nprint("here")';
  const notebook = (marker) => JSON.stringify({
    cells: [{ cell_type: 'code', source: code }, { cell_type: 'code', source: marker }],
  });
  commitFile(dir, 'a.ipynb', notebook('# slop-check-ignore-file empty-catch'));
  const partial = runCheck({ cwd: dir, mode: 'all', paths: ['a.ipynb'], notebooks: true });
  assert.deepEqual(partial.findings.map((f) => f.rule), ['debug-leftover']);
  assert.equal(partial.suppressed, 1);
  assert.equal(partial.suppressedFiles, 0);

  commitFile(dir, 'a.ipynb', notebook('# slop-check-ignore-file'));
  const skipped = runCheck({ cwd: dir, mode: 'all', paths: ['a.ipynb'], notebooks: true });
  assert.equal(skipped.suppressedFiles, 1);
  assert.equal(skipped.suppressed, 0);
});


// A `git` that notes each call and then runs the real one.
function countGitCalls(t, run) {
  const folder = makeTempDir(t, 'slop-check-git-');
  const log = join(folder, 'calls.txt');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  writeFileSync(join(folder, 'git'), `#!/bin/sh\necho call >> "${log}"\nexec "${real}" "$@"\n`);
  chmodSync(join(folder, 'git'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${folder}:${path}`;
  try {
    run();
  } finally {
    process.env.PATH = path;
  }
  return readFileSync(log, 'utf8').trim().split('\n').length;
}

test('the number of git calls does not grow with the number of files (#465)', { skip: process.platform === 'win32' }, (t) => {
  const callsFor = (count) => {
    const dir = makeRepo(t);
    git(dir, 'checkout', '-q', '-b', 'feature');
    for (let i = 0; i < count; i += 1) {
      writeFileSync(join(dir, `f${i}.js`), 'try {\n  run();\n} catch (e) {}\n');
      writeFileSync(join(dir, `n${i}.ipynb`), JSON.stringify({ cells: [{ cell_type: 'code', source: 'x = 1' }] }));
    }
    git(dir, 'add', '.');
    const staged = countGitCalls(t, () => {
      assert.equal(runCheck({ cwd: dir, mode: 'staged', notebooks: true }).findings.length, count);
    });
    git(dir, 'commit', '-q', '-m', 'feat: add files');
    const range = countGitCalls(t, () => {
      assert.equal(runCheck({ cwd: dir, mode: 'branch', ref: 'main..feature', notebooks: true }).findings.length, count);
    });
    return { staged, range };
  };
  assert.deepEqual(callsFor(12), callsFor(2));
});

test('staged copies are read right for odd names, deleted, binary, large and empty files (#465)', (t) => {
  const dir = makeRepo(t);
  const slop = 'const s = `\n// your code here\n`;\n// your code here\n';
  const names = ['a b.js', 'caf\u00e9.js', 'blob 12.js', 'empty.js', 'last.js'];
  if (process.platform !== 'win32') names.push('line\nbreak.js');
  for (const name of names) writeFileSync(join(dir, name), 'const a = 1;\n');
  writeFileSync(join(dir, 'gone.js'), 'const a = 1;\n');
  writeFileSync(join(dir, 'large.js'), 'const a = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'feat: base');
  for (const name of names) writeFileSync(join(dir, name), name === 'empty.js' ? '' : slop);
  writeFileSync(join(dir, 'binary.js'), 'a\0b\n');
  writeFileSync(join(dir, 'large.js'), `${slop}${'// text\n'.repeat(140000)}`);
  git(dir, 'rm', '-q', '--cached', 'gone.js');
  git(dir, 'add', ...names, 'binary.js', 'large.js');
  const files = readFilesAtRevision(dir, ':0', [...names, 'gone.js', 'binary.js', 'large.js']);
  assert.deepEqual([...files.keys()], names);
  for (const name of names) {
    assert.equal(files.get(name).map((line) => line.text).join('\n'), readFileSync(join(dir, name), 'utf8'), name);
  }
  const found = runCheck({ cwd: dir, mode: 'staged' }).findings.filter((finding) => finding.file === 'a b.js');
  assert.deepEqual(found.map((finding) => finding.line), [4]);
});

test('only what the caller reads from each file is kept (#465)', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, 'a.js'), 'one\ntwo\n');
  writeFileSync(join(dir, 'b.js'), 'three\n');
  git(dir, 'add', '.');
  const files = readFilesAtRevision(dir, ':0', ['a.js', 'b.js'], { read: (path, lines) => `${path} ${lines[0].text}` });
  assert.deepEqual([...files], [['a.js', 'a.js one'], ['b.js', 'b.js three']]);
});

test('files of a revision are read in several calls when they are large (#465)', (t) => {
  const dir = makeRepo(t);
  const names = Array.from({ length: 70 }, (_, index) => `big${index}.js`);
  for (const [index, name] of names.entries()) writeFileSync(join(dir, name), `// ${index}\n${'x'.repeat(1000000)}\n`);
  git(dir, 'add', '.');
  const files = readFilesAtRevision(dir, ':0', names);
  assert.deepEqual(names.map((name) => files.get(name)[0].text), names.map((name, index) => `// ${index}`));
});

test('over-size files are counted when skipped in --all and untracked scans', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'big.js', `${'x'.repeat(1024 * 1024 + 1)}\n`);
  const all = runCheck({ cwd: dir, mode: 'all' });
  assert.equal(all.skippedLarge, 1);
  assert.equal(all.files, 1);

  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'small.js', 'debugger;\n');
  writeFileSync(join(dir, 'big-untracked.js'), `${'x'.repeat(1024 * 1024 + 1)}\n`);
  const untracked = runCheck({ cwd: dir, mode: 'branch', untracked: true });
  assert.equal(untracked.skippedLarge, 1);
});

test('staged Scala edits read an unchanged triple-quoted opener', (t) => {
  const dir = makeRepo(t);
  const header = 'object Example {\n  val sample = """first line\n';
  const trailer = '  """\n}\n';
  commitFile(dir, 'Example.scala', `${header}  sample text\n${trailer}`);
  writeFileSync(join(dir, 'Example.scala'), `${header}  // your code here\n  """\n  // your code here\n}\n`);
  git(dir, 'add', 'Example.scala');
  const result = runCheck({ cwd: dir, mode: 'staged' });
  assert.deepEqual(result.findings.map(({ rule, file, line }) => [rule, file, line]), [
    ['placeholder-code', 'Example.scala', 5],
  ]);
});

test('staged Rust changes read an unchanged raw-string opener', (t) => {
  const dir = makeRepo(t);
  const header = 'fn main() {\n    let sample = r##"first line\n';
  const trailer = '    "##;\n}\n';
  commitFile(dir, 'main.rs', `${header}    sample text\n${trailer}`);
  writeFileSync(join(dir, 'main.rs'), `${header}    // your code here\n    "##;\n    // your code here\n}\n`);
  git(dir, 'add', 'main.rs');
  const result = runCheck({ cwd: dir, mode: 'staged' });
  assert.deepEqual(result.findings.map(({ rule, file, line }) => [rule, file, line]), [
    ['placeholder-code', 'main.rs', 5],
  ]);
});

test('a generated TypeScript file is skipped, and a Markdown heading is not a marker (#262)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'schema.ts', '// Code generated by protoc-gen-ts_proto. DO NOT EDIT.\nexport interface Pet { meta: any }\n');
  commitFile(dir, 'mine.ts', '// generated at build time, tweak by hand\nexport interface Pet { meta: any }\n');
  commitFile(dir, 'notes.md', '# Code generated by hand. DO NOT EDIT.\n\n[Your Name]\n');
  const result = runCheck({ cwd: dir, mode: 'all' });
  assert.deepEqual(result.findings.map((f) => `${f.file}:${f.rule}`).sort(), ['mine.ts:type-escape', 'notes.md:placeholder-value']);
});

test('a marker in a hunk further down does not skip the file with --stdin (#262)', (t) => {
  const hunk = (start) => `diff --git a/ids.ts b/ids.ts\n--- a/ids.ts\n+++ b/ids.ts\n@@ -${start - 1},0 +${start},2 @@\n+// @generated by the id factory\n+const a = x as any;\n`;
  const dir = makeRepo(t);
  const count = (start) => runCheck({ cwd: dir, mode: 'stdin', diffText: hunk(start) }).findings.length;
  assert.equal(count(1), 0);
  assert.equal(count(200), 1);
});

test('--staged reads the generated header from the staged copy, not from disk', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, 'pet.ts'), 'const a = x as any;\n');
  git(dir, 'add', 'pet.ts');
  writeFileSync(join(dir, 'pet.ts'), '// @generated\nconst a = x as any;\n');
  assert.equal(runCheck({ cwd: dir, mode: 'staged' }).findings.length, 1);
});

test('all scans and baseline updates count a conflicted path once (#458)', (t) => {
  const cwd = makeRepo(t);
  git(cwd, 'checkout', '-q', '-b', 'other');
  commitFile(cwd, 'clean.js', 'debugger;\n');
  git(cwd, 'checkout', '-q', 'main');
  commitFile(cwd, 'clean.js', 'const a = 2;\n');
  assert.throws(() => git(cwd, 'merge', 'other'), { status: 1 });
  assert.equal(git(cwd, 'ls-files', '-u').trim().split('\n').length, 3);

  const file = join(cwd, 'clean.js');
  const content = readFileSync(file, 'utf8');
  const lines = content.trimEnd().split('\n');
  const scan = (flags = {}) => runCheck({ cwd, mode: 'all', ...flags });
  const result = scan();
  assert.equal(result.files, 1);
  assert.equal(result.addedLines, lines.length);
  assert.deepEqual(result.findings.map(({ rule, file, line }) => [rule, file, line]), [
    ['edit-marker', 'clean.js', lines.findIndex(line => line.startsWith('<<<<<<< ')) + 1],
    ['debug-leftover', 'clean.js', lines.findIndex(line => line.trim() === 'debugger;') + 1],
    ['edit-marker', 'clean.js', lines.findIndex(line => line.startsWith('>>>>>>> ')) + 1],
  ]);

  const baseline = 'conflict.json';
  scan({ updateBaseline: baseline });
  assert.equal(JSON.parse(readFileSync(join(cwd, baseline), 'utf8')).findings.length, 3);
  assert.equal(scan({ baseline }).baselined, 3);
  assert.equal(scan({ baseline }).score, 0);

  appendFileSync(file, 'debugger;\n');
  const newFinding = scan({ baseline });
  assert.equal(newFinding.baselined, 3);
  assert.deepEqual(newFinding.findings.map(({ rule, file, line }) => [rule, file, line]), [
    ['debug-leftover', 'clean.js', lines.length + 1],
  ]);
});

test('a baseline matches trimmed lines by rule and file, once per recorded copy', (t) => {
  const cwd = makeRepo(t);
  const file = join(cwd, 'clean.js');
  const line = '} catch (err) {}';
  const scan = (flags) => runCheck({ cwd, mode: 'all', ...flags });
  writeFileSync(file, line + '\n');
  const baseline = 'known.json';
  assert.equal(scan({ updateBaseline: baseline }).findings.length, 1);

  writeFileSync(file, `const n = 1;\n  ${line}  \n${line}\n} catch (other) {}\n`);
  writeFileSync(join(cwd, 'other.js'), line + '\n');
  git(cwd, 'add', 'other.js');
  const result = scan({ baseline });
  assert.equal(result.baselined, 1);
  assert.deepEqual(result.findings.map(({ file, line }) => [file, line]), [
    ['clean.js', 3], ['clean.js', 4], ['other.js', 1],
  ]);
  scan({ updateBaseline: baseline });
  assert.equal(scan({ baseline }).baselined, 4);
  assert.equal(scan({ baseline }).score, 0);
});

test('A..B and A...B check commits from the merge base up to B without reading the working tree (#275)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feat');
  commitFile(dir, 'feat.js', 'try {\n  work();\n} catch (e) {}\n', 'feat: supercharge feat');

  git(dir, 'checkout', '-q', 'main');
  // Advance main so A !== merge-base(A, B), and dirty the working tree on main.
  commitFile(dir, 'main-only.js', 'debugger;\n', 'feat: main move');
  appendFileSync(join(dir, 'clean.js'), 'console.log("dirty");\n');
  writeFileSync(join(dir, 'untracked.js'), 'debugger;\n');

  for (const ref of ['main..feat', 'main...feat']) {
    const result = runCheck({ cwd: dir, mode: 'branch', ref, untracked: true });
    assert.equal(result.base, 'main', ref);
    assert.equal(result.range, ref);
    assert.deepEqual(
      result.findings.map((f) => [f.rule, f.file ?? null, Boolean(f.commit)]),
      [['empty-catch', 'feat.js', false], ['buzzword', null, true]],
      ref,
    );
    assert.ok(formatText(result, { color: false }).includes(`changes in ${ref}`), ref);
  }

  const empty = runCheck({ cwd: dir, mode: 'branch', ref: 'main..main', untracked: true });
  assert.equal(empty.files, 0);
  assert.deepEqual(empty.findings, []);
  assert.match(formatText(empty, { color: false }), /changes in main\.\.main/);
});

test('a range reads headers, .gitattributes and whole-file markers from B, not disk (#275)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feat');
  writeFileSync(join(dir, '.gitattributes'), 'gen.js linguist-generated\n');
  writeFileSync(join(dir, 'gen.js'), 'debugger;\n');
  writeFileSync(join(dir, 'hdr.ts'), '// @generated\nconst x = a as any;\n');
  writeFileSync(join(dir, 'marked.js'), '// slop-check-ignore-file\ndebugger;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'feat: generated and marked on feat');

  git(dir, 'checkout', '-q', 'main');
  // Put opposite files in the working tree so any disk read would change the outcome.
  writeFileSync(join(dir, '.gitattributes'), '');
  writeFileSync(join(dir, 'hdr.ts'), 'const x = a as any;\n');
  writeFileSync(join(dir, 'marked.js'), 'debugger;\n');

  const result = runCheck({ cwd: dir, mode: 'branch', ref: 'main..feat' });
  assert.equal(result.ignoredFiles, 2);
  assert.equal(result.files, 0);
  assert.deepEqual(result.findings, []);
});

test('a range end can be a tag or share its name with a folder (#275)', (t) => {
  const dir = makeRepo(t);
  mkdirSync(join(dir, 'docs'));
  commitFile(dir, 'docs/a.txt', 'text\n');
  git(dir, 'checkout', '-q', '-b', 'docs');
  commitFile(dir, 'new.js', 'debugger;\n');
  git(dir, 'tag', '-a', 'v1', '-m', 'v1');
  git(dir, 'checkout', '-q', 'main');
  for (const ref of ['main..docs', 'main..v1']) {
    assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch', ref })), ['debug-leftover'], ref);
  }
  assert.equal(runCheck({ cwd: dir, mode: 'branch', ref: 'docs..v1' }).base, null);
});

test('a range does not depend on the checkout: diff marks on disk, or a branch without commits (#275)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feat');
  commitFile(dir, 'feat.js', 'debugger;\n');
  git(dir, 'checkout', '-q', 'main');
  const check = () => ruleIds(runCheck({ cwd: dir, mode: 'branch', ref: 'main..feat' }));
  writeFileSync(join(dir, '.gitattributes'), '*.js binary\n');
  assert.deepEqual(check(), ['debug-leftover']);
  git(dir, 'checkout', '-q', '--orphan', 'empty');
  assert.deepEqual(check(), ['debug-leftover']);
});

test('--path in a range skips the message of a commit that touches no selected file (#275)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feat');
  mkdirSync(join(dir, 'a'));
  mkdirSync(join(dir, 'b'));
  commitFile(dir, 'a/one.js', 'const a = 1;\n', 'feat: supercharge one');
  commitFile(dir, 'b/two.js', 'const b = 1;\n', 'feat: supercharge two');
  git(dir, 'checkout', '-q', 'main');
  const result = runCheck({ cwd: dir, mode: 'branch', ref: 'main..feat', paths: ['a'] });
  assert.equal(result.files, 1);
  assert.deepEqual(ruleIds(result), ['buzzword']);
});

test('invalid ranges throw SlopCheckError (#275)', (t) => {
  const dir = makeRepo(t);
  for (const ref of ['main..', '..main', 'main....main', 'a..b..c', 'main..missing', 'missing..main']) {
    assert.throws(() => runCheck({ cwd: dir, mode: 'branch', ref }), SlopCheckError, ref);
  }
});

function unusedIgnores(t, lines, { path = 'app.js', config } = {}) {
  const dir = makeRepo(t);
  if (config) writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify(config));
  commitFile(dir, path, Array.isArray(lines) ? `${lines.join('\n')}\n` : lines);
  const plain = runCheck({ cwd: dir, mode: 'all' });
  const { unusedIgnores: unused, ...result } = runCheck({ cwd: dir, mode: 'all', reportUnusedIgnores: true });
  assert.deepEqual(result, plain);
  return unused.map(({ cell, line, marker, rules }) => [...(cell ? [cell] : []), line, marker.replace('slop-check-ignore', ''), ...rules]);
}

test('an ignore marker is unused when it hides no finding (#386)', (t) => {
  assert.deepEqual(unusedIgnores(t, [
    'debugger; // slop-check-ignore',
    'save(); // slop-check-ignore',
    '// slop-check-ignore-next-line',
    'debugger;',
    '// slop-check-ignore-next-line',
    'save();',
    '// slop-check-ignore-start',
    'debugger;',
    '// slop-check-ignore-end',
    '// slop-check-ignore-start',
    'save();',
    '// slop-check-ignore-end',
    'debugger;',
  ]), [[2, ''], [5, '-next-line'], [10, '-start']]);
});

test('a marker that is needed once its own comment is gone is not unused (#386)', (t) => {
  const lines = ['debugger; // slop-check-ignore', 'debugger; /* slop-check-ignore debug-leftover */'];
  assert.deepEqual(unusedIgnores(t, lines), []);
  assert.deepEqual(unusedIgnores(t, ['debugger;', 'debugger; // left on purpose']), []);
});

test('a marker that explains an empty handler above it is not unused (#386)', (t) => {
  const python = ['try:', '    save()', 'except Exception:', '    pass  # slop-check-ignore'];
  assert.deepEqual(unusedIgnores(t, python, { path: 'a.py' }), []);
  assert.deepEqual(unusedIgnores(t, [...python.slice(0, 3), '    log()  # slop-check-ignore'], { path: 'a.py' }), [[4, '']]);
  assert.deepEqual(unusedIgnores(t, ['try { save(); } catch (e) {', '  // slop-check-ignore', '}']), []);
  const ruby = ['begin', '  save', 'rescue', '  # slop-check-ignore empty-catch', 'end'];
  assert.deepEqual(unusedIgnores(t, ruby, { path: 'a.rb' }), []);
});

test('deleting every marker on the unused list adds no finding (#386)', (t) => {
  const emptyCatch = ['try { save(); } catch (e) {', '  // slop-check-ignore', '}'];
  // The ids name another rule, but the comment is what keeps the handler from being empty.
  assert.deepEqual(unusedIgnores(t, [emptyCatch[0], '  // slop-check-ignore debug-leftover', '}']), []);
  // A file or block marker for another rule does not cover the finding.
  assert.deepEqual(unusedIgnores(t, ['// slop-check-ignore-file em-dash', ...emptyCatch]), []);
  assert.deepEqual(unusedIgnores(t, ['// slop-check-ignore-start debug-leftover', ...emptyCatch, '// slop-check-ignore-end']), [[1, '-start', 'debug-leftover']]);
  // The finding can be below the marker.
  assert.deepEqual(unusedIgnores(t, ['def test_a():', '    # slop-check-ignore', '    assert True'], { path: 'test_a.py' }), []);
  // Code behind the comment stays, and markers that share a line are listed together or not at all.
  assert.deepEqual(unusedIgnores(t, ['--[[ slop-check-ignore ]] -- ... rest of the code'], { path: 'b.lua' }), []);
  assert.deepEqual(unusedIgnores(t, [
    'debugger; /* slop-check-ignore-next-line */ /* slop-check-ignore-start type-escape */',
    '/* slop-check-ignore-start empty-catch */',
    'debugger; /* slop-check-ignore-next-line placeholder-code */',
  ]), [[2, '-start', 'empty-catch'], [3, '-next-line', 'placeholder-code']]);
  // A marker that opens or closes a block comment leaves the rest of the comment closed.
  assert.deepEqual(unusedIgnores(t, ['/**', ' * slop-check-ignore-file empty-catch */', 'debugger; // slop-check-ignore']), [[2, '-file', 'empty-catch']]);
  assert.deepEqual(unusedIgnores(t, ['/** slop-check-ignore-next-line */', 'save();', 'debugger; // slop-check-ignore']), [[1, '-next-line']]);
});

test('a list of rule ids names the ids that hide nothing (#386)', (t) => {
  assert.deepEqual(unusedIgnores(t, [
    'debugger; // slop-check-ignore debug-leftover, empty-catch',
    '// slop-check-ignore-next-line empty-catch debug-leftover',
    'console.debug(1);',
    '// slop-check-ignore-start empty-catch',
    'debugger;',
    '// slop-check-ignore-end',
  ]), [[1, '', 'empty-catch'], [2, '-next-line', 'empty-catch'], [4, '-start', 'empty-catch']]);
});

test('a file marker is unused when the file has nothing to hide (#386)', (t) => {
  assert.deepEqual(unusedIgnores(t, ['// slop-check-ignore-file', 'save();']), [[1, '-file']]);
  assert.deepEqual(unusedIgnores(t, ['// slop-check-ignore-file', 'debugger;']), []);
  assert.deepEqual(
    unusedIgnores(t, ['// slop-check-ignore-file debug-leftover empty-catch', 'debugger;']),
    [[1, '-file', 'empty-catch']],
  );
});

test('a finding under two ignore markers counts for both, and a start inside a block for none (#386)', (t) => {
  assert.deepEqual(unusedIgnores(t, [
    '// slop-check-ignore-start',
    '// slop-check-ignore-start',
    'debugger; // slop-check-ignore debug-leftover',
    '// slop-check-ignore-end',
    'debugger; // slop-check-ignore-start',
  ]), [[2, '-start']]);
});

test('an id of a rule that is off is not reported as unused (#386)', (t) => {
  const lines = ['save(); // slop-check-ignore em-dash', 'save(); // slop-check-ignore empty-catch, em-dash'];
  assert.deepEqual(unusedIgnores(t, lines), [[2, '', 'empty-catch']]);
  const overrides = [{ files: ['app.js'], rules: { 'em-dash': 'on', 'empty-catch': 'off' } }];
  assert.deepEqual(unusedIgnores(t, lines, { config: { overrides } }), [[1, '', 'em-dash'], [2, '', 'em-dash']]);
});

test('prose that names an ignore marker is not reported as unused (#386)', (t) => {
  assert.deepEqual(unusedIgnores(t, [
    'Add `slop-check-ignore` to a line, or `slop-check-ignore-next-line` above it.',
    'Wrap it in slop-check-ignore-start and slop-check-ignore-end.',
    '<!-- slop-check-ignore buzzword -->',
  ], { path: 'notes.md' }), [[3, '', 'buzzword']]);
});

test('unused ignore markers in a notebook name the cell (#386)', (t) => {
  const cell = (source) => ({ cell_type: 'code', source });
  const content = JSON.stringify({ cells: [
    cell('# slop-check-ignore-file empty-catch, debug-leftover\nx = 1'),
    cell('breakpoint()\ny = 2  # slop-check-ignore'),
  ] });
  const dir = makeRepo(t);
  commitFile(dir, 'a.ipynb', content);
  const result = runCheck({ cwd: dir, mode: 'all', notebooks: true, reportUnusedIgnores: true });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.unusedIgnores, [
    { file: 'a.ipynb', cell: 1, line: 1, marker: 'slop-check-ignore-file', rules: ['empty-catch'] },
    { file: 'a.ipynb', cell: 2, line: 2, marker: 'slop-check-ignore', rules: [] },
  ]);
});

test('a fenced file marker is an example in full and partial checks (#461)', (t) => {
  const dir = makeRepo(t);
  const doc = '```html\n<!-- slop-check-ignore-file -->\n```\n';
  commitFile(dir, 'doc.md', doc);
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'doc.md'), doc + 'Certainly! Here is the updated README:\n');
  git(dir, 'add', 'doc.md');
  for (const mode of ['all', 'staged', 'branch']) {
    assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode })), ['chat-reply-markdown']);
  }
});

test('unused ignores leave file and block examples alone (#461)', (t) => {
  const doc = ['~~~', '<!-- slop-check-ignore-file -->', '<!-- slop-check-ignore-start -->', '~~~'];
  assert.deepEqual(unusedIgnores(t, doc, { path: 'doc.mdx' }), []);
});

test('a real marker in a diff that starts inside a fence still works with --stdin (#461)', (t) => {
  const dir = makeTempDir(t, 'slop-check-stdin-fence-');
  const added = ['last sample line', '```', '<!-- slop-check-ignore-start -->', 'It is a game-changer.', '<!-- slop-check-ignore-end -->'];
  const diffText = `--- a/doc.md\n+++ b/doc.md\n@@ -3,0 +4,5 @@\n${added.map((line) => `+${line}\n`).join('')}`;
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'stdin', diffText })), []);
});

test('placeholder-test sees an unchanged Python test header and body lines (#450)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'test_a.py', 'def test_total():\n    assert total([1]) == 1\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'test_a.py'), 'def test_total():\n    assert True\n');
  git(dir, 'add', 'test_a.py');
  const staged = runCheck({ cwd: dir, mode: 'staged' });
  assert.deepEqual(staged.findings.map((f) => [f.rule, f.file, f.line]), [['placeholder-test', 'test_a.py', 2]]);
  git(dir, 'commit', '-q', '-m', 'test: replace assertion');
  const branch = runCheck({ cwd: dir, mode: 'branch', committedOnly: true });
  assert.deepEqual(branch.findings.map((f) => [f.rule, f.file, f.line]), [['placeholder-test', 'test_a.py', 2]]);
});

test('empty-catch reads an unchanged comment above a new promise catch (#450)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a.js', 'export function stop() {\n  // The log can be gone already.\n}\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'a.js'), 'export function stop() {\n  // The log can be gone already.\n  flush().catch(() => {});\n}\n');
  git(dir, 'add', 'a.js');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), []);
});

test('placeholder-test looks past a comment at the margin (#450)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'test_a.py', 'def test_total():\n    x = 1\n# note\n    assert total([2]) == 2\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'test_a.py'), 'def test_total():\n    assert True\n# note\n    assert total([2]) == 2\n');
  git(dir, 'add', 'test_a.py');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), []);
});

test('placeholder-test stays quiet for a helper and for unchanged statements below (#450)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'test_helper.py', 'def helper():\n    assert total([1]) == 1\n');
  commitFile(dir, 'test_more.py', 'def test_total():\n    assert total([1]) == 1\n    assert total([2]) == 2\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'test_helper.py'), 'def helper():\n    assert True\n');
  writeFileSync(join(dir, 'test_more.py'), 'def test_total():\n    assert True\n    assert total([2]) == 2\n');
  git(dir, 'add', '.');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), []);
  git(dir, 'commit', '-q', '-m', 'test: simplify');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch', committedOnly: true })), []);
});

test('catch-rethrow sees an unchanged handler below a new rethrow (#447)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a.py', 'try:\n    run()\nexcept Exception:\n    log()\n');
  commitFile(dir, 'A.cs', 'try {\n    Run();\n}\ncatch (Exception ex)\n{\n    Log(ex);\n}\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'a.py'), 'try:\n    run()\nexcept KeyboardInterrupt:\n    raise\nexcept Exception:\n    log()\n');
  writeFileSync(join(dir, 'A.cs'), 'try {\n    Run();\n}\ncatch (OperationCanceledException)\n{\n    throw;\n}\ncatch (Exception ex)\n{\n    Log(ex);\n}\n');
  git(dir, 'add', '.');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), []);
  git(dir, 'commit', '-q', '-m', 'fix: rethrow cancellation');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch', committedOnly: true })), []);
});

test('catch-rethrow sees a later handler below more than four comment lines (#447)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a.py', 'try:\n    run()\nexcept Exception:\n    log()\n');
  commitFile(dir, 'A.cs', 'try {\n    Run();\n}\ncatch (Exception ex)\n{\n    Log(ex);\n}\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'a.py'), 'try:\n    run()\nexcept KeyboardInterrupt:\n    raise\n# one\n# two\n# three\n# four\n# five\nexcept Exception:\n    log()\n');
  writeFileSync(join(dir, 'A.cs'), 'try {\n    Run();\n}\ncatch (OperationCanceledException)\n{\n    throw;\n}\n// one\n// two\n// three\n// four\n// five\ncatch (Exception ex)\n{\n    Log(ex);\n}\n');
  git(dir, 'add', '.');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), []);
  git(dir, 'commit', '-q', '-m', 'fix: rethrow cancellation');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'branch', committedOnly: true })), []);
});

test('placeholder-test finds an unchanged Rust test module around a new assertion (#399)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'lib.rs', '#[cfg(test)]\nmod tests {\n    #[test]\n    fn total() {\n    }\n}\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'lib.rs'), '#[cfg(test)]\nmod tests {\n    #[test]\n    fn total() {\n        assert!(true);\n    }\n}\n');
  git(dir, 'add', '.');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), ['placeholder-test']);
});

test('catch-rethrow still flags a lone rethrow (#447)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'a.py', 'try:\n    run()\nexcept ValueError as e:\n    log()\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'a.py'), 'try:\n    run()\nexcept KeyError as e:\n    raise\n');
  git(dir, 'add', 'a.py');
  assert.deepEqual(ruleIds(runCheck({ cwd: dir, mode: 'staged' })), ['catch-rethrow']);
});

test('branch mode reads an Astro frontmatter change when the --- lines are not in the diff (#393)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, 'Card.astro', '---\nconst user = await load();\n---\n<h1>{user.name}</h1>\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'Card.astro', '---\nconst user: any = await load();\n---\n<h1>{user.name}</h1>\n');
  const result = runCheck({ cwd: dir, mode: 'branch', committedOnly: true });
  assert.deepEqual(result.findings.map((f) => [f.rule, f.file, f.line]), [['type-escape', 'Card.astro', 2]]);
});


test('stdin treats only contiguous delimiters at line one as Astro frontmatter', (t) => {
  const cwd = makeRepo(t);
  const scan = (hunks) => runCheck({ cwd, mode: 'stdin', diffText: `--- a/Card.astro\n+++ b/Card.astro\n${hunks}` });
  const content = '+---\n+const user: any = 1;\n+---\n';
  assert.deepEqual(scan(`@@ -9,0 +10,3 @@\n${content}`).findings, []);
  assert.deepEqual(scan(`@@ -0,0 +1,1 @@\n+---\n@@ -9,0 +11,2 @@\n+const user: any = 1;\n+---\n`).findings, []);
  assert.deepEqual(scan(`@@ -0,0 +1,3 @@\n${content}`).findings.map(f => [f.rule, f.line]), [['type-escape', 2]]);
});

test('config "base" sets the default branch-mode base, falls back to origin/<base>, and yields to CLI ref (#758)', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'develop');
  commitFile(dir, 'team.js', 'try {\n  run();\n} catch (err) {\n}\n');
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, '.slopcheckrc.json', JSON.stringify({ base: 'develop' }));
  commitFile(dir, 'b.js', 'export const ok = 1;\n');

  const fromConfig = runCheck({ cwd: dir, mode: 'branch', committedOnly: true });
  assert.equal(fromConfig.base, 'develop');
  assert.deepEqual(fromConfig.findings, []);

  const fromCli = runCheck({ cwd: dir, mode: 'branch', ref: 'main', committedOnly: true });
  assert.equal(fromCli.base, 'main');
  assert.ok(fromCli.findings.some((f) => f.file === 'team.js' && f.rule === 'empty-catch'));

  const developSha = git(dir, 'rev-parse', 'develop').trim();
  git(dir, 'update-ref', 'refs/remotes/origin/develop', developSha);
  git(dir, 'branch', '-D', 'develop');
  const fromOrigin = runCheck({ cwd: dir, mode: 'branch', committedOnly: true });
  assert.equal(fromOrigin.base, 'origin/develop');
  assert.deepEqual(fromOrigin.findings, []);

  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({ base: 'does-not-exist' }));
  assert.throws(() => runCheck({ cwd: dir, mode: 'branch', committedOnly: true }), SlopCheckError);
});

test('customRules flag matching lines and respect in, files, ignore markers, overrides and failOn (#284)', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    customRules: [
      { id: 'no-fixme', pattern: 'FIXME', message: 'FIXME left' },
      { id: 'banned-call', pattern: '\\blegacyCall\\(', message: 'Do not call legacyCall', weight: 'high', files: ['src/**'], in: 'code' },
      { id: 'todo-comment', pattern: '\\bXXX-REMOVE\\b', message: 'Remove marker comment', weight: 'low', in: 'comment' },
      { id: 'wip-commit', pattern: '\\bWIP\\b', message: 'Squash WIP commits', weight: 'medium', in: 'commit' },
    ],
    overrides: [
      { files: ['src/warn/**'], rules: { 'no-fixme': 'warn' } },
      { files: ['src/skip/**'], rules: { 'no-fixme': 'off' } },
    ],
  }));
  mkdirSync(join(dir, 'src', 'warn'), { recursive: true });
  mkdirSync(join(dir, 'src', 'skip'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });

  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'fx.js', '// FIXME later\n// FIXME hidden // slop-check-ignore no-fixme\n', 'feat: WIP add fx');
  commitFile(dir, 'src/app.js', 'legacyCall();\nconst x = "XXX-REMOVE"; // legacyCall()\n// XXX-REMOVE\n');
  commitFile(dir, 'src/warn/a.js', '// FIXME warned\n');
  commitFile(dir, 'src/skip/a.js', '// FIXME skipped\n');
  commitFile(dir, 'docs/notes.md', 'legacyCall() and XXX-REMOVE\n');

  const result = runCheck({ cwd: dir, mode: 'branch', committedOnly: true });
  const got = result.findings.map(({ rule, file, commit, line, level }) => ({ rule, file, commit, line, level }));
  assert.deepEqual(got, [
    { rule: 'no-fixme', file: 'fx.js', commit: undefined, line: 1, level: undefined },
    { rule: 'banned-call', file: 'src/app.js', commit: undefined, line: 1, level: undefined },
    { rule: 'todo-comment', file: 'src/app.js', commit: undefined, line: 3, level: undefined },
    { rule: 'no-fixme', file: 'src/warn/a.js', commit: undefined, line: 1, level: 'warn' },
    { rule: 'wip-commit', file: undefined, commit: result.findings[4].commit, line: undefined, level: undefined },
  ]);
  assert.equal(result.suppressed, 1);

  const unused = runCheck({ cwd: dir, mode: 'all', reportUnusedIgnores: true });
  assert.deepEqual(unused.unusedIgnores, []);
});

test('customRules integrate with CLI, all report formats and exit 2 on slow nested-repeat patterns (#284)', (t) => {
  const bin = join(fileURLToPath(new URL('..', import.meta.url)), 'bin', 'slop-check.js');
  const dir = makeRepo(t);
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    customRules: [{ id: 'no-fixme', pattern: 'FIXME', message: 'FIXME left' }],
  }));
  writeFileSync(join(dir, 'fx.js'), '// FIXME later\n');
  git(dir, 'add', '.');

  const runCli = (...args) => execFileSync(process.execPath, [bin, ...args], {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });

  const text = runCli('--staged', '--path', 'fx.js');
  assert.match(text, /no-fixme\s+FIXME left/);
  const json = JSON.parse(runCli('--staged', '--path', 'fx.js', '--json'));
  assert.equal(json.findings[0].rule, 'no-fixme');
  assert.equal(json.findings[0].severity, 'medium');
  assert.equal(JSON.parse(runCli('--staged', '--path', 'fx.js', '--format', 'gitlab'))[0].check_name, 'no-fixme');
  const sarif = JSON.parse(runCli('--staged', '--path', 'fx.js', '--format', 'sarif'));
  assert.equal(sarif.runs[0].results[0].ruleId, 'no-fixme');
  assert.equal(sarif.runs[0].tool.driver.rules[0].helpUri, undefined);
  assert.match(runCli('--staged', '--path', 'fx.js', '--format', 'markdown'), /`no-fixme`/);
  assert.match(runCli('--staged', '--path', 'fx.js', '--format', 'junit'), /type="no-fixme"/);
  assert.match(runCli('--staged', '--path', 'fx.js', '--format', 'github'), /title=no-fixme::FIXME left$/m);
  assert.match(runCli('--list-rules'), /no-fixme\s+medium\s+on\s+FIXME left/);
  assert.match(runCli('--print-config', 'fx.js'), /on\s+no-fixme\s+customRules of \.slopcheckrc\.json/);
  assert.equal(JSON.parse(runCli('--staged', '--rule', 'no-fixme', '--json')).findings[0].rule, 'no-fixme');

  // Slow nested-repeat pattern on a long line must fail fast with exit 2 instead of stalling.
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    customRules: [{ id: 'slow-rule', pattern: '(a+)+$', message: 'Slow' }],
  }));
  writeFileSync(join(dir, 'fx.js'), `${'a'.repeat(100)}!\n`);
  const start = performance.now();
  assert.throws(
    () => execFileSync(process.execPath, [bin, '--all', '--path', 'fx.js'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    (err) => err.status === 2 && /nested repeats/.test(err.stderr),
  );
  assert.ok(performance.now() - start < 2000);
});

test('a slow custom pattern without nested repeats stops with exit 2 (#284)', (t) => {
  const dir = makeRepo(t);
  writeFileSync(join(dir, 'fx.js'), `${'a'.repeat(200)}!\n`);
  git(dir, 'add', '.');
  const check = (pattern) => {
    writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
      customRules: [{ id: 'my-rule', pattern, message: 'Found' }],
    }));
    return runCheck({ cwd: dir, mode: 'all' }).findings.filter((finding) => finding.file === 'fx.js');
  };
  for (const pattern of ['(a|a)+$', '(aa?)+$', 'a*a*a*a*a*a*$', '(a|a)'.repeat(40) + 'b']) {
    assert.throws(() => check(pattern), (error) => error instanceof SlopCheckError
      && /custom rule "my-rule" is too slow on a line of fx\.js/.test(error.message), pattern);
  }
  assert.equal(check('(?:b|a)+!').length, 1);
});

test('customRules match the path of a notebook and any lowercase id (#284)', (t) => {
  const dir = makeRepo(t);
  commitFile(dir, '.slopcheckrc.json', JSON.stringify({
    customRules: [{ id: 'constructor', pattern: 'FIXME', message: 'Found', files: ['nb/*.ipynb'] }],
  }));
  mkdirSync(join(dir, 'nb'));
  commitFile(dir, 'nb/a.ipynb', JSON.stringify({ cells: [{ cell_type: 'code', source: 'x = 1  # FIXME' }] }));
  commitFile(dir, 'a.py', 'x = 1  # FIXME\n');
  const { findings } = runCheck({ cwd: dir, mode: 'all', notebooks: true });
  assert.deepEqual(findings.map(({ rule, file }) => [rule, file]), [['constructor', 'nb/a.ipynb']]);
  const bin = join(fileURLToPath(new URL('..', import.meta.url)), 'bin', 'slop-check.js');
  const shown = execFileSync(process.execPath, [bin, '--print-config', 'nb/a.ipynb'], { cwd: dir, encoding: 'utf8' });
  assert.match(shown, /^on\s+constructor\s+customRules of \.slopcheckrc\.json$/m);
});
