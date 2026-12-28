import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function initRepo(dir, branch = 'main') {
  git(dir, 'init', '-q', '-b', branch);
  // A background Git job can remove its lock file while a test copies the repository.
  git(dir, 'config', 'maintenance.auto', 'false');
  git(dir, 'config', 'gc.auto', '0');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
}

export function makeRepo(t) {
  const dir = makeTempDir(t, 'slop-check-test-');
  initRepo(dir);
  writeFileSync(join(dir, 'clean.js'), 'const a = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'chore: start');
  return dir;
}

export function commitFile(dir, path, content, message = 'feat: change') {
  writeFileSync(join(dir, path), content);
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', message);
}

// A repo on branch `feature` with one high finding (empty catch) in 3 lines.
export function makeDirtyBranch(t) {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'feature');
  commitFile(dir, 'b.js', 'try {\n  run();\n} catch (e) {}\n');
  return dir;
}
