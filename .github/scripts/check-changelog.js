// Used by .github/workflows/ci.yml on a pull request. HEAD is the merge commit, so its first
// parent is the base branch.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { findUnlinked, formatError } from './changelog.js';

const before = execFileSync('git', ['show', 'HEAD^1:CHANGELOG.md'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const after = readFileSync('CHANGELOG.md', 'utf8');
const unlinked = findUnlinked(before, after, {
  repo: process.env.REPO,
  number: process.env.NUMBER,
  login: process.env.LOGIN,
});

for (const entry of unlinked) {
  console.log(formatError(entry));
}
if (unlinked.length > 0) {
  process.exitCode = 1;
} else {
  console.log('Every new changelog entry links its pull request.');
}
