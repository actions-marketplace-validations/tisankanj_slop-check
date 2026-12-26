// GitHub Action entry: runs the check on a pull request, writes the job summary,
// and keeps one PR comment up to date with the score.

import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, constants, lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, normalize, relative, resolve, sep } from 'node:path';
import { loadConfig } from './config.js';
import { commitExists, findRepoRoot, headContains, isShallowRepository, SlopCheckError } from './git.js';
import { formatMarkdown, formatSarif, formatText } from './report.js';
import { runCheck } from './run.js';

const MARKER = '<!-- slop-check -->';
const REPO_URL = 'https://github.com/tisankanj/slop-check';
const ZERO_SHA = '0'.repeat(40);
// GitHub shows 10 annotations per level per step. Reserve two errors for max-score and fail-on.
const ANNOTATION_LIMITS = { high: 8, medium: 10, low: 10 };
const ANNOTATION_COMMANDS = { high: 'error', medium: 'warning', low: 'notice' };
const API_TIMEOUT_MS = 10000;

function parseBooleanInput(raw) {
  const normalized = (raw || '').trim().toLowerCase();
  if (normalized === '' || normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  return null;
}

// `diff` (the default) or `all`. Any other value is a mistake in the workflow, so it
// returns null and the job fails instead of quietly checking the diff.
function parseScopeInput(raw) {
  const normalized = (raw || '').trim().toLowerCase();
  if (normalized === '' || normalized === 'diff') {
    return 'diff';
  }
  return normalized === 'all' ? 'all' : null;
}

function severity(finding) {
  return finding.weight >= 5 ? 'high' : finding.weight >= 3 ? 'medium' : 'low';
}

// The worst finding in the run, or null when nothing was flagged.
function worstSeverity(findings) {
  let worst = null;
  const ranks = { low: 1, medium: 2, high: 3 };
  for (const finding of findings) {
    const level = severity(finding);
    if (worst === null || ranks[level] > ranks[worst]) {
      worst = level;
    }
  }
  return worst;
}

function readInputs(env) {
  const comment = (env.INPUT_COMMENT || '').trim().toLowerCase();
  const maxScoreText = (env['INPUT_MAX-SCORE'] || '').trim();
  return {
    // Number('0x1e') is 30 and Number('1e1') is 10, so only digits count. An
    // empty input leaves the choice of limit to the project configuration.
    maxScore: maxScoreText === '' ? null : (/^\d+$/.test(maxScoreText) ? Number(maxScoreText) : NaN),
    failOn: (env['INPUT_FAIL-ON'] || '').trim().toLowerCase() || null,
    comment: comment === 'on-findings' ? comment : parseBooleanInput(comment),
    annotations: parseBooleanInput(env.INPUT_ANNOTATIONS),
    workingDirectory: (env['INPUT_WORKING-DIRECTORY'] || '').trim(),
    baseline: (env.INPUT_BASELINE || '').trim(),
    sarifFile: (env['INPUT_SARIF-FILE'] || '').trim(),
    paths: (env.INPUT_PATHS || '')
      .split(/[\n,]/)
      .map((value) => value.trim())
      .filter(Boolean),
    // `scope: all` checks every tracked file, for a schedule or workflow_dispatch run where
    // there is no diff to read (#91).
    scope: parseScopeInput(env.INPUT_SCOPE),
    token: env['INPUT_GITHUB-TOKEN'] || '',
  };
}

function readEvent(env) {
  if (!env.GITHUB_EVENT_PATH) {
    return {};
  }
  return JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
}

// pull_request_target runs from the base branch, and actions/checkout checks that branch out
// by default. Checking it would find no changes and report a clean PR, so the job stops unless
// HEAD is the PR head or a merge commit that contains it.
function requirePullRequestHead(eventName, event, root) {
  if (eventName !== 'pull_request_target' || !event.pull_request) {
    return;
  }
  const headSha = event.pull_request.head?.sha;
  if (typeof headSha === 'string' && /^[0-9a-f]{40,64}$/i.test(headSha) && headContains(root, headSha)) {
    return;
  }
  throw new SlopCheckError(
    'under pull_request_target, HEAD is not the pull request head commit or a merge that contains it, '
    + 'so the pull request would not be checked. '
    + 'Give actions/checkout ref: ${{ github.event.pull_request.head.sha }} and fetch-depth: 0. '
    + 'slop-check only reads files and never runs the pull request code.',
  );
}

function validDefaultBranch(event) {
  const defaultBranch = event.repository?.default_branch;
  return typeof defaultBranch === 'string' && defaultBranch.length > 0 && !defaultBranch.startsWith('-')
    ? defaultBranch
    : null;
}

function isNonDefaultBranchPush(eventName, event) {
  const defaultBranch = validDefaultBranch(event);
  return eventName === 'push'
    && typeof event.ref === 'string'
    && event.ref.startsWith('refs/heads/')
    && defaultBranch !== null
    && event.ref !== `refs/heads/${defaultBranch}`;
}

function usesDefaultBranchBase(eventName, event) {
  return isNonDefaultBranchPush(eventName, event)
    || (eventName === 'workflow_dispatch' && validDefaultBranch(event) !== null);
}

function findDefaultBranchRef(root, defaultBranch) {
  for (const candidate of [`origin/${defaultBranch}`, defaultBranch]) {
    if (commitExists(root, candidate)) {
      return candidate;
    }
  }
  return null;
}

function pickBase(eventName, event, root) {
  if (event.pull_request) {
    return { baseSha: event.pull_request.base.sha };
  }
  // A push to a feature branch may merge the default branch in; diffing from `before`
  // would score every line brought in from the default branch (#90). A workflow_dispatch
  // run also uses repository.default_branch so repos whose default branch is not main or
  // master still find a base when origin/HEAD is unset (#220).
  if (usesDefaultBranchBase(eventName, event)) {
    const defaultBranch = event.repository.default_branch;
    const ref = findDefaultBranchRef(root, defaultBranch);
    if (ref) {
      return { ref };
    }
    // A manual run can check every file with scope: all instead (#121).
    const hint = eventName === 'workflow_dispatch'
      ? 'Use actions/checkout with fetch-depth: 0, or set scope: all to check every file.'
      : 'Use actions/checkout with fetch-depth: 0.';
    throw new SlopCheckError(`base branch ${defaultBranch} is not in this clone. ${hint}`);
  }
  if (event.merge_group?.base_sha) {
    return { baseSha: event.merge_group.base_sha };
  }
  if (eventName === 'push' && event.before && event.before !== ZERO_SHA) {
    if (commitExists(root, event.before)) {
      return { baseSha: event.before };
    }
    // The commit is missing. In a shallow clone that is the default checkout, and falling back
    // to the default base would check nothing and pass with any max-score (#89). After a real
    // force push on a full clone the commit is gone for another reason, and the default base is
    // the right answer there.
    if (isShallowRepository(root)) {
      throw new SlopCheckError(
        `base commit ${event.before.slice(0, 7)} is not in this clone. Use actions/checkout with fetch-depth: 0.`,
      );
    }
  }
  return {};
}

// File names are printed in the log. Pausing workflow commands stops a file named
// `::error::x.js` from being run as a command.
function writeLog(text) {
  const token = randomUUID();
  process.stdout.write(`::stop-commands::${token}\n${text}::${token}::\n`);
}

function escapeMessage(value) {
  return String(value)
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
}

function escapeProperty(value) {
  return escapeMessage(value)
    .replaceAll(':', '%3A')
    .replaceAll(',', '%2C');
}

function byWeightThenLocation(a, b) {
  if (a.weight !== b.weight) {
    return b.weight - a.weight;
  }
  if (a.file !== b.file) {
    return a.file < b.file ? -1 : 1;
  }
  return a.line - b.line;
}

let cachedDocsUrl;

function docsUrl() {
  if (!cachedDocsUrl) {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    cachedDocsUrl = `${REPO_URL}/blob/v${version}/docs/rules.md`;
  }
  return cachedDocsUrl;
}

function ruleDocUrl(rule) {
  return `${docsUrl()}#${encodeURIComponent(rule)}`;
}

export function formatAnnotations(findings) {
  const fileFindings = findings.filter((finding) => finding.file && Number.isInteger(finding.line));
  fileFindings.sort(byWeightThenLocation);
  const lines = [];
  const remaining = { ...ANNOTATION_LIMITS };
  for (const finding of fileFindings) {
    const level = severity(finding);
    if (remaining[level] === 0) continue;
    remaining[level] -= 1;
    const file = escapeProperty(finding.file);
    const title = escapeProperty(finding.rule);
    const message = escapeMessage(`${finding.message} ${ruleDocUrl(finding.rule)}`);
    lines.push(`::${ANNOTATION_COMMANDS[level]} file=${file},line=${finding.line},title=${title}::${message}`);
  }
  if (lines.length < fileFindings.length) {
    lines.push(`slop-check: Annotated ${lines.length} of ${fileFindings.length} file findings. See the job summary for the rest.`);
  }
  return lines;
}

function writeAnnotations(findings) {
  for (const line of formatAnnotations(findings)) {
    process.stdout.write(`${line}\n`);
  }
}

// A second step checking another folder keeps its own PR comment, so the
// marker names the folder. It is the resolved path inside the workspace, so
// `app`, `./app` and `app/` share one comment, and `.` shares the plain one.
// The path is encoded so it cannot close the comment.
// `paths` gets the same treatment, so `packages/a` and `./packages/a/` share one comment too.
function commentMarker(folder, paths = []) {
  if (paths.length === 0) {
    return folder ? `<!-- slop-check: ${encodeURIComponent(folder)} -->` : MARKER;
  }
  const selected = paths.map((path) => normalize(path).replace(/[\\/]+$/, ''));
  const hash = createHash('sha256').update([...new Set(selected)].sort().join('\0')).digest('hex').slice(0, 12);
  return `<!-- slop-check: ${folder ? `${encodeURIComponent(folder)} ` : ''}paths ${hash} -->`;
}

function buildReport(result, marker = MARKER) {
  return formatMarkdown(result, { marker, docsUrl: docsUrl(), fullReport: 'in the job log' });
}

// Only a personal access token can read /user. GITHUB_TOKEN is refused, and it posts as a bot.
async function fetchTokenLogin(apiRoot, headers, fetchFn) {
  const response = await fetchFn(`${apiRoot}/user`, { headers, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  if (!response.ok) {
    return null;
  }
  const user = await response.json();
  return user.login || null;
}

// Anyone can start a comment with the marker, for example by quoting the report,
// so the author decides whether it is safe to overwrite.
async function findOwnComment(comments, getTokenLogin, marker = MARKER) {
  for (const comment of comments) {
    if (typeof comment.body !== 'string' || !comment.body.startsWith(marker)) {
      continue;
    }
    if (comment.user?.type === 'Bot') {
      return comment;
    }
    const login = await getTokenLogin();
    if (login && comment.user?.login === login) {
      return comment;
    }
  }
  return undefined;
}

async function upsertComment(env, inputs, prNumber, body, fetchFn, createIfMissing, marker = MARKER) {
  const apiRoot = env.GITHUB_API_URL || 'https://api.github.com';
  const api = `${apiRoot}/repos/${env.GITHUB_REPOSITORY}`;
  const headers = {
    Authorization: `Bearer ${inputs.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'slop-check',
  };

  let tokenLogin;
  const getTokenLogin = async () => {
    if (tokenLogin === undefined) {
      tokenLogin = await fetchTokenLogin(apiRoot, headers, fetchFn);
    }
    return tokenLogin;
  };

  const commentsUrl = `${api}/issues/${prNumber}/comments?per_page=100`;
  let page = commentsUrl;
  let existing;
  const visited = new Set();
  while (page) {
    const url = new URL(page);
    const allowed = new URL(commentsUrl);
    // GitHub's next links name the repository by id: /repositories/<id>/issues/<n>/comments.
    if (url.origin !== allowed.origin || !url.pathname.endsWith(`/issues/${prNumber}/comments`) ||
        url.username || url.password || visited.has(url.href) || visited.size >= 1000) {
      throw new Error('Invalid or repeated comment pagination link');
    }
    visited.add(url.href);
    const list = await fetchFn(url.href, { headers, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    if (!list.ok) {
      return list.status;
    }
    const comments = await list.json();
    existing = await findOwnComment(comments, getTokenLogin, marker);
    if (existing) {
      break;
    }
    const link = list.headers?.get('link') || '';
    const next = link.split(',').map((part) => /^\s*<([^>]+)>;\s*rel="next"\s*$/.exec(part)).find(Boolean);
    page = next ? new URL(next[1], url).href : null;
  }

  if (!existing && !createIfMissing) {
    return null;
  }
  const request = existing
    ? { url: `${api}/issues/comments/${existing.id}`, method: 'PATCH' }
    : { url: `${api}/issues/${prNumber}/comments`, method: 'POST' };
  const response = await fetchFn(request.url, {
    method: request.method, headers, body: JSON.stringify({ body }), signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  return response.ok ? null : response.status;
}

// Returns the folder to check and its path inside the workspace, with `/`
// separators ('' for the workspace itself).
function resolveWorkingDirectory(cwd, workingDirectory) {
  if (!workingDirectory) {
    return { dir: cwd, folder: '' };
  }
  const workspace = realpathSync(cwd);
  const resolved = resolve(workspace, workingDirectory);
  let real;
  try {
    real = realpathSync(resolved);
    if (!statSync(real).isDirectory()) {
      throw new Error('not a directory');
    }
  } catch {
    throw new SlopCheckError(`working-directory "${workingDirectory}" does not exist in the workspace`);
  }
  const inside = relative(workspace, real);
  if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new SlopCheckError(`working-directory "${workingDirectory}" is outside the workspace`);
  }
  return { dir: real, folder: inside.split(sep).join('/') };
}

function writeSarif(cwd, file, result) {
  const workspace = realpathSync(cwd);
  const target = resolve(workspace, file);
  try {
    const path = resolve(realpathSync(dirname(target)), basename(target));
    const inside = relative(workspace, path);
    if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new SlopCheckError('sarif-file must be inside the workspace');
    }
    if (/[\r\n]/.test(path)) {
      throw new SlopCheckError('sarif-file must not contain a line break');
    }
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) {
      throw new SlopCheckError('sarif-file must be a regular file, not a symbolic link or directory');
    }
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const flag = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW || 0);
    writeFileSync(path, formatSarif(result, { version }), { flag });
    return path;
  } catch (error) {
    if (error instanceof SlopCheckError) throw error;
    throw new SlopCheckError(`cannot write sarif-file "${file}". Ensure its parent folder exists in the workspace.`);
  }
}

export async function runAction({ env, fetchFn, cwd }) {
  const inputs = readInputs(env);
  const event = readEvent(env);

  let result;
  let config;
  let folder;
  let sarifFile;
  try {
    const validMaxScore = Number.isInteger(inputs.maxScore) && inputs.maxScore >= 0 && inputs.maxScore <= 100;
    if (inputs.maxScore !== null && !validMaxScore) {
      throw new SlopCheckError('max-score must be a whole number from 0 to 100');
    }
    if (inputs.failOn !== null && !['high', 'medium', 'low'].includes(inputs.failOn)) {
      throw new SlopCheckError('fail-on must be high, medium or low');
    }
    if (inputs.comment === null) {
      throw new SlopCheckError('comment must be true or false, or on-findings');
    }
    if (inputs.annotations === null) {
      throw new SlopCheckError('annotations must be true or false');
    }
    if (inputs.scope === null) {
      throw new SlopCheckError('scope must be diff or all');
    }
    if (inputs.baseline && inputs.scope !== 'all') {
      throw new SlopCheckError('baseline requires scope: all');
    }
    const workingDirectory = resolveWorkingDirectory(cwd, inputs.workingDirectory);
    const workdir = workingDirectory.dir;
    folder = workingDirectory.folder;
    let root;
    try {
      root = findRepoRoot(workdir);
    } catch (error) {
      if (!(error instanceof SlopCheckError) || error.message !== 'not inside a git repository') {
        throw error;
      }
      const location = inputs.workingDirectory ? ` (working-directory: "${inputs.workingDirectory}")` : '';
      throw new SlopCheckError(
        `${error.message}${location}. Add an actions/checkout step before slop-check (with fetch-depth: 0).`,
      );
    }
    config = loadConfig(root);
    for (const warning of config.warnings) {
      process.stdout.write(`::warning::slop-check: ${escapeMessage(warning)}\n`);
    }
    if (config.errors.length > 0) {
      for (const error of config.errors) {
        process.stdout.write(`::error::slop-check: ${escapeMessage(error)}\n`);
      }
      return { score: null, failed: true, exitCode: 2 };
    }
    requirePullRequestHead(env.GITHUB_EVENT_NAME, event, root);
    if (inputs.baseline) config.baseline = inputs.baseline;
    result = inputs.scope === 'all'
      ? runCheck({ cwd: workdir, mode: 'all', config, paths: inputs.paths })
      : runCheck({
        cwd: workdir, mode: 'branch', ...pickBase(env.GITHUB_EVENT_NAME, event, root), config, paths: inputs.paths,
        committedOnly: true,
      });
    // A shallow single-branch checkout has no default base ref, so events without a base
    // SHA (new-branch pushes, workflow_dispatch) would otherwise check nothing and pass (#121).
    if (result.baseMissing && isShallowRepository(root)) {
      throw new SlopCheckError(
        'no base branch found in this shallow clone. Use actions/checkout with fetch-depth: 0, or set scope: all to check every file.',
      );
    }
    if (inputs.sarifFile) {
      sarifFile = writeSarif(cwd, inputs.sarifFile, result);
    }
  } catch (error) {
    if (!(error instanceof SlopCheckError)) {
      throw error;
    }
    process.stdout.write(`::error::slop-check: ${escapeMessage(error.message)}\n`);
    return { score: null, failed: true, exitCode: 2 };
  }

  // A typo in `paths` would otherwise give a green check that read nothing. A package the pull
  // request does not touch selects nothing too, so this is a log line and not a failure.
  if (inputs.paths.length > 0 && result.files === 0) {
    process.stdout.write('slop-check: paths selected no files to check\n');
  }
  writeLog(formatText(result, { color: false, allHint: false }));
  if (inputs.annotations) {
    writeAnnotations(result.findings);
  }
  const marker = commentMarker(folder, inputs.paths);
  const report = buildReport(result, marker);
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, report);
  }
  if (env.GITHUB_OUTPUT) {
    const outputs = [`score=${result.score}`, `findings=${result.findings.length}`, `label=${result.label}`];
    if (sarifFile) outputs.push(`sarif-file=${sarifFile}`);
    appendFileSync(env.GITHUB_OUTPUT, `${outputs.join('\n')}\n`);
  }

  const prNumber = event.pull_request ? event.pull_request.number : null;
  if (inputs.comment && prNumber && inputs.token) {
    let failedStatus;
    try {
      const createIfMissing = inputs.comment === true || result.findings.length > 0;
      failedStatus = await upsertComment(env, inputs, prNumber, report, fetchFn, createIfMissing, marker);
    } catch (error) {
      failedStatus = error.message;
    }
    // Fork PRs get a read-only token. The job summary still has the full report.
    if (failedStatus) {
      process.stdout.write(`::warning::slop-check could not post the PR comment (${failedStatus}). The job summary has the report.\n`);
    }
  }

  const usesConfigLimit = inputs.maxScore === null;
  const maxScore = usesConfigLimit ? config.maxScore : inputs.maxScore;
  const scoreFailed = maxScore !== null && result.score > maxScore;
  if (scoreFailed) {
    const source = usesConfigLimit ? '.slopcheckrc.json' : 'action input';
    process.stdout.write(`::error::Slop score ${result.score} is above max-score ${maxScore} (from ${source}).\n`);
  }

  const failOn = inputs.failOn ?? config.failOn;
  const worst = worstSeverity(result.findings);
  const ranks = { low: 1, medium: 2, high: 3 };
  const failOnHit = failOn !== null && worst !== null && ranks[worst] >= ranks[failOn];
  if (failOnHit) {
    process.stdout.write(`::error::A ${worst} finding is at or above fail-on ${failOn}.\n`);
  }

  return { score: result.score, failed: scoreFailed || failOnHit };
}

