// The whole check in one call. The CLI and the GitHub Action both start here.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { openBaseline, openRepoBaseline } from './baseline.js';
import { checkCommit, checkFile, findUnusedIgnores, ignoredRulesForFile, markerContext, MAX_LINE_LENGTH } from './check.js';
import { tracksMultilineStrings } from './comments.js';
import { enabledRules, globMatches, isIgnored, loadConfig, warnRules } from './config.js';
import { parseDiff } from './diff.js';
import { hasGeneratedHeader, hasGoGeneratedHeader } from './generated.js';
import { commitSha, defaultBaseRef, findBase, findBaseFromSha, findRepoRoot, getAllFiles, getBranchPaths, getCommentPrefix, getCommitFiles, getCommits, getDiffText, getStagedPaths, getUntrackedFiles, isOverSizeLimit, linguistIgnoredPaths, parseRange, readCommitMessage, readSourceLines, requireCommits, SlopCheckError } from './git.js';
import { getExtension, getLanguage, getRuleExtension } from './languages.js';
import { changedCells, readNotebook } from './notebooks.js';
import { scoreFindings } from './score.js';

// Enough for a licence block and a `//go:build` line ahead of the marker.
const HEADER_LINES = 40;

function tagWarnings(findings, warned) {
  if (warned.size === 0) {
    return findings;
  }
  return findings.map((finding) => (warned.has(finding.rule) ? { ...finding, level: 'warn' } : finding));
}

// The added lines at the top of the file. A hunk further down says nothing about the header.
function topLines(lines) {
  const gap = lines.findIndex((line, index) => line.number !== index + 1);
  return gap === -1 ? lines : lines.slice(0, gap);
}

// The lines to look for a generated-code header in. A file a change modifies keeps its
// header above the diff, so it is read from the working tree; a file that is gone from it
// still has the lines the diff added.
function headerLines(root, file) {
  try {
    return readFileSync(join(root, file.path), 'utf8').split('\n', HEADER_LINES);
  } catch {
    return topLines(file.lines);
  }
}

function countScannedLines(files) {
  let count = 0;
  for (const file of files) {
    for (const line of file.lines) {
      if (line.text.trim() !== '' && line.text.length <= MAX_LINE_LENGTH) {
        count += 1;
      }
    }
  }
  return count;
}

function runCommitMessageCheck(options) {
  if (!options.commitMsg) {
    throw new SlopCheckError('--commit-msg needs a commit message file');
  }
  let config = options.config;
  if (!config) {
    try {
      config = loadConfig(findRepoRoot(options.cwd));
    } catch {
      config = loadConfig(options.cwd);
    }
  }
  const enabled = enabledRules(config);
  const warned = warnRules(config);
  const commentPrefix = getCommentPrefix(options.cwd);
  const message = readCommitMessage(resolve(options.cwd, options.commitMsg), options.commitMsg, commentPrefix);
  const findings = tagWarnings(checkCommit({ sha: 'message', message }, enabled), warned);
  const addedLines = message.split('\n').filter((line) => line.trim() !== '').length;
  const score = scoreFindings(findings, addedLines);
  return {
    base: null,
    baseMissing: false,
    mode: 'commit-msg',
    files: 0,
    addedLines,
    findings,
    score: score.score,
    label: score.label,
    color: score.color,
  };
}

// git reports the repository root with symlinks resolved, so the working folder is resolved
// the same way before the two are compared (macOS keeps temp folders behind `/var`).
function physicalPath(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

// `--path` values are read from the folder the command runs in. Scopes and file names are both
// made absolute, so `--path ..` covers the checkout and a `*` in an ancestor folder, such as
// `--path '../*/src'`, can match it. A value keeps the file it names and every file in the
// folder it names. `*` and `**` work as in `ignore`, through the same matcher.
// The path from the repository root, so `ignore` and `overrides` match an absolute name, `./a.js` and a
// name typed in a subfolder. The file may not exist yet, so its folder is what gets resolved.
function repoPathOf(name, root, cwd) {
  const target = resolve(physicalPath(cwd), name);
  let folder = dirname(target);
  const missing = [];
  while (!existsSync(folder) && dirname(folder) !== folder) {
    missing.unshift(basename(folder));
    folder = dirname(folder);
  }
  const path = relative(physicalPath(root), join(physicalPath(folder), ...missing, basename(target)));
  if (path === '' || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new SlopCheckError(`--stdin-filename "${name}" must be a file inside the repository`);
  }
  return path.split(sep).join('/');
}

export function makePathFilter(root, cwd, paths = []) {
  if (paths.length === 0) return () => true;
  const base = resolve(physicalPath(root));
  const patterns = paths.map((value) => resolve(physicalPath(cwd), value).split(sep).join('/'));
  if (patterns.includes('/')) return () => true;
  return (path) => {
    const target = (isAbsolute(path) ? resolve(path) : join(base, path)).split(sep).join('/');
    return patterns.some((pattern) => globMatches(pattern, target) || globMatches(`${pattern}/**`, target));
  };
}

export function runCheck(options) {
  let baseline = openBaseline(options);
  if (options.mode === 'commit-msg') {
    return runCommitMessageCheck(options);
  }
  const isStdin = options.mode === 'stdin';
  const isStdinFile = options.mode === 'stdin-file';
  const root = isStdin || isStdinFile ? options.cwd : findRepoRoot(options.cwd);
  const config = options.config || loadConfig(root);
  if (!baseline && options.mode === 'all' && config.baseline) {
    baseline = openRepoBaseline(root, config.baseline);
  }
  const enabled = enabledRules(config);
  // A stdin diff names files relative to the repository root. Resolve `--path` from the
  // working folder against that same root, so running from a package subfolder still
  // selects its files; outside a repository the working folder is the best root we have.
  let scopeRoot = root;
  if (isStdin || isStdinFile) {
    try {
      scopeRoot = findRepoRoot(options.cwd);
    } catch {
      scopeRoot = options.cwd;
    }
  }
  const inPaths = makePathFilter(scopeRoot, options.cwd, options.paths);
  const readsNotebooks = options.notebooks && ['all', 'staged', 'branch'].includes(options.mode);
  const isNotebook = (path) => readsNotebooks && getExtension(path) === 'ipynb';
  const isChecked = (path) => inPaths(path) && !isIgnored(path, config)
    && (getLanguage(path) !== null || isNotebook(path));

  let base = null;
  let baseMissing = false;
  let files;
  let commits = [];
  const range = options.mode === 'branch' ? parseRange(options.ref) : null;
  let head = 'HEAD';
  const scanStats = { skippedLarge: 0 };

  if (isStdinFile) {
    const text = options.stdinText || '';
    const path = repoPathOf(options.stdinFilename, scopeRoot, options.cwd);
    const lines = text.split('\n').map((line, index) => ({ number: index + 1, text: line.replace(/\r$/, '') }));
    files = isChecked(path) ? [{ path, lines }] : [];
  } else if (isStdin) {
    const diffText = options.diffText || '';
    // Plain `diff -r` names a binary file on a line of its own, with no hunk.
    if (diffText.trim() !== '' && !/^(?:diff --git |@@ |Binary files .* differ$)/m.test(diffText)) {
      throw new SlopCheckError('--stdin input is not a unified diff');
    }
    files = parseDiff(diffText).filter((file) => isChecked(file.path));
  } else if (options.mode === 'all') {
    files = getAllFiles(root, isChecked, scanStats);
  } else if (options.mode === 'staged') {
    files = parseDiff(getDiffText(root, { mode: 'staged' }))
      .filter((file) => !isNotebook(file.path) && isChecked(file.path));
    if (readsNotebooks) {
      for (const path of getStagedPaths(root)) {
        if (!isNotebook(path) || !isChecked(path)) continue;
        const lines = readSourceLines(root, path, ':0');
        if (lines) {
          files.push({ path, lines });
        } else if (isOverSizeLimit(root, path, ':0')) {
          scanStats.skippedLarge += 1;
        }
      }
    }
  } else {
    // A range names both ends, so it also works on a new branch without commits.
    if (!range) requireCommits(root);
    if (options.baseSha) {
      base = findBaseFromSha(root, options.baseSha, options.headSha);
    } else if (range) {
      base = findBase(root, range.base, range.head);
      head = commitSha(root, range.head);
    } else if (options.ref) {
      base = findBase(root, options.ref);
    } else {
      const detected = defaultBaseRef(root);
      if (detected === null) {
        baseMissing = true;
      } else {
        base = findBase(root, detected);
      }
    }
    const diffText = getDiffText(root, {
      mode: 'branch',
      base: base ? base.sha : null,
      head: range ? head : undefined,
      committedOnly: options.committedOnly,
    });
    files = parseDiff(diffText).filter((file) => !isNotebook(file.path) && isChecked(file.path));
    if (readsNotebooks) {
      const baseSha = base ? base.sha : null;
      const revision = range ? head : options.committedOnly ? 'HEAD' : null;
      for (const { path, basePath } of getBranchPaths(root, baseSha, revision)) {
        if (!isNotebook(path) || !isChecked(path)) continue;
        const lines = readSourceLines(root, path, revision);
        if (lines) {
          // The base copy is only compared, and it can be over the limit when this change cleared its outputs.
          const baseLines = basePath && readSourceLines(root, basePath, baseSha || 'HEAD', Infinity);
          const baseCells = baseLines ? readNotebook(basePath, baseLines).files : null;
          files.push({ path, lines, baseCells: baseCells || [] });
        } else if (isOverSizeLimit(root, path, revision)) {
          scanStats.skippedLarge += 1;
        }
      }
    }
    // A branch run reads the diff, so a file that was never added was not checked at all.
    // Only the CLI asks for this: in the Action an untracked file was made by an earlier
    // workflow step, not written in the pull request. A range compares committed history only.
    if (options.untracked && !range) {
      const seen = new Set(files.map((file) => file.path));
      // A report from the previous run must not change the score on the next one.
      const output = options.output ? physicalPath(resolve(options.cwd, options.output)) : null;
      const keep = (path) => !seen.has(path) && (!output || resolve(root, path) !== output) && isChecked(path);
      files = [...files, ...getUntrackedFiles(root, keep, scanStats)];
    }
    commits = base ? getCommits(root, base.sha, head) : [];
  }

  // A staged check scores the index and the Action or a range scores commits, so those copies
  // are read and not the files on disk. That is one git call per file, and both the header
  // check and the rules need the text, so it is kept.
  let revision = null;
  if (options.mode === 'staged') {
    revision = ':0';
  } else if (range) {
    revision = head;
  } else if (options.committedOnly && options.mode === 'branch') {
    revision = 'HEAD';
  }
  const marked = isStdin || isStdinFile ? new Set() : linguistIgnoredPaths(root, files.map(file => file.path), revision);
  files = files.filter(file => !marked.has(file.path));
  const sources = new Map();
  const readAtRevision = (path) => {
    if (!sources.has(path)) {
      sources.set(path, readSourceLines(root, path, revision));
    }
    return sources.get(path);
  };

  // Many generated files are named by a comment line, not by their path, so the skip comes after
  // the paths are known and the header has been read (#152, #262).
  files = files.filter((file) => {
    // A Markdown heading starts with `#` too, and prose has no generated-code marker.
    const style = getLanguage(file.path)?.style;
    if (style === 'text') {
      return true;
    }
    let lines = topLines(file.lines);
    if (revision) {
      lines = (readAtRevision(file.path) || lines).slice(0, HEADER_LINES);
    } else if (options.mode !== 'all' && !isStdin && !isStdinFile) {
      lines = headerLines(root, file);
    }
    return getExtension(file.path) === 'go' ? !hasGoGeneratedHeader(lines) : !hasGeneratedHeader(lines, style);
  });

  const hasOverrides = Boolean(config.overrides?.length);
  const warned = warnRules(config);
  const unusedIgnores = options.reportUnusedIgnores ? [] : null;
  const collectUnusedIgnores = (path, parts) => {
    const rules = hasOverrides ? enabledRules(config, path) : enabled;
    unusedIgnores.push(...findUnusedIgnores(parts, rules).map((marker) => ({ file: path, ...marker })));
  };
  const findings = [];
  const checkedFiles = [];
  const notebookWarnings = [];
  let ignoredFiles = marked.size;
  for (const file of files) {
    if (isNotebook(file.path)) {
      const notebook = readNotebook(file.path, file.lines);
      if (notebook.warning) {
        notebookWarnings.push(notebook.warning);
        continue;
      }
      const fileEnabled = hasOverrides ? enabledRules(config, file.path) : enabled;
      const fileWarned = hasOverrides ? warnRules(config, file.path) : warned;
      if (unusedIgnores) collectUnusedIgnores(file.path, notebook.files);
      const allLines = notebook.files.flatMap((cell) => cell.lines);
      // A file marker in one cell counts for the whole notebook, as it does for a source file.
      const ignored = ignoredRulesForFile(allLines);
      if (ignored === 'all') {
        ignoredFiles += 1;
        continue;
      }
      const cells = file.baseCells ? changedCells(notebook.files, file.baseCells) : notebook.files;
      if (file.baseCells && cells.length === 0) continue;
      const cellEnabled = ignored ? new Set([...fileEnabled].filter((id) => !ignored.has(id))) : fileEnabled;
      checkedFiles.push({ path: file.path, lines: cells.flatMap((cell) => cell.lines) });
      for (const cell of cells) {
        for (const finding of checkFile(cell, cellEnabled, baseline, file.path)) {
          findings.push({
            ...finding,
            file: file.path,
            cell: cell.cell,
            ...(fileWarned.has(finding.rule) && { level: 'warn' }),
          });
        }
      }
      continue;
    }
    // The whole file is read for the markers, so a marker on an unchanged line counts. Only
    // languages that track multi-line strings pass it on as comment context.
    let wholeFile = null;
    if (isStdinFile) {
      wholeFile = file.lines;
    } else if (options.mode !== 'all' && !isStdin) {
      wholeFile = revision ? readAtRevision(file.path) : readSourceLines(root, file.path);
    }
    if (unusedIgnores) collectUnusedIgnores(file.path, [{ ...file, fenceKnown: true }]);
    // Without the whole file (--stdin) a fence opened above the diff is unseen, so Markdown fences are unknown.
    const fenceKnown = wholeFile !== null || options.mode === 'all';
    const markers = markerContext(file.path, wholeFile || file.lines, fenceKnown);
    if (ignoredRulesForFile(markers.lines) === 'all') {
      ignoredFiles += 1;
      continue;
    }
    const sourceLines = tracksMultilineStrings(getRuleExtension(file.path)) ? wholeFile : null;
    const fileEnabled = hasOverrides ? enabledRules(config, file.path) : enabled;
    const fileWarned = hasOverrides ? warnRules(config, file.path) : warned;
    checkedFiles.push(file);
    findings.push(...tagWarnings(
      checkFile({ ...file, sourceLines, markerLines: wholeFile, markerContext: markers, fenceKnown }, fileEnabled, baseline),
      fileWarned,
    ));
  }
  // A commit outside the selected paths is not this package's business: its message is
  // scored only when it touched a selected file.
  const hasPaths = (options.paths || []).length > 0;
  const filesByCommit = hasPaths && base ? getCommitFiles(root, base.sha, head) : null;
  for (const commit of commits) {
    if (filesByCommit && !(filesByCommit.get(commit.sha) || []).some(inPaths)) {
      continue;
    }
    findings.push(...tagWarnings(checkCommit(commit, enabled), warned));
  }

  const addedLines = countScannedLines(checkedFiles);
  baseline?.save(checkedFiles.length);
  const score = scoreFindings(findings, addedLines);
  return {
    base: base ? base.name : null,
    ...(range && { range: range.raw }),
    baseMissing,
    mode: options.mode,
    files: checkedFiles.length,
    skippedLarge: scanStats.skippedLarge,
    ...(baseline && options.updateBaseline === undefined && { baselined: baseline.hidden }),
    ...(unusedIgnores && { unusedIgnores }),
    ignoredFiles,
    notebookWarnings,
    addedLines,
    findings,
    score: score.score,
    label: score.label,
    color: score.color,
  };
}
