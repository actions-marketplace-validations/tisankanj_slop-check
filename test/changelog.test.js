import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findUnlinked, formatError, readEntries } from '../.github/scripts/changelog.js';

const PULL = { repo: 'tisankanj/slop-check', number: '12', login: 'octo-cat' };
const URL_12 = 'https://github.com/tisankanj/slop-check/pull/12';
const AUTHOR = '[@octo-cat](https://github.com/octo-cat)';
const LINK = `([#12](${URL_12}), ${AUTHOR}).`;
const BEFORE = '## [Unreleased]\n\n### Fixed\n\n- An old entry\n  without a link.\n\n## [1.0.0]\n\n- The first.\n';

const check = (entry) => findUnlinked(BEFORE, BEFORE.replace('- An old', `${entry}\n- An old`), PULL);

for (const [name, entry] of [
  ['on its own line', `- Read Go files\n  ${LINK}`],
  ['on the same line', `- Read Go files ${LINK}`],
  ['wrapped before the author', `- Read Go files ([#12](${URL_12}),\n  ${AUTHOR}).`],
  ['of another pull request', `- Read Go files ${LINK.replaceAll('12', '7')}`],
  ['with two pull requests and authors', `- Read Go files ([#12](${URL_12}) and\n  [#7](https://github.com/tisankanj/slop-check/pull/7), [@a](https://github.com/a) and ${AUTHOR}).`],
  ['before a comment and a space', `- Read Go files ${LINK} <!-- slop-check-ignore --> `],
  ['after a second paragraph', `- Read Go files.\n\n  And more\n  ${LINK}`],
  ['with Windows line ends', `- Read Go files\r\n  ${LINK}\r`],
]) {
  test(`a link ${name} passes`, () => assert.deepEqual(check(entry), []));
}

test('an entry without the full link gets the text to paste, and that text passes', () => {
  const expected = `- Read Go files\n  ${LINK}`;
  for (const entry of [
    '- Read Go files',
    '- Read Go files.',
    `- Read Go files ([#12](${URL_12})).`,
    '- Read Go files\n  ([#9](https://github.com/tisankanj/slop-check/issues/9)).',
    `- Read Go files ([#12](${URL_12}),\n  [@octo-cat](https://github.com/other)).`,
  ]) {
    assert.deepEqual(check(entry), [{ line: 5, expected }], entry);
  }
  assert.deepEqual(check(expected), []);
});

test('the text to paste keeps words in brackets, loose lines and comments', () => {
  assert.equal(check('- Read [Go](x) (all)\nfiles. <!-- a -->')[0].expected, `- Read [Go](x) (all)\nfiles\n  ${LINK} <!-- a -->`);
  assert.equal(check('* Read Go files')[0].expected, `* Read Go files\n  ${LINK}`);
});

test('old entries and released versions are left alone', () => {
  assert.deepEqual(findUnlinked(BEFORE, BEFORE, PULL), []);
  assert.deepEqual(findUnlinked(BEFORE, BEFORE.replace('- The first.', '- The very first.'), PULL), []);
  assert.deepEqual(findUnlinked(BEFORE, BEFORE.replace('### Fixed', '## [1.1.0]\n\n### Fixed'), PULL), []);
});

test('entry text cannot start a workflow command', () => {
  const message = formatError(check('- Read\n  ::set-output name=a::100%')[0]);
  assert.equal(message.split('\n').length, 1);
  assert.match(message, /%0A {2}::set-output name=a::100%25/);
});

test('the heading of the real changelog is known', () => {
  const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  assert.match(changelog, /^## \[Unreleased\]/m);
  assert.deepEqual(readEntries('## [Unreleased]\n- a\n').map((entry) => entry.text), ['- a']);
});
