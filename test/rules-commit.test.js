import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES } from '../src/rules.js';
import { checkCommit } from '../src/check.js';

const EM_DASH = String.fromCharCode(0x2014);
const DEFAULT_RULES = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));
const ALL_RULES = new Set(RULES.map((rule) => rule.id));
const SHA = 'abc1234def5678abc1234def5678abc1234def5';

function ruleIds(message, enabled) {
  return checkCommit({ sha: SHA, message }, enabled).map((finding) => finding.rule);
}

test('flags em dashes (when on) and buzzwords in commit messages', () => {
  assert.deepEqual(ruleIds(`feat: add cache ${EM_DASH} faster reads`, ALL_RULES), ['em-dash']);
  assert.deepEqual(ruleIds(`feat: add cache ${EM_DASH} faster reads`, DEFAULT_RULES), []);
  assert.deepEqual(ruleIds('feat: supercharge retries', DEFAULT_RULES), ['buzzword']);
});

test('skips the subject copied by git but checks the rest of the message', () => {
  for (const subject of [
    'Revert "feat: supercharge the cache"',
    'Revert "rename "supercharge" in help text"',
    'Reapply "feat: supercharge the cache"',
    'fixup! feat: supercharge the cache',
    'squash! feat: supercharge the cache',
    'amend! feat: supercharge the cache',
  ]) {
    assert.deepEqual(ruleIds(subject, DEFAULT_RULES), [], subject);
    assert.deepEqual(ruleIds(subject + '\n\nsupercharge retries', DEFAULT_RULES), ['buzzword'], subject);
  }
  assert.deepEqual(ruleIds('revert the supercharge flag', DEFAULT_RULES), ['buzzword']);
  assert.deepEqual(ruleIds('Revert "supercharge the cache" after testing', DEFAULT_RULES), []);
  assert.deepEqual(ruleIds('Revert "cache" to supercharge retries', DEFAULT_RULES), ['buzzword']);
  assert.deepEqual(ruleIds('fix: cache\n\nfixup! supercharge retries', DEFAULT_RULES), ['buzzword']);
});

test('skips quoted lines and nested release notes but keeps author text and trailers', () => {
  const message = [
    'fix: update cache',
    '',
    '> supercharge retries',
    '<blockquote cite="release">',
    'supercharge retries',
    '<blockquote>supercharge the cache</blockquote>',
    'supercharge the cache',
    '</blockquote> supercharge retries',
    '',
    'Co-Authored-By: Claude <noreply@anthropic.com>',
  ].join('\n');
  assert.deepEqual(ruleIds(message, ALL_RULES), ['buzzword', 'ai-attribution']);
  assert.deepEqual(ruleIds('supercharge retries <blockquote>quoted</blockquote>', DEFAULT_RULES), ['buzzword']);
});

test('a blockquote tag that is only named hides nothing below it', () => {
  const trailer = 'Co-Authored-By: Claude <noreply@anthropic.com>';
  assert.deepEqual(ruleIds(`fix: style <blockquote> tags\n\nsupercharge retries\n\n${trailer}`, ALL_RULES), ['buzzword', 'ai-attribution']);
  assert.deepEqual(ruleIds('fix: a\n\n<blockquote>\n<blockquote>supercharge</blockquote>\nsupercharge retries', DEFAULT_RULES), ['buzzword']);
  assert.deepEqual(ruleIds('fix: a\n\n</blockquote>\nsupercharge retries', DEFAULT_RULES), ['buzzword']);
});

test('commit findings carry the short sha', () => {
  const findings = checkCommit({ sha: SHA, message: 'feat: supercharge retries' }, DEFAULT_RULES);
  assert.deepEqual(findings, [
    { rule: 'buzzword', weight: 1, message: 'Marketing words where plain words would do.', commit: 'abc1234' },
  ]);
});

test('chat-reply-commit flags pasted replies on the subject and body lines', () => {
  const message = 'Certainly! Here is the commit message:\nfix: keep the cart\nI hope this helps!';
  assert.deepEqual(ruleIds(message, DEFAULT_RULES), ['chat-reply-commit', 'chat-reply-commit']);
  for (const line of [
    'Here is the commit message:',
    'Here is the commit message',
    "Here's a commit message for this change:",
    '  Here’s the updated code:',
    'Let me know if you would like me to add tests.',
    'As an AI language model, I cannot run the tests.',
  ]) {
    assert.deepEqual(ruleIds(line, DEFAULT_RULES), ['chat-reply-commit'], line);
  }
});

test('chat-reply-commit leaves ordinary prose and quoted replies alone', () => {
  for (const line of [
    'Let me explain why this is needed.',
    'I have added a regression test.',
    'Here is the commit history.',
    'Here is the commit message parser.',
    'The error says: Here is the commit message:',
    '> Certainly! Here is the commit message:',
    'fixup! I hope this helps!',
  ]) {
    assert.deepEqual(ruleIds(line, DEFAULT_RULES), [], line);
  }
});

test('ai-attribution is off by default', () => {
  const message = 'feat: add cache\n\nCo-Authored-By: Claude <noreply@anthropic.com>';
  assert.deepEqual(ruleIds(message, DEFAULT_RULES), []);
});

test('ai-attribution flags tool credit when enabled', () => {
  for (const trailer of [
    'Co-Authored-By: Claude <noreply@anthropic.com>',
    'Co-Authored-By: Claude Sonnet <noreply@anthropic.com>',
    'Co-authored-by: Copilot <175728472+Copilot@users.noreply.github.com>',
    'Co-authored-by: Cursor <cursoragent@cursor.com>',
    'Co-authored-by: devin-ai-integration[bot] <devin-ai-integration[bot]@users.noreply.github.com>',
    'Co-authored-by: claude[bot] <41898282+claude[bot]@users.noreply.github.com>',
    'Co-authored-by: Copilot Autofix powered by AI <62310815+github-advanced-security[bot]@users.noreply.github.com>',
    'Co-authored-by: Claude Sonnet 4.5 (1M context) <x@example.com>',
    'Co-authored-by: devin-ai-integration <devin@example.com>',
    'Co-authored-by: cursor[bot] <206951365+cursor[bot]@users.noreply.github.com>',
    'Co-authored-by: gemini-code-assist[bot] <gemini-code-assist[bot]@users.noreply.github.com>',
    'Co-authored-by: chatgpt-codex-connector[bot] <chatgpt-codex-connector[bot]@users.noreply.github.com>',
    'Co-authored-by: Claude Opus 4.5 <claude@users.noreply.github.com>',
    'Co-authored-by: Gemini 2.5 Pro <noreply@google.com>',
    'Co-authored-by: OpenAI Codex <codex@openai.com>',
    'Co-authored-by: Claude',
  ]) {
    assert.deepEqual(ruleIds(`feat: a\n\n${trailer}`, ALL_RULES), ['ai-attribution'], trailer);
  }
  assert.deepEqual(ruleIds('feat: a\n\nGenerated with [Claude Code](https://claude.com/claude-code)', ALL_RULES), ['ai-attribution']);
});

test('ai-attribution leaves human co-authors alone', () => {
  for (const trailer of [
    'Co-authored-by: Kapishan Yogarasa <240426761+kapishan-2005@users.noreply.github.com>',
    'Co-authored-by: Devin Moreno <devin.moreno@example.com>',
    'Co-authored-by: Claude Martin <claude.martin@example.fr>',
    'Co-authored-by: Ana Silva <ana@cursor.example>',
    'Co-authored-by: Jane Doe <jane@anthropic.com>',
    'Co-authored-by: Priya Shah <priya@cursor.com>',
    'Co-authored-by: Devin <devin@example.com>',
  ]) {
    assert.deepEqual(ruleIds(`feat: a\n\n${trailer}`, ALL_RULES), [], trailer);
  }
});

test('chat-citation runs on commit messages', () => {
  assert.deepEqual(ruleIds('fix: keep retries capped 【4†source】', DEFAULT_RULES), ['chat-citation']);
  assert.deepEqual(ruleIds('fix: keep retries capped', DEFAULT_RULES), []);
});

test('code rules do not run on commit messages', () => {
  assert.deepEqual(ruleIds('fix: remove debugger; and console.log("debug", x)', DEFAULT_RULES), []);
});
