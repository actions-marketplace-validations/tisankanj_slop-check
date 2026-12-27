// Prints a result as text for people or as JSON for scripts.
import { createHash } from 'node:crypto';
import { RULES } from './rules.js';
import { badgeMarkdown } from './score.js';

const RULES_BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));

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
  if (result.range) {
    return `changes in ${result.range}`;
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
  return (a.cell ?? 0) - (b.cell ?? 0) || a.line - b.line;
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

function baselineNote(result) {
  if (result.baselined === undefined) return [];
  return [`Baseline hid ${result.baselined} ${result.baselined === 1 ? 'finding' : 'findings'}.`];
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
    out.push(...baselineNote(result));
    if (result.ignoredFiles > 0) {
      out.push(`${result.ignoredFiles} ${result.ignoredFiles === 1 ? 'file' : 'files'} skipped by file markers or Git attributes.`);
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
    const location = finding.cell
      ? `  cell ${finding.cell}, line ${finding.line}`
      : String(finding.line).padStart(4);
    out.push(findingRow(location, finding, useColor));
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
  out.push(...baselineNote(result));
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
  const rulesRef = options.version ? `v${options.version}` : 'main';
  const rulesById = new Map();
  for (const finding of fileFindings) {
    if (!rulesById.has(finding.rule)) {
      const ruleDef = RULES_BY_ID.get(finding.rule);
      rulesById.set(finding.rule, {
        id: finding.rule,
        shortDescription: { text: ruleDef?.message ?? finding.message },
        defaultConfiguration: { level: sarifLevel(ruleDef?.weight ?? finding.weight) },
        helpUri: `${REPO_URL}/blob/${rulesRef}/docs/rules.md#${finding.rule}`,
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
    range: result.range,
    mode: result.mode,
    files: result.files,
    skippedLarge: result.skippedLarge ?? 0,
    baselined: result.baselined,
    addedLines: result.addedLines,
    findings: result.findings,
  };
  return `${JSON.stringify(output, null, 2)}\n`;
}

// GitHub rejects comments over 65536 characters.
const MAX_REPORT_LENGTH = 60000;

// A fence longer than any backtick run in the text, so file names cannot close it.
function codeFence(text) {
  let longest = 0;
  for (const run of text.match(/`+/g) || []) {
    longest = Math.max(longest, run.length);
  }
  return '`'.repeat(Math.max(3, longest + 1));
}

function shortenReport(result, fullReport) {
  const { findings } = result;
  const footer = `... report cut short; see the full report ${fullReport}.`;
  const lines = [countBySeverity(findings), ...baselineNote(result), ''];
  let remaining = MAX_REPORT_LENGTH - lines.join('\n').length - 1 - footer.length;
  for (const finding of [...findings].sort((a, b) => b.weight - a.weight)) {
    const place = finding.cell ? ` cell ${finding.cell}, line ${finding.line}` : `:${finding.line}`;
    const location = finding.file ? `${finding.file}${place}` : `commit ${finding.commit}`;
    const row = `${location}  ${finding.rule}  ${finding.message}`;
    if (row.length + 1 > remaining) {
      break;
    }
    lines.push(row);
    remaining -= row.length + 1;
  }
  lines.push(footer);
  return lines.join('\n');
}

function ruleDocLinks(findings, docsUrl) {
  const rules = [...new Set(findings.map((finding) => finding.rule))];
  return rules.map((rule) => `[\`${rule}\`](${docsUrl}#${encodeURIComponent(rule)})`).join(', ');
}

// The Action's job summary and pull request comment, and `--format markdown` for the same report
// on other hosts. `marker` is the hidden first line the Action finds its own comment by.
export function formatMarkdown(result, options = {}) {
  const version = options.version;
  const docsUrl = options.docsUrl ?? (version ? `${REPO_URL}/blob/v${version}/docs/rules.md` : `${REPO_URL}/blob/main/docs/rules.md`);
  const fullText = formatText(result, { color: false, allHint: false });
  const text = fullText.length > MAX_REPORT_LENGTH ? shortenReport(result, options.fullReport ?? 'in the text output') : fullText;
  const fence = codeFence(text);
  const lines = [];
  if (options.marker) {
    lines.push(options.marker);
  }
  lines.push(
    `### Slop score: ${result.score}/100 (${result.label})`,
    '',
    `${fence}text`,
    text.trimEnd(),
    fence,
    '',
  );
  if (result.findings.length > 0) {
    lines.push(`Rules: ${ruleDocLinks(result.findings, docsUrl)}`, '');
  }
  lines.push(badgeMarkdown(result.score, result.color), '');
  return lines.join('\n');
}
