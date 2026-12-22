import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff } from '../src/diff.js';

function fileDiff(path, hunks) {
  return [
    `diff --git a/${path} b/${path}`,
    'index 1111111..2222222 100644',
    `--- a/${path}`,
    `+++ b/${path}`,
    ...hunks,
  ].join('\n');
}

test('parses added lines with new line numbers', () => {
  const text = fileDiff('src/a.js', ['@@ -1,0 +5,2 @@', '+a', '+b']);
  assert.deepEqual(parseDiff(text), [
    { path: 'src/a.js', lines: [{ number: 5, text: 'a' }, { number: 6, text: 'b' }] },
  ]);
});

test('ignores removed and context lines', () => {
  const text = fileDiff('a.js', ['@@ -1,3 +1,3 @@', ' keep', '-old', '+new', ' keep']);
  assert.deepEqual(parseDiff(text), [{ path: 'a.js', lines: [{ number: 2, text: 'new' }] }]);
});

test('handles several hunks and files', () => {
  const text = [
    fileDiff('a.js', ['@@ -1,0 +1 @@', '+one', '@@ -10,0 +20,1 @@', '+twenty']),
    fileDiff('b.py', ['@@ -0,0 +1,1 @@', '+x = 1']),
  ].join('\n');
  assert.deepEqual(parseDiff(text), [
    { path: 'a.js', lines: [{ number: 1, text: 'one' }, { number: 20, text: 'twenty' }] },
    { path: 'b.py', lines: [{ number: 1, text: 'x = 1' }] },
  ]);
});

test('keeps paths with spaces and non-ASCII', () => {
  const text = [
    fileDiff('my file.js', ['@@ -0,0 +1 @@', '+a']),
    fileDiff('café.js', ['@@ -0,0 +1 @@', '+b']),
  ].join('\n');
  assert.deepEqual(parseDiff(text).map((f) => f.path), ['my file.js', 'café.js']);
});

test('skips deleted files', () => {
  const text = [
    'diff --git a/gone.js b/gone.js',
    'deleted file mode 100644',
    '--- a/gone.js',
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    '-a',
    '-b',
  ].join('\n');
  assert.deepEqual(parseDiff(text), []);
});

test('skips binary files', () => {
  const text = [
    'diff --git a/x.png b/x.png',
    'index 1111111..2222222 100644',
    'Binary files a/x.png and b/x.png differ',
  ].join('\n');
  assert.deepEqual(parseDiff(text), []);
});

test('strips carriage returns', () => {
  const text = fileDiff('a.js', ['@@ -0,0 +1 @@', '+a\r']);
  assert.equal(parseDiff(text)[0].lines[0].text, 'a');
});

test('does not treat a "+++" content line inside a hunk as a header', () => {
  const text = fileDiff('a.js', ['@@ -0,0 +1,2 @@', '+++counter;', '+done']);
  assert.deepEqual(parseDiff(text), [
    { path: 'a.js', lines: [{ number: 1, text: '++counter;' }, { number: 2, text: 'done' }] },
  ]);
});

test('skips symlink entries', () => {
  const text = [
    'diff --git a/new-link.js b/new-link.js',
    'new file mode 120000',
    'index 0000000..1111111',
    '--- /dev/null',
    '+++ b/new-link.js',
    '@@ -0,0 +1 @@',
    '+real.js',
    '\\ No newline at end of file',
    'diff --git a/moved-link.js b/moved-link.js',
    'index 1111111..2222222 120000',
    '--- a/moved-link.js',
    '+++ b/moved-link.js',
    '@@ -1 +1 @@',
    '-old.js',
    '+real.js',
    '\\ No newline at end of file',
    fileDiff('real.js', ['@@ -0,0 +1 @@', '+const a = 1;']),
  ].join('\n');
  assert.deepEqual(parseDiff(text), [
    { path: 'real.js', lines: [{ number: 1, text: 'const a = 1;' }] },
  ]);
});

test('decodes UTF-8 octal escapes in quoted diff paths for added and edited files', () => {
  const added = [
    'diff --git "a/caf\\303\\251.js" "b/caf\\303\\251.js"',
    'new file mode 100644',
    'index 0000000..1111111',
    '--- /dev/null',
    '+++ "b/caf\\303\\251.js"',
    '@@ -0,0 +1 @@',
    '+debugger;',
  ].join('\n');
  const edited = [
    'diff --git "a/na\\303\\257ve.js" "b/na\\303\\257ve.js"',
    'index 1111111..2222222 100644',
    '--- "a/na\\303\\257ve.js"',
    '+++ "b/na\\303\\257ve.js"',
    '@@ -1,1 +1,2 @@',
    ' const ok = 1;',
    '+debugger;',
  ].join('\n');
  assert.deepEqual(parseDiff(`${added}\n${edited}`), [
    { path: 'café.js', lines: [{ number: 1, text: 'debugger;' }] },
    { path: 'naïve.js', lines: [{ number: 2, text: 'debugger;' }] },
  ]);
});

test('decodes quote, backslash, tab and newline escapes in quoted diff paths', () => {
  const text = [
    'diff --git "a/q\\"b\\\\t\\tn\\n.js" "b/q\\"b\\\\t\\tn\\n.js"',
    'index 1111111..2222222 100644',
    '--- "a/q\\"b\\\\t\\tn\\n.js"',
    '+++ "b/q\\"b\\\\t\\tn\\n.js"',
    '@@ -0,0 +1 @@',
    '+const x = 1;',
  ].join('\n');
  assert.deepEqual(parseDiff(text), [
    { path: 'q"b\\t\tn\n.js', lines: [{ number: 1, text: 'const x = 1;' }] },
  ]);
});
