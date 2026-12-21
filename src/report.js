// Prints a result as text for people or as JSON for scripts.
import { createHash } from 'node:crypto';

const RULE_COLUMN = 24;
const COLORS = { bold: 1, dim: 2, red: 31, green: 32, yellow: 33 };
const SCORE_COLORS = { brightgreen: 'green', green: 'green', yellow: 'yellow', orange: 'yellow', red: 'red' };

function paint(text, color, useColor) {
  return useColor ? `\x1b[${COLORS[color]}m${text}\x1b[0m` : text;
}

function describeScope(result) {
  if (result.mode === 'all') {
    return 'all tracked files';
  }
  if (result.mode === 'staged') {
    return 'staged changes';
  }
  if (result.mode === 'stdin') {
    return 'diff from stdin';
  }
  if (result.mode === 'commit-msg') {
    return 'commit message';
  }
  if (result.baseMissing) {
    return 'uncommitted changes (no base branch found)';
  }
  return result.base ? `changes since ${result.base}` : 'uncommitted changes';
}

function findingRow(lineNumber, finding, useColor) {
  return `${lineNumber}  ${paint(finding.rule.padEnd(RULE_COLUMN), 'dim', useColor)}${finding.message}`;
}

function byFileThenLine(a, b) {
  if (a.file !== b.file) {
    return a.file < b.file ? -1 : 1;
  }
  return a.line - b.line;
}

export function countBySeverity(findings) {
  let high = 0;
  let medium = 0;
  let low = 0;
  for (const finding of findings) {
    if (finding.weight >= 5) {
      high += 1;
    } else if (finding.weight >= 3) {
      medium += 1;
    } else {
      low += 1;
    }
  }
  return `${high} high, ${medium} medium, ${low} low.`;
}

export function formatText(result, options) {
  const useColor = options.color;
  const fileWord = result.files === 1 ? 'file' : 'files';
  let lineWord = result.addedLines === 1 ? 'line' : 'lines';
  if (result.mode !== 'all' && result.mode !== 'commit-msg') {
    lineWord = `added ${lineWord}`;
  }
  const counts = result.mode === 'commit-msg'
    ? `${result.addedLines} ${lineWord}`
    : `${result.files} ${fileWord}, ${result.addedLines} ${lineWord}`;
  const out = [`slop-check  ${describeScope(result)}  ${counts}`, ''];

  if (result.addedLines === 0 && result.findings.length === 0) {
    // The Action, --stdin and --commit-msg have no --all mode to suggest (#91, #193, #45).
    const showAllHint = options.allHint !== false && result.mode !== 'stdin' && result.mode !== 'commit-msg';
    out.push(showAllHint ? 'Nothing to check. Use --all to check every tracked file.' : 'Nothing to check.');
    if (result.ignoredFiles > 0) {
      out.push(`${result.ignoredFiles} ${result.ignoredFiles === 1 ? 'file' : 'files'} skipped by slop-check-ignore-file.`);
    }
    if (result.skippedLarge > 0) {
      out.push(`${result.skippedLarge} ${result.skippedLarge === 1 ? 'file' : 'files'} skipped: over 1 MiB.`);
    }
    out.push('');
    return out.join('\n');
  }

  const fileFindings = result.findings.filter((finding) => finding.file);
  fileFindings.sort(byFileThenLine);
  let currentFile = null;
  for (const finding of fileFindings) {
    if (finding.file !== currentFile) {
      if (currentFile !== null) {
        out.push('');
      }
      out.push(paint(finding.file, 'bold', useColor));
      currentFile = finding.file;
    }
    out.push(findingRow(String(finding.line).padStart(4), finding, useColor));
  }

  let currentCommit = null;
  for (const finding of result.findings.filter((item) => item.commit)) {
    if (finding.commit !== currentCommit) {
      if (currentFile !== null || currentCommit !== null) {
        out.push('');
      }
      out.push(paint(`commit ${finding.commit}`, 'bold', useColor));
      currentCommit = finding.commit;
    }
    out.push(findingRow('    ', finding, useColor));
  }

  if (result.findings.length > 0) {
    out.push('');
  }
  const scoreText = paint(`Slop score: ${result.score}/100  ${result.label}`, SCORE_COLORS[result.color], useColor);
  const summary = result.findings.length === 0 ? 'No slop found.' : countBySeverity(result.findings);
  out.push(scoreText, `${summary}  Run with --badge to add it to your README.`);
  if (result.skippedLarge > 0) {
    out.push(`${result.skippedLarge} ${result.skippedLarge === 1 ? 'file' : 'files'} skipped: over 1 MiB.`);
  }
  // `passed` is false for a --fail-on hit too, and that is not a score-limit
  // failure: the caller says which one bit.
  const overLimit = options.scoreLimitHit ?? (options.maxScore != null && options.passed === false);
  if (options.maxScore != null && overLimit) {
    out.push(paint(`Score ${result.score} is above the limit of ${options.maxScore}.`, 'red', useColor));
  }
  out.push('');
  return out.join('\n');
}

const GITLAB_SEVERITY = [
  [5, 'major'],
  [2, 'minor'],
  [0, 'info'],
];

function gitlabSeverity(weight) {
  for (const [floor, name] of GITLAB_SEVERITY) {
    if ((weight ?? 0) >= floor) return name;
  }
  return 'info';
}

export function formatGitlab(result) {
  const entries = result.findings
    .filter((finding) => finding.file)
    .map((finding) => ({
      description: finding.message,
      check_name: finding.rule,
      fingerprint: createHash('sha256')
        .update(`${finding.rule}:${finding.file}:${finding.line ?? 1}:${finding.message}`)
        .digest('hex'),
      severity: gitlabSeverity(finding.weight),
      location: { path: finding.file, lines: { begin: finding.line ?? 1 } },
    }));
  return `${JSON.stringify(entries, null, 2)}\n`;
}

const SARIF_SCHEMA = 'https://json.schemastore.org/sarif-2.1.0.json';
const REPO_URL = 'https://github.com/tisankanj/slop-check';

// A SARIF `uri` is a URI reference, so a space or `#` in a file name is encoded. The slashes stay.
function sarifUri(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function sarifLevel(weight) {
  if ((weight ?? 0) >= 5) {
    return 'error';
  }
  return (weight ?? 0) >= 3 ? 'warning' : 'note';
}

export function formatSarif(result, options = {}) {
  const fileFindings = result.findings.filter((finding) => finding.file);
  const rulesById = new Map();
  for (const finding of fileFindings) {
    if (!rulesById.has(finding.rule)) {
      rulesById.set(finding.rule, {
        id: finding.rule,
        shortDescription: { text: finding.message },
        defaultConfiguration: { level: sarifLevel(finding.weight) },
        helpUri: `${REPO_URL}/blob/main/docs/rules.md#${finding.rule}`,
      });
    }
  }

  const results = fileFindings.map((finding) => ({
    ruleId: finding.rule,
    level: sarifLevel(finding.weight),
    message: { text: finding.message },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: sarifUri(finding.file) },
          region: { startLine: finding.line ?? 1 },
        },
      },
    ],
  }));

  const log = {
    $schema: SARIF_SCHEMA,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'slop-check',
            ...(options.version ? { version: options.version } : {}),
            informationUri: REPO_URL,
            rules: [...rulesById.values()],
          },
        },
        results,
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
}

export function formatJson(result, options = {}) {
  const maxScore = options.maxScore ?? null;
  const failOn = options.failOn ?? null;
  const passed = options.passed ?? (maxScore === null || result.score <= maxScore);
  const output = {
    score: result.score,
    label: result.label,
    maxScore,
    failOn,
    passed,
    base: result.base,
    mode: result.mode,
    files: result.files,
    skippedLarge: result.skippedLarge ?? 0,
    addedLines: result.addedLines,
    findings: result.findings,
  };
  return `${JSON.stringify(output, null, 2)}\n`;
}
