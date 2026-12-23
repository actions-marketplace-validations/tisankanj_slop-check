import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatSarif } from '../src/report.js';
import { makeDirtyBranch } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/slop-check.js', import.meta.url));

test('formatSarif builds valid SARIF 2.1.0 with severity mapping and skips commit findings', () => {
  const sarif = JSON.parse(
    formatSarif(
      {
        findings: [
          { file: 'src/a.js', line: 12, rule: 'empty-catch', weight: 5, message: 'Empty catch block' },
          { file: 'src/a.js', line: 20, rule: 'debug-leftover', weight: 3, message: 'Debug log' },
          { file: 'src/b.js', line: 4, rule: 'buzzword', weight: 1, message: 'Buzzword' },
          { commit: 'abc1234', rule: 'ai-attribution', weight: 5, message: 'AI credit in commit' },
        ],
      },
      { version: '1.4.0' },
    ),
  );

  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.$schema, 'https://json.schemastore.org/sarif-2.1.0.json');
  assert.equal(sarif.runs.length, 1);
  assert.equal(sarif.runs[0].tool.driver.name, 'slop-check');
  assert.equal(sarif.runs[0].tool.driver.version, '1.4.0');
  assert.equal(sarif.runs[0].tool.driver.rules.length, 3);
  assert.equal(sarif.runs[0].results.length, 3);

  assert.deepEqual(
    sarif.runs[0].results.map((r) => [r.ruleId, r.level, r.locations[0].physicalLocation.artifactLocation.uri, r.locations[0].physicalLocation.region.startLine]),
    [
      ['empty-catch', 'error', 'src/a.js', 12],
      ['debug-leftover', 'warning', 'src/a.js', 20],
      ['buzzword', 'note', 'src/b.js', 4],
    ],
  );
});

test('CLI --format sarif prints valid SARIF 2.1.0', (t) => {
  const dir = makeDirtyBranch(t);
  const res = spawnSync(process.execPath, [BIN, '--all', '--format', 'sarif'], { cwd: dir, encoding: 'utf8' });
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.version, '2.1.0');
  assert.equal(parsed.runs[0].tool.driver.name, 'slop-check');
  assert.ok(parsed.runs[0].results.length > 0);
});

test('formatSarif encodes the file path in the uri', () => {
  const sarif = JSON.parse(formatSarif({
    findings: [{ file: 'src/my file#2.js', line: 3, rule: 'empty-catch', weight: 5, message: 'Empty catch block' }],
  }));
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, 'src/my%20file%232.js');
});

test('formatSarif uses canonical rule metadata and version-tagged helpUri (#250)', () => {
  const sarif = JSON.parse(formatSarif(
    {
      findings: [
        { file: 'README.md', line: 2, rule: 'placeholder-value', weight: 2, message: 'Example value left in docs.' },
      ],
    },
    { version: '1.6.0' },
  ));
  const rule = sarif.runs[0].tool.driver.rules[0];
  assert.equal(rule.id, 'placeholder-value');
  assert.notEqual(rule.shortDescription.text, 'Example value left in docs.');
  assert.equal(rule.helpUri, 'https://github.com/tisankanj/slop-check/blob/v1.6.0/docs/rules.md#placeholder-value');
});

test('a SARIF rule entry does not depend on the order of the findings (#250)', () => {
  const docs = { file: 'README.md', line: 2, rule: 'placeholder-value', weight: 2, message: 'Template blank left in the docs.' };
  const code = { file: 'app.js', line: 1, rule: 'placeholder-value', weight: 2, message: 'Placeholder value left in real code.' };
  const read = (findings) => JSON.parse(formatSarif({ findings }, { version: '1.6.0' })).runs[0];
  assert.deepEqual(read([docs, code]).tool.driver.rules, read([code, docs]).tool.driver.rules);
  assert.deepEqual(read([docs, code]).results.map((result) => result.message.text), [docs.message, code.message]);
});
