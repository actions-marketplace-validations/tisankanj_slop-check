import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatText, formatJson, formatGitlab, formatMarkdown } from '../src/report.js';

const RESULT = {
  base: 'origin/main',
  mode: 'branch',
  files: 2,
  addedLines: 120,
  score: 7,
  label: 'Mostly human',
  color: 'green',
  findings: [
    { rule: 'empty-catch', weight: 5, message: 'Error swallowed. Log it, handle it, or let it throw.', file: 'src/user.js', line: 57 },
    { rule: 'em-dash', weight: 1, message: 'The em dash is the best-known sign of unedited AI text.', commit: 'abc1234' },
    { rule: 'restating-comment', weight: 1, message: 'Comment repeats the next line. Say why, or delete it.', file: 'src/user.js', line: 42 },
    { rule: 'buzzword', weight: 1, message: 'Marketing words where plain words would do.', file: 'README.md', line: 3 },
  ],
};

test('text report lists files in path order, lines in order, then commits', () => {
  const text = formatText(RESULT, { color: false });
  const order = ['README.md', 'src/user.js', '  42  restating-comment', '  57  empty-catch', 'commit abc1234'].map((part) => text.indexOf(part));
  for (const index of order) {
    assert.ok(index >= 0, text);
  }
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('text report has the header, score and counts', () => {
  const text = formatText(RESULT, { color: false });
  assert.match(text, /^slop-check {2}changes since origin\/main {2}2 files, 120 added lines\n/);
  assert.match(text, /Slop score: 7\/100 {2}Mostly human/);
  assert.match(text, /1 high, 0 medium, 3 low\./);
});

test('--stats counts each file once per rule and keeps commit findings out of file totals', () => {
  const result = { ...RESULT, findings: [
    ...RESULT.findings,
    { ...RESULT.findings[2], line: 84 },
    { ...RESULT.findings[2], file: 'src/new.js' },
  ] };
  const { stats, ...report } = JSON.parse(formatJson(result, { stats: true }));
  assert.deepEqual(report, JSON.parse(formatJson(result)));
  assert.deepEqual(stats.rules, [
    { rule: 'restating-comment', findings: 3, files: 2 },
    { rule: 'buzzword', findings: 1, files: 1 },
    { rule: 'em-dash', findings: 1, files: 0 },
    { rule: 'empty-catch', findings: 1, files: 1 },
  ]);
  assert.deepEqual(stats.files, [
    { file: 'src/user.js', findings: 3, points: 7 },
    { file: 'README.md', findings: 1, points: 1 },
    { file: 'src/new.js', findings: 1, points: 1 },
  ]);
  const text = formatText(result, { stats: true });
  assert.match(text, /^Rule +Findings +Files\nrestating-comment +3 +2$/m);
  assert.match(text, /^em-dash +1 +0$/m);
  assert.match(text, /^File +Findings +Points\nsrc\/user\.js +3 +7$/m);
  assert.doesNotMatch(text, /Error swallowed|commit abc1234/);
});

test('--stats shows only the ten highest point totals, breaking ties by path', () => {
  const findings = Array.from('kjihgfedcba', (file) => ({ ...RESULT.findings[2], file }));
  findings.push({ ...RESULT.findings[0], file: 'z' });
  const result = { ...RESULT, findings };
  const { stats } = JSON.parse(formatJson(result, { stats: true }));
  assert.deepEqual(stats.files.map((row) => row.file), [...'zabcdefghi']);
  assert.deepEqual(stats.rules[0], { rule: 'restating-comment', findings: 11, files: 11 });
  const text = formatText(result, { stats: true });
  assert.match(text, /^z +1 +5\na +1 +1$/m);
  assert.doesNotMatch(text, /^[jk] /m);
  assert.match(text, /^2 more files with findings not shown\.$/m);
  const eleven = formatText({ ...RESULT, findings: findings.slice(1) }, { stats: true });
  assert.match(eleven, /^1 more file with findings not shown\.$/m);
  const ten = formatText({ ...RESULT, findings: findings.slice(2) }, { stats: true });
  assert.doesNotMatch(ten, /not shown/);
});

test('--stats skips the file table for a commit and leaves clean text alone', () => {
  const commit = { ...RESULT, mode: 'commit-msg', files: 0, findings: [RESULT.findings[1]] };
  const text = formatText(commit, { stats: true });
  assert.match(text, /^em-dash +1 +0$/m);
  assert.doesNotMatch(text, /^File /m);
  for (const addedLines of [0, 10]) {
    const clean = { ...RESULT, addedLines, findings: [], score: 0, label: 'Hand-written' };
    assert.equal(formatText(clean, { stats: true }), formatText(clean, {}));
    assert.deepEqual(JSON.parse(formatJson(clean, { stats: true })).stats, { rules: [], files: [] });
  }
});

test('text report without colour has no escape codes', () => {
  assert.ok(!formatText(RESULT, { color: false }).includes('\x1b['));
  assert.ok(formatText(RESULT, { color: true }).includes('\x1b['));
});

test('text report says when there is nothing to check', () => {
  const empty = { ...RESULT, base: null, files: 0, addedLines: 0, findings: [], score: 0, label: 'Hand-written' };
  const text = formatText(empty, { color: false });
  assert.match(text, /Nothing to check\./);
  assert.match(text, /--all/);
});

test('text report says when files were skipped by slop-check-ignore-file (#49)', () => {
  const skipped = { ...RESULT, base: null, files: 0, ignoredFiles: 1, addedLines: 0, findings: [], score: 0, label: 'Hand-written' };
  assert.match(formatText(skipped, { color: false }), /Nothing to check\. Use --all to check every tracked file\.\n1 file skipped by file markers or Git attributes\.\n/);
  assert.match(formatText({ ...skipped, ignoredFiles: 3 }, { color: false, allHint: false }), /Nothing to check\.\n3 files skipped by file markers or Git attributes\.\n/);
  assert.ok(!formatText({ ...skipped, ignoredFiles: 0 }, { color: false }).includes('skipped'));
  assert.match(formatText({ ...skipped, skippedLarge: 2 }, { color: false, allHint: false }), /2 files skipped: over 1 MiB\./);
});

test('json report has the documented keys', () => {
  const parsed = JSON.parse(formatJson(RESULT));
  assert.deepEqual(Object.keys(parsed), ['score', 'label', 'maxScore', 'failOn', 'passed', 'base', 'mode', 'files', 'skippedLarge', 'addedLines', 'findings']);
  assert.equal(parsed.maxScore, null);
  assert.equal(parsed.failOn, null);
  assert.equal(parsed.passed, true);
  assert.equal(parsed.findings.length, 4);
});

test('json report adds severity without changing file or commit findings', () => {
  const findings = [
    { ...RESULT.findings[0], weight: 6 },
    { ...RESULT.findings[0], weight: 5 },
    { ...RESULT.findings[0], weight: 4, cell: 2 },
    { ...RESULT.findings[1], weight: 3 },
    { ...RESULT.findings[1], weight: 2 },
    { ...RESULT.findings[1], weight: 1 },
  ];
  const before = structuredClone(findings);
  const parsed = JSON.parse(formatJson({ ...RESULT, findings }));
  assert.deepEqual(parsed.findings, [
    { ...before[0], severity: 'high' },
    { ...before[1], severity: 'high' },
    { ...before[2], severity: 'medium' },
    { ...before[3], severity: 'medium' },
    { ...before[4], severity: 'low' },
    { ...before[5], severity: 'low' },
  ]);
  assert.deepEqual(findings, before);
  assert.deepEqual(JSON.parse(formatJson({ ...RESULT, findings: [] })).findings, []);
});

test('text report uses singular words for one file and one line', () => {
  const one = { ...RESULT, files: 1, addedLines: 1 };
  assert.match(formatText(one, { color: false }), /1 file, 1 added line\n/);
});

test('text report formats commit-msg mode without file counts or --all hint', () => {
  const dirty = {
    base: null,
    mode: 'commit-msg',
    files: 0,
    addedLines: 1,
    score: 5,
    label: 'Mostly human',
    color: 'green',
    findings: [
      { rule: 'buzzword', weight: 1, message: 'Marketing words where plain words would do.', commit: 'message' },
    ],
  };
  const text = formatText(dirty, { color: false });
  assert.match(text, /^slop-check {2}commit message {2}1 line\n\ncommit message\n/);
  assert.match(text, /buzzword/);

  const empty = { ...dirty, addedLines: 0, findings: [], score: 0, label: 'Hand-written', color: 'brightgreen' };
  const emptyText = formatText(empty, { color: false });
  assert.match(emptyText, /^slop-check {2}commit message {2}0 lines\n\nNothing to check\.\n$/);
});

test('gitlab report is one entry per file finding with a stable fingerprint', () => {
  const report = JSON.parse(formatGitlab(RESULT));
  assert.equal(report.length, 3);
  const entry = report.find((item) => item.check_name === 'empty-catch');
  assert.deepEqual(entry.location, { path: 'src/user.js', lines: { begin: 57 } });
  assert.equal(entry.severity, 'major');
  assert.equal(entry.description, 'Error swallowed. Log it, handle it, or let it throw.');
  assert.match(entry.fingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(JSON.parse(formatGitlab(RESULT)), report);
  // A commit-level finding has no file, so it is not part of a code quality report.
  assert.equal(report.find((item) => item.check_name === 'em-dash'), undefined);
  assert.equal(report.find((item) => item.check_name === 'buzzword').severity, 'info');
});

test('only the text report suggests adding the badge (#491)', () => {
  const clean = { ...RESULT, findings: [], score: 0, label: 'Hand-written', color: 'brightgreen' };
  for (const result of [RESULT, clean]) {
    const counts = result.findings.length ? '1 high, 0 medium, 3 low.' : 'No slop found.';
    const textLine = counts + '  Run with --badge to add it to your README.';
    assert.ok(formatText(result, { color: false }).split('\n').includes(textLine));

    const md = formatMarkdown(result);
    assert.ok(md.split('\n').includes(counts));
    assert.doesNotMatch(md, /Run with --badge/);
    assert.ok(md.includes('![slop score]'));
  }
});

test('baseline count survives a shortened Markdown report', () => {
  const md = formatMarkdown({ ...RESULT, baselined: 2, findings: Array(2000).fill(RESULT.findings[0]) });
  assert.match(md, /report cut short/);
  assert.match(md, /Baseline hid 2 findings\./);
  assert.doesNotMatch(md, /Run with --badge/);
  assert.match(md, /2000 high, 0 medium, 0 low\./);
});

test('markdown report matches action summary structure and supports optional marker (#282)', () => {
  const md = formatMarkdown(RESULT, { version: '1.5.0' });
  assert.match(md, /^### Slop score: 7\/100 \(Mostly human\)\n\n```text\n/);
  assert.ok(md.includes('Rules: [`empty-catch`](https://github.com/tisankanj/slop-check/blob/v1.5.0/docs/rules.md#empty-catch)'));
  assert.ok(md.includes('![slop score]'));
  assert.ok(!md.startsWith('<!--'));

  const withMarker = formatMarkdown(RESULT, { marker: '<!-- slop-check -->', docsUrl: 'https://example.com/rules.md' });
  assert.ok(withMarker.startsWith('<!-- slop-check -->\n### Slop score: 7/100'));
  assert.ok(withMarker.includes('[`empty-catch`](https://example.com/rules.md#empty-catch)'));

  const clean = { ...RESULT, findings: [], score: 0, label: 'Hand-written', color: 'brightgreen' };
  const cleanMd = formatMarkdown(clean);
  assert.ok(!cleanMd.includes('Rules:'));
});
