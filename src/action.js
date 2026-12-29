// GitHub Action entry: runs the check on a pull request, writes the job summary,
// and keeps one PR comment up to date with the score.

import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, constants, lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, normalize, relative, resolve, sep } from 'node:path';
import { loadConfig } from './config.js';
import { commitExists, findRepoRoot, headContains, isShallowRepository, SlopCheckError } from './git.js';
import { codeFence, countSeverities, docsUrl, escapeMessage, formatAnnotations, formatMarkdown, formatSarif, formatText } from './report.js';
import { runCheck } from './run.js';

const MARKER = '<!-- slop-check -->';
const ZERO_SHA = '0'.repeat(40);
const API_TIMEOUT_MS = 10000;
const MAX_STEP_SUMMARY_BYTES = 1024 * 1024 - 1;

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

// The input is split at commas, so `packages/{a,b}` arrives as `packages/{a` and `b}`. Neither
// matches a file, and neither does a pattern starting with `!`, so the job would check nothing
// and pass. Names such as `app/[slug]` and `{{project}}` are real folders and stay valid.
function findUnsupportedPath(paths) {
  return paths.find((path) => path.startsWith('!') || path.split('{').length !== path.split('}').length);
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
    return { baseSha: event.pull_request.base.sha, headSha: event.pull_request.head?.sha };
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

// A config file can put a very long name in the error, and GitHub refuses a comment over 65,536
// characters. The job log has the whole text.
const MAX_ERROR_LENGTH = 2000;

function errorReport(message, marker = MARKER) {
  const text = message.length > MAX_ERROR_LENGTH
    ? `${message.slice(0, MAX_ERROR_LENGTH)}... (cut short, see the job log)`
    : message.trimEnd();
  const fence = codeFence(text);
  return `${marker}\n### slop-check could not check this change\n\n${fence}text\n${text}\n${fence}\n`;
}

async function reportError(env, inputs, event, folder, message, fetchFn, sleep) {
  const marker = folder === undefined ? MARKER : commentMarker(folder, inputs.paths);
  if (env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(env.GITHUB_STEP_SUMMARY, errorReport(message, marker));
    } catch {
      process.stdout.write('::warning::slop-check could not write the job summary.\n');
    }
  }
  const prNumber = event.pull_request ? event.pull_request.number : null;
  if (folder === undefined || !inputs.comment || !prNumber || !inputs.token) {
    return;
  }
  let failure;
  try {
    failure = await upsertComment(env, inputs, prNumber, errorReport(message, marker), fetchFn, false, marker, sleep);
  } catch (error) {
    failure = commentRequestFailure(error, inputs.token);
  }
  if (failure) {
    process.stdout.write(`::warning::slop-check could not post the PR comment (${escapeMessage(failure)}). The job summary has the report.\n`);
  }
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

function commentHttpFailure(response) {
  const status = response.status;
  if (status === 429 || (status === 403 && (
    response.headers?.get('retry-after') != null
    || response.headers?.get('x-ratelimit-remaining') === '0'
  ))) {
    return `HTTP ${status}: GitHub API rate limit reached; wait for it to reset.`;
  }
  if (status === 403) {
    return 'HTTP 403: check permissions: pull-requests: write. Tokens for fork pull requests are normally read-only.';
  }
  if (status === 401) {
    return 'HTTP 401: token invalid or expired; check the github-token input.';
  }
  return `HTTP ${status}`;
}

function commentRequestFailure(error, token) {
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
    return 'Request timed out.';
  }
  if (error?.message === 'Invalid or repeated comment pagination link') {
    return 'Invalid or repeated comment pagination link.';
  }
  const code = error?.cause?.code ?? error?.code;
  // Error text can contain credentials or workflow commands; only show a short system error code.
  const safeCode = typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,79}$/.test(code) && !code.includes(token)
    ? ` (${code})`
    : '';
  return `Request failed${safeCode}; check the network, proxy and TLS certificate.`;
}

const RETRY_DELAYS = [1000, 3000];
const MAX_RETRY_DELAY = 30000;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelay(response, attempt) {
  if (response.headers?.get('x-ratelimit-remaining') === '0') return null;
  const header = response.headers?.get('retry-after');
  if (header != null) {
    const seconds = Number(header);
    const date = Date.parse(header);
    const delay = Number.isFinite(seconds) && seconds >= 0
      ? seconds * 1000
      : Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
    return delay !== null && delay <= MAX_RETRY_DELAY ? delay : null;
  }
  // Without a Retry-After, GitHub requires at least a minute for a rate limit.
  // This exceeds the action's wait budget, so leave the report in the summary.
  if (response.status === 429 || response.status === 403) return null;
  return RETRY_DELAYS[attempt];
}

function isRetryableResponse(response) {
  return response.status === 429
    || (response.status >= 500 && response.status <= 599)
    || (response.status === 403 && response.headers?.get('retry-after') != null);
}

function isTimeoutError(error) {
  return error?.name === 'AbortError' || error?.name === 'TimeoutError';
}

// All the waits for one comment together, so a failing API cannot hold the job for minutes.
const MAX_TOTAL_DELAY = 60000;

// `wait` returns false when there is no time left to wait.
async function fetchWithRetry(fetchFn, url, options, wait) {
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await fetchFn(url, { ...options, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    } catch (error) {
      if (!isTimeoutError(error) || attempt >= 2 || !await wait(RETRY_DELAYS[attempt])) {
        throw error;
      }
      continue;
    }
    if (!isRetryableResponse(response) || attempt >= 2) {
      return response;
    }
    const delay = retryDelay(response, attempt);
    if (delay === null || !await wait(delay)) return response;
  }
}

async function upsertComment(env, inputs, prNumber, body, fetchFn, createIfMissing, marker = MARKER, sleep = defaultSleep) {
  const apiRoot = env.GITHUB_API_URL || 'https://api.github.com';
  const api = `${apiRoot}/repos/${env.GITHUB_REPOSITORY}`;
  const headers = {
    Authorization: `Bearer ${inputs.token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'slop-check',
  };
  let delayLeft = MAX_TOTAL_DELAY;
  const wait = async (ms) => {
    if (ms > delayLeft) {
      return false;
    }
    delayLeft -= ms;
    await sleep(ms);
    return true;
  };
  const retryFetch = (url, options) => fetchWithRetry(fetchFn, url, options, wait);

  let tokenLogin;
  const getTokenLogin = async () => {
    if (tokenLogin === undefined) {
      tokenLogin = await fetchTokenLogin(apiRoot, headers, retryFetch);
    }
    return tokenLogin;
  };

  const commentsUrl = `${api}/issues/${prNumber}/comments?per_page=100`;
  const findExisting = async () => {
    let page = commentsUrl;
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
      const list = await retryFetch(url.href, { headers });
      if (!list.ok) {
        return { failure: commentHttpFailure(list) };
      }
      const comments = await list.json();
      const existing = await findOwnComment(comments, getTokenLogin, marker);
      if (existing) {
        return { existing };
      }
      const link = list.headers?.get('link') || '';
      const next = link.split(',').map((part) => /^\s*<([^>]+)>;\s*rel="next"\s*$/.exec(part)).find(Boolean);
      page = next ? new URL(next[1], url).href : null;
    }
    return {};
  };

  const found = await findExisting();
  if (found.failure) {
    return found.failure;
  }
  const existing = found.existing;
  if (!existing && !createIfMissing) {
    return null;
  }
  if (existing) {
    const response = await retryFetch(`${api}/issues/comments/${existing.id}`, {
      method: 'PATCH', headers, body: JSON.stringify({ body }),
    });
    return response.ok ? null : commentHttpFailure(response);
  }

  const postUrl = `${api}/issues/${prNumber}/comments`;
  let lastError;
  for (let attempt = 0; ; attempt += 1) {
    let response;
    let timedOut = false;
    try {
      response = await fetchFn(postUrl, {
        method: 'POST', headers, body: JSON.stringify({ body }), signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
    } catch (error) {
      if (!isTimeoutError(error)) {
        throw error;
      }
      timedOut = true;
      lastError = error;
    }
    if (!timedOut) {
      if (response.ok) {
        return null;
      }
      if (!isRetryableResponse(response)) {
        return commentHttpFailure(response);
      }
    }
    const delay = timedOut ? RETRY_DELAYS[attempt] : retryDelay(response, attempt);
    if (delay === null) return commentHttpFailure(response);
    const canRetry = attempt < 2 && await wait(delay);
    // A POST that timed out or got a 5xx may still have worked, and GitHub can store the comment a
    // moment later, so look for it again after the wait.
    if (timedOut || response.status >= 500) {
      const check = await findExisting();
      if (check.failure) {
        return check.failure;
      }
      if (check.existing) {
        return null;
      }
    }
    if (!canRetry) {
      if (timedOut) {
        throw lastError;
      }
      return commentHttpFailure(response);
    }
  }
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

export async function runAction({ env, fetchFn, cwd, sleep = defaultSleep }) {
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
    const unsupportedPath = findUnsupportedPath(inputs.paths);
    if (unsupportedPath !== undefined) {
      throw new SlopCheckError(
        `paths does not support "${unsupportedPath}": brace lists such as {a,b} and a leading ! do not work here. `
        + 'List each path on its own line.',
      );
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
      await reportError(env, inputs, event, folder, config.errors.join('\n'), fetchFn, sleep);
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
    await reportError(env, inputs, event, folder, error.message, fetchFn, sleep);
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
  const usesConfigLimit = inputs.maxScore === null;
  const maxScore = usesConfigLimit ? config.maxScore : inputs.maxScore;
  const scoreLimitHit = maxScore !== null && result.score > maxScore;
  const failOn = inputs.failOn ?? config.failOn;
  const enforced = result.findings.filter((finding) => finding.level !== 'warn');
  const counts = countSeverities(enforced);
  const worst = counts.high > 0 ? 'high' : counts.medium > 0 ? 'medium' : counts.low > 0 ? 'low' : null;
  const findingsAtOrAbove = {
    high: counts.high,
    medium: counts.high + counts.medium,
    low: enforced.length,
  };
  const failOnHit = failOn !== null && findingsAtOrAbove[failOn] > 0;

  const marker = commentMarker(folder, inputs.paths);
  const reportOptions = {
    marker, docsUrl: docsUrl(), fullReport: 'in the job log',
    maxScore, scoreLimitHit, failOn, failOnHit,
  };
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, formatMarkdown(result, { ...reportOptions, maxBytes: MAX_STEP_SUMMARY_BYTES }));
  }

  const prNumber = event.pull_request ? event.pull_request.number : null;
  if (inputs.comment && prNumber && inputs.token) {
    const report = formatMarkdown(result, reportOptions);
    let failure;
    try {
      const createIfMissing = inputs.comment === true || result.findings.length > 0;
      failure = await upsertComment(env, inputs, prNumber, report, fetchFn, createIfMissing, marker, sleep);
    } catch (error) {
      failure = commentRequestFailure(error, inputs.token);
    }
    // Fork PRs get a read-only token. The job summary still has the full report.
    if (failure) {
      process.stdout.write(`::warning::slop-check could not post the PR comment (${escapeMessage(failure)}). The job summary has the report.\n`);
    }
  }

  if (scoreLimitHit) {
    const source = usesConfigLimit ? '.slopcheckrc.json' : 'action input';
    process.stdout.write(`::error::Slop score ${result.score} is above max-score ${maxScore} (from ${source}).\n`);
  }

  if (failOnHit) {
    process.stdout.write(`::error::A ${worst} finding is at or above fail-on ${failOn}.\n`);
  }

  const passed = !scoreLimitHit && !failOnHit;
  if (env.GITHUB_OUTPUT) {
    const outputs = [
      `score=${result.score}`,
      `findings=${result.findings.length}`,
      `label=${result.label}`,
      `high=${counts.high}`,
      `medium=${counts.medium}`,
      `low=${counts.low}`,
      `passed=${passed}`,
    ];
    if (sarifFile) outputs.push(`sarif-file=${sarifFile}`);
    appendFileSync(env.GITHUB_OUTPUT, `${outputs.join('\n')}\n`);
  }

  return { score: result.score, failed: !passed };
}

