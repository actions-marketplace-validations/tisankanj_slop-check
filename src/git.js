// Everything slop-check asks git: where the repo is, what the base is, what changed.

import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';

const BASE_CANDIDATES = ['origin/main', 'origin/master', 'main', 'master'];
const MAX_FILE_BYTES = 1024 * 1024;
// The most file text one git call returns, so a very large change does not fill the memory.
const MAX_BATCH_BYTES = 64 * 1024 * 1024;
// The most text one Git call may print.
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
// Room for the line `cat-file` prints ahead of a file.
export const MAX_READ_BYTES = MAX_OUTPUT_BYTES - 1024;

// A fixed limit, or a low diff.renameLimit turns moved files into new ones. It is the limit Git uses
// for merges. With no limit, a change that moves tens of thousands of files takes minutes.
const RENAME_OPTIONS = ['--find-renames', '-l7000'];
// The exact diff format slop-check parses, whatever the user's git config says.
const DIFF_OPTIONS = [
  '--unified=0', '--no-color', '--no-ext-diff', '--no-textconv', ...RENAME_OPTIONS,
  '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/',
];
const SHALLOW_HINT = 'this is a shallow clone, so the base commit is missing. Use actions/checkout with fetch-depth: 0, or run git fetch --unshallow.';

export class SlopCheckError extends Error {}

export function git(args, cwd, input, encoding = 'utf8') {
  try {
    return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd,
      encoding,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      // Node encodes a string with `encoding`, and 'buffer' is no text encoding.
      input: input === undefined ? undefined : Buffer.from(input),
      maxBuffer: MAX_OUTPUT_BYTES,
    });
  } catch (error) {
    const stderr = String(error.stderr ?? '').trim();
    if (stderr.includes('not a git repository')) {
      throw new SlopCheckError('not inside a git repository');
    }
    // Git that never ran, for example because it is not installed, has no stderr. Its error code
    // says why, and only then is the message safe to print: it does not hold the command line.
    const detail = (stderr || (error.code ? error.message : '')).split('\n')[0];
    const message = detail ? `: ${detail}` : '';
    const command = args.find((arg) => !arg.startsWith('-'));
    throw new SlopCheckError(`git ${command} failed${message}`, { cause: error });
  }
}

export function refExists(cwd, ref) {
  try {
    git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd);
    return true;
  } catch {
    // rev-parse exits non-zero for a missing ref; that is the answer, not an error.
    return false;
  }
}

// The paths Git attributes mark as generated or vendored, each with the attribute.
export function linguistIgnoredPaths(root, paths, revision) {
  const skipped = new Map();
  if (!paths.length) return skipped;
  const from = revision === ':0' ? ['--cached'] : revision ? [`--source=${revision}`] : [];
  let fields;
  try {
    fields = git(['check-attr', ...from, '-z', '--stdin', 'linguist-generated', 'linguist-vendored'],
      root, paths.join('\0') + '\0').split('\0');
  } catch (error) {
    // Older Git cannot read attributes from a commit revision. Check the files rather than trust a different snapshot.
    if (revision && revision !== ':0' && error.cause?.status === 129) return skipped;
    throw error;
  }
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (fields[i + 2] === 'set' || fields[i + 2] === 'true') skipped.set(fields[i], fields[i + 1]);
  }
  return skipped;
}

export function parseRange(ref) {
  if (!ref || !ref.includes('..')) {
    return null;
  }
  const separator = ref.includes('...') ? '...' : '..';
  const index = ref.indexOf(separator);
  const base = ref.slice(0, index);
  const head = ref.slice(index + separator.length);
  if (!base || !head || base.includes('..') || head.includes('..') || head.startsWith('.')) {
    throw new SlopCheckError(`invalid range "${ref}". Use <base>..<head> or <base>...<head>.`);
  }
  return { base, head, raw: ref };
}

export function findRepoRoot(cwd) {
  return git(['rev-parse', '--show-toplevel'], cwd).trim();
}

export function requireCommits(cwd) {
  if (!refExists(cwd, 'HEAD')) {
    throw new SlopCheckError('this repository has no commits yet');
  }
}

// The commit a branch, a tag or `HEAD` points at. `git diff main docs` fails when `docs` is a
// folder too, and a commit id cannot be mistaken for a path.
export function commitSha(cwd, ref) {
  return git(['rev-parse', '--verify', `${ref}^{commit}`], cwd).trim();
}

export function commitExists(cwd, sha) {
  return refExists(cwd, sha);
}

// True when `ancestor` is HEAD or in its history. A commit this clone does not have is not an ancestor.
export function headContains(cwd, ancestor) {
  if (!refExists(cwd, ancestor)) {
    return false;
  }
  try {
    git(['merge-base', '--is-ancestor', ancestor, 'HEAD'], cwd);
    return true;
  } catch {
    // merge-base exits 1 when it is not an ancestor; that is the answer, not an error.
    return false;
  }
}

export function isShallowRepository(cwd) {
  return git(['rev-parse', '--is-shallow-repository'], cwd).trim() === 'true';
}

// merge-base fails in a shallow clone when history stops before the fork point.
function mergeBase(cwd, ref, head = 'HEAD') {
  try {
    return git(['merge-base', head, ref], cwd).trim();
  } catch (error) {
    if (isShallowRepository(cwd)) {
      throw new SlopCheckError(SHALLOW_HINT);
    }
    if (error.cause?.status === 1 && !String(error.cause.stderr ?? '').trim()) {
      throw new SlopCheckError(`${head} and "${ref}" share no history. Choose another base or use --all.`);
    }
    throw error;
  }
}

export function defaultBaseRef(cwd) {
  try {
    const originHead = git(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], cwd).trim();
    if (refExists(cwd, originHead)) {
      return originHead.replace('refs/remotes/', '');
    }
  } catch {
    // No origin/HEAD is normal for local-only repos.
  }
  for (const candidate of BASE_CANDIDATES) {
    if (refExists(cwd, candidate)) {
      return candidate;
    }
  }
  return null;
}

// Returns { sha, name } for the merge base, or null when `head` is the base itself.
export function findBase(cwd, ref, head = 'HEAD') {
  const name = ref || defaultBaseRef(cwd);
  if (!name) {
    return null;
  }
  if (!refExists(cwd, name)) {
    throw new SlopCheckError(`unknown base "${name}"`);
  }
  if (head !== 'HEAD' && !refExists(cwd, head)) {
    throw new SlopCheckError(`unknown target "${head}"`);
  }
  const sha = mergeBase(cwd, name, head);
  if (sha === commitSha(cwd, head)) {
    return null;
  }
  return { sha, name };
}

export function findBaseFromSha(cwd, baseSha, headSha) {
  if (!refExists(cwd, baseSha)) {
    throw new SlopCheckError(
      `base commit ${baseSha.slice(0, 7)} is not in this clone. Use actions/checkout with fetch-depth: 0.`,
    );
  }
  if (typeof headSha === 'string' && /^[0-9a-f]{40,64}$/i.test(headSha)) {
    const parents = git(['rev-list', '--parents', '-n', '1', 'HEAD'], cwd).trim().split(/\s+/);
    if (parents.length >= 3 && parents[2] === headSha.toLowerCase()) {
      return { sha: parents[1], name: parents[1].slice(0, 7) };
    }
  }
  const sha = mergeBase(cwd, baseSha);
  return { sha, name: baseSha.slice(0, 7) };
}

export function getDiffText(cwd, options) {
  if (options.mode === 'staged') {
    return git(['diff', '--cached', ...DIFF_OPTIONS], cwd);
  }
  if (options.head && !options.base) {
    return '';
  }
  const target = options.head || 'HEAD';
  if (options.head) {
    // A `binary` or `-diff` mark hides a file from the diff, so the marks come from the range too.
    try {
      return git([`--attr-source=${target}`, 'diff', options.base, target, ...DIFF_OPTIONS], cwd);
    } catch (error) {
      // Git older than 2.41 only reads the marks in the working tree.
      if (error.cause?.status !== 129) throw error;
    }
  }
  // With one revision git compares it with the files on disk, with two it compares commits.
  const revisions = options.committedOnly || options.head ? [options.base || target, target] : [options.base || 'HEAD'];
  return git(['diff', ...revisions, ...DIFF_OPTIONS], cwd);
}

export function changedPaths(cwd, base, head = 'HEAD') {
  return git(['diff', '--name-only', '--no-renames', '-z', base, head], cwd).split('\0').filter(Boolean);
}

export function getCommits(cwd, base, head = 'HEAD') {
  if (!base) {
    return [];
  }
  const output = git(['log', '--no-show-signature', '--no-merges', '--format=%H%x00%B%x1e', `${base}..${head}`], cwd);
  const commits = [];
  for (const entry of output.split('\x1e')) {
    const [sha, message] = entry.trim().split('\x00');
    if (sha) {
      commits.push({ sha, message: (message || '').trim() });
    }
  }
  return commits;
}

const AUTO_COMMENT_CHARS = '#;@!$%^&|:';
const SCISSORS_BODY = /^ -+ >8 -+[ \t]*$/;
const GIT_COMMENT_HINT = /^([#;@!$%^&|:]) (?:Please enter the commit message|On branch |HEAD detached |Changes to be committed:|Changes not staged|Untracked files:|Conflicts:|All conflicts fixed|You are currently |Interactive rebase |Initial commit|No changes)/;

// Git treats core.commentChar and core.commentString as aliases where the last
// matching entry across config files wins.
export function getCommentPrefix(cwd) {
  let raw;
  try {
    raw = git(['config', '--get-regexp', '--null', '^core\\.comment(char|string)$'], cwd);
  } catch {
    // Unset exits 1; outside a repo or without config, Git defaults to `#`.
    return '#';
  }
  const entries = raw.split('\0').filter(Boolean);
  const last = entries[entries.length - 1];
  const nl = last ? last.indexOf('\n') : -1;
  const value = nl === -1 ? '' : last.slice(nl + 1).replace(/\r$/, '');
  return value === '' ? '#' : value;
}

// Under core.commentChar=auto, Git picks a character from AUTO_COMMENT_CHARS
// that did not start any message line before appending its comment block.
function resolveAutoCommentPrefix(lines) {
  for (const line of lines) {
    if (line.length > 1 && AUTO_COMMENT_CHARS.includes(line[0]) && SCISSORS_BODY.test(line.slice(1))) {
      return line[0];
    }
  }
  for (const line of lines) {
    const match = GIT_COMMENT_HINT.exec(line);
    if (match) {
      return match[1];
    }
  }
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (line.trim() === '') {
      continue;
    }
    if (AUTO_COMMENT_CHARS.includes(line[0]) && (line.length === 1 || line[1] === ' ' || line[1] === '\t')) {
      return line[0];
    }
    break;
  }
  return '#';
}

// Drops the comment lines git adds to COMMIT_EDITMSG (respecting core.commentChar
// and core.commentString), and everything below a `git commit -v` scissors line.
export function stripCommitComments(text, commentPrefix = '#') {
  const lines = text.replace(/^\uFEFF/, '').split('\n').map((line) => line.replace(/\r$/, ''));
  let prefix = commentPrefix || '#';
  if (prefix === 'auto') {
    prefix = resolveAutoCommentPrefix(lines);
  }
  const kept = [];
  for (const line of lines) {
    if (line.startsWith(prefix) && SCISSORS_BODY.test(line.slice(prefix.length))) {
      break;
    }
    if (line.startsWith(prefix)) {
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

export function readCommitMessage(filePath, label = filePath, commentPrefix = '#') {
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new SlopCheckError(`could not read commit message file "${label}": ${error.message}`);
  }
  return stripCommitComments(raw, commentPrefix);
}

// The paths every commit in `base..head` changed, for a `--path` filter to skip a commit that
// touches nothing it selects. One git call for the branch, NUL-delimited so a quoted name stays
// whole, and without rename detection so the old side of a rename counts too.
export function getCommitFiles(cwd, base, head = 'HEAD') {
  const output = git(['log', '--no-show-signature', '--no-merges', '--no-renames', '--name-only', '-z', '--format=%x1e%H', `${base}..${head}`], cwd);
  const filesBySha = new Map();
  for (const entry of output.split('\x1e')) {
    const end = entry.indexOf('\0');
    if (end === -1) {
      continue;
    }
    // After the hash comes one newline, then the paths.
    const paths = entry.slice(end + 1).replace(/^\n/, '').split('\0').filter(Boolean);
    filesBySha.set(entry.slice(0, end), paths);
  }
  return filesBySha;
}

function isBinary(buffer) {
  return buffer.subarray(0, 8000).includes(0);
}

function toLines(buffer) {
  return buffer.toString('utf8').split('\n').map((line, index) => ({ number: index + 1, text: line.replace(/\r$/, '') }));
}

// Reads a whole file from disk, or null when there is nothing to read. A file that exists but
// cannot be read is an error, so `--all` never leaves it out of the score without a word.
export function readSourceLines(cwd, path) {
  const fullPath = join(cwd, path);
  let stats;
  try {
    stats = lstatSync(fullPath);
  } catch {
    // Tracked but deleted in the working tree: nothing to read.
    return null;
  }
  if (!stats.isFile() || stats.size > MAX_FILE_BYTES) {
    return null;
  }
  const buffer = readFileSync(fullPath);
  return isBinary(buffer) ? null : toLines(buffer);
}

// `cat-file` reads one name per line. A file name can hold a line break too, and then the id of
// the file is the only name that works.
function objectNames(cwd, revision, paths) {
  return paths.map((path) => {
    const name = `${revision}:${path}`;
    if (!path.includes('\n')) return name;
    try {
      return git(['rev-parse', '--verify', '--quiet', name], cwd).trim();
    } catch {
      return 'missing';
    }
  });
}

// The size of each object, or null for a name that is missing or is not a file.
function objectSizes(cwd, names) {
  const rows = git(['cat-file', '--batch-check=%(objecttype) %(objectsize)'], cwd, `${names.join('\n')}\n`).split('\n');
  return names.map((name, index) => {
    const match = /^blob (\d+)$/.exec(rows[index]);
    return match ? Number(match[1]) : null;
  });
}

// Reads the copies of many files in one revision (`HEAD`, or `:0` for the staged copy), because a git
// process per file took seconds on a large change (#465). A file that is missing there, is binary or
// is over the limit is not in the result. `read` turns the lines of one file into what the caller
// keeps, so the text of a large file can go before the next one is read.
export function readFilesAtRevision(cwd, revision, paths, { maxBytes = MAX_FILE_BYTES, stats = { skippedLarge: 0 }, read = (path, lines) => lines } = {}) {
  const files = new Map();
  if (paths.length === 0) return files;
  const names = objectNames(cwd, revision, paths);
  const sizes = objectSizes(cwd, names);
  stats.skippedLarge += sizes.filter((size) => size > maxBytes).length;
  const wanted = paths.map((path, index) => ({ path, name: names[index], size: sizes[index] }))
    .filter(({ size }) => size !== null && size <= maxBytes);
  let start = 0;
  while (start < wanted.length) {
    let end = start;
    let bytes = 0;
    while (end < wanted.length && (end === start || bytes + wanted[end].size <= MAX_BATCH_BYTES)) {
      bytes += wanted[end].size;
      end += 1;
    }
    const batch = wanted.slice(start, end);
    const output = git(['cat-file', '--batch'], cwd, `${batch.map(({ name }) => name).join('\n')}\n`, 'buffer');
    let offset = 0;
    for (const { path, size } of batch) {
      // Each file is a line with its id, type and size, then the text and a line break.
      const from = output.indexOf('\n', offset) + 1;
      const text = output.subarray(from, from + size);
      if (!isBinary(text)) files.set(path, read(path, toLines(text)));
      offset = from + size + 1;
    }
    start = end;
  }
  return files;
}

// The files a branch added or changed, each with the path it had at the base (null for a new file).
export function getBranchPaths(cwd, base, revision) {
  const revisions = revision ? [base || revision, revision] : [base || 'HEAD'];
  const fields = git(['diff', ...revisions, '--name-status', ...RENAME_OPTIONS, '--diff-filter=AMR', '-z'], cwd).split('\0');
  const files = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const status = fields[i][0];
    const basePath = status === 'A' ? null : fields[i + 1];
    if (status === 'R') i += 1;
    files.push({ path: fields[i + 1], basePath });
  }
  return files;
}

// A whole-file check also needs staged paths whose diff only removed lines.
export function getStagedPaths(cwd) {
  return git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], cwd).split('\0').filter(Boolean);
}

// A tracked file is never ignored, also when a pattern in `.gitignore` matches it.
export function isGitIgnored(cwd, path) {
  try {
    git(['check-ignore', '-q', '--', path], cwd);
    return true;
  } catch {
    return false;
  }
}

export function isOverSizeLimit(cwd, path) {
  try {
    const stats = lstatSync(join(cwd, path));
    return stats.isFile() && stats.size > MAX_FILE_BYTES;
  } catch {
    return false;
  }
}

// Reads tracked files from disk as if every line were added. `keep` filters paths first.
export function getAllFiles(cwd, keep, stats = { skippedLarge: 0 }) {
  const paths = new Set(git(['ls-files', '-z'], cwd).split('\0').filter(Boolean));
  const files = [];
  for (const path of paths) {
    if (!keep(path)) {
      continue;
    }
    const lines = readSourceLines(cwd, path);
    if (lines) {
      files.push({ path, lines });
    } else if (isOverSizeLimit(cwd, path)) {
      stats.skippedLarge += 1;
    } else if (!existsSync(join(cwd, path))) {
      // Deleted without a commit, or left out by a sparse checkout.
      stats.missing = (stats.missing || 0) + 1;
    }
  }
  return files;
}

// Untracked files git does not ignore, so a file an agent just wrote is still checked (#11).
export function getUntrackedFiles(cwd, keep, stats = { skippedLarge: 0 }) {
  const paths = git(['ls-files', '--others', '--exclude-standard', '-z'], cwd).split('\0').filter(Boolean);
  const files = [];
  for (const path of paths) {
    if (!keep(path)) {
      continue;
    }
    // A file the working tree lost between the listing and the read is skipped, not
    // reported as unreadable.
    const lines = readSourceLines(cwd, path);
    if (lines) {
      files.push({ path, lines });
    } else if (isOverSizeLimit(cwd, path)) {
      stats.skippedLarge += 1;
    }
  }
  return files;
}

export function readFirstLine(cwd, path) {
  let fd;
  try {
    fd = openSync(join(cwd, path), 'r');
    const buf = Buffer.alloc(256);
    const bytes = readSync(fd, buf, 0, buf.length, 0);
    if (bytes === 0) return '';
    const slice = buf.subarray(0, bytes);
    if (slice.includes(0)) return '';
    return slice.toString('utf8').split(/\r?\n/, 1)[0];
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors on a read-only descriptor.
      }
    }
  }
}

export function readFirstLineAtRevision(cwd, revision, path) {
  try {
    const out = execFileSync('git', ['-c', 'core.quotePath=false', 'show', `${revision}:${path}`], {
      cwd,
      encoding: 'buffer',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: MAX_FILE_BYTES,
    });
    const slice = out.subarray(0, 256);
    if (slice.includes(0)) return '';
    return slice.toString('utf8').split(/\r?\n/, 1)[0];
  } catch {
    return '';
  }
}
