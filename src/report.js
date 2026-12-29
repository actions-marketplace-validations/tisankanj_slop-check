// Prints a result as text for people or as JSON for scripts.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { RULES } from './rules.js';
import { badgeMarkdown } from './score.js';

const RULES_BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));
const REPO_URL = 'https://github.com/tisankanj/slop-check';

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
  if (result.mode === 'stdin-file') {
    return 'file from stdin';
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
  const warnTag = finding.level === 'warn' ? `${paint('[warn]', 'yellow', useColor)} ` : '';
  return `${lineNumber}  ${paint(finding.rule.padEnd(RULE_COLUMN), 'dim', useColor)}${warnTag}${finding.message}`;
}

function byFileThenLine(a, b) {
  if (a.file !== b.file) {
    return a.file < b.file ? -1 : 1;
  }
  return (a.cell ?? 0) - (b.cell ?? 0) || a.line - b.line;
}

export function severityOf(finding) {
  return finding.weight >= 5 ? 'high' : finding.weight >= 3 ? 'medium' : 'low';
}

export function countSeverities(findings) {
  const counts = { high: 0, medium: 0, low: 0 };
  for (const finding of findings) {
    counts[severityOf(finding)] += 1;
  }
  return counts;
}

function formatSeverityCounts(counts) {
  return `${counts.high} high, ${counts.medium} medium, ${counts.low} low.`;
}

export function countBySeverity(findings) {
  const enforced = findings.filter((finding) => finding.level !== 'warn');
  const warnings = findings.length - enforced.length;
  if (warnings === 0) {
    return formatSeverityCounts(countSeverities(findings));
  }
  const warnText = `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`;
  if (enforced.length === 0) {
    return `${warnText}.`;
  }
  return `${formatSeverityCounts(countSeverities(enforced)).slice(0, -1)} (${warnText}).`;
}

function baselineNote(result) {
  if (result.baselined === undefined) return [];
  const lines = [`Baseline hid ${result.baselined} ${result.baselined === 1 ? 'finding' : 'findings'}.`];
  if (result.staleBaseline > 0) {
    const entries = result.staleBaseline === 1 ? 'entry no longer matches' : 'entries no longer match';
    lines.push(`${result.staleBaseline} baseline ${entries}. Run --update-baseline.`);
  }
  return lines;
}

function suppressedNote(result) {
  if (!(result.suppressed > 0)) return [];
  return [`Markers hid ${result.suppressed} ${result.suppressed === 1 ? 'finding' : 'findings'}.`];
}

function suppressedFilesNote(result) {
  if (!(result.suppressedFiles > 0)) return [];
  return [`${result.suppressedFiles} ${result.suppressedFiles === 1 ? 'file' : 'files'} skipped by file markers.`];
}

// The list `--report-unused-ignores` asks for. Empty when the run did not ask.
export function formatUnusedIgnores(result) {
  if (!result.unusedIgnores) return [];
  if (result.unusedIgnores.length === 0) return ['No unused slop-check-ignore markers.'];
  const rows = result.unusedIgnores.map(({ file, cell, line, marker, rules }) => {
    const place = cell ? `${file} cell ${cell}, line ${line}` : `${file}:${line}`;
    return `  ${[place, '', marker, ...rules].join(' ')}`;
  });
  return ['Unused slop-check-ignore markers and rule ids:', ...rows];
}

function summarize(findings) {
  const rules = new Map();
  const files = new Map();
  for (const { rule, file, weight, level } of findings) {
    if (!rules.has(rule)) rules.set(rule, { rule, findings: 0, warnings: 0, files: new Set() });
    const byRule = rules.get(rule);
    byRule.findings += 1;
    if (level === 'warn') byRule.warnings += 1;
    if (!file) continue;

    byRule.files.add(file);
    if (!files.has(file)) files.set(file, { file, findings: 0, points: 0 });
    const byFile = files.get(file);
    byFile.findings += 1;
    byFile.points += level === 'warn' ? 0 : weight;
  }
  return {
    rules: [...rules.values()]
      .map((row) => ({
        rule: row.rule,
        findings: row.findings,
        files: row.files.size,
        ...(row.warnings > 0 && { warnings: row.warnings }),
      }))
      .sort((a, b) => b.findings - a.findings || (a.rule < b.rule ? -1 : 1)),
    files: [...files.values()]
      .sort((a, b) => b.points - a.points || (a.file < b.file ? -1 : 1))
      .slice(0, 10),
  };
}

function formatStats(findings) {
  const { rules, files } = summarize(findings);
  // An override can warn in some files only, so the mark holds a count.
  const ruleNames = rules.map((row) => (row.warnings ? `${row.rule} [${row.warnings} warn]` : row.rule));
  const width = Math.max(RULE_COLUMN, ...files.map((row) => row.file.length), ...ruleNames.map((name) => name.length));
  function row(name, count, total) {
    return `${name.padEnd(width)}  ${String(count).padStart(8)}  ${String(total).padStart(6)}`;
  }
  const out = [row('Rule', 'Findings', 'Files')];
  rules.forEach((rule, index) => out.push(row(ruleNames[index], rule.findings, rule.files)));
  if (files.length) {
    out.push('', row('File', 'Findings', 'Points'));
    for (const file of files) out.push(row(file.file, file.findings, file.points));
    const hidden = new Set(findings.map((finding) => finding.file).filter(Boolean)).size - files.length;
    if (hidden > 0) out.push(`${hidden} more ${hidden === 1 ? 'file' : 'files'} with findings not shown.`);
  }
  return out;
}

function scopeLine(result, rowFor) {
  const fileWord = result.files === 1 ? 'file' : 'files';
  let lineWord = result.addedLines === 1 ? 'line' : 'lines';
  if (result.mode !== 'all' && result.mode !== 'commit-msg') {
    lineWord = `added ${lineWord}`;
  }
  const counts = result.mode === 'commit-msg'
    ? `${result.addedLines} ${lineWord}`
    : `${result.files} ${fileWord}, ${result.addedLines} ${lineWord}`;
  const scope = rowFor ? escapeLinkText(describeScope(result)) : describeScope(result);
  return `slop-check  ${scope}  ${counts}`;
}

function skippedLargeNote(result) {
  if (!(result.skippedLarge > 0)) return [];
  return [`${result.skippedLarge} ${result.skippedLarge === 1 ? 'file' : 'files'} skipped: over 1 MiB.`];
}

function reportNotes(result) {
  return [...baselineNote(result), ...suppressedNote(result), ...suppressedFilesNote(result), ...skippedLargeNote(result)];
}

export function formatText(result, options) {
  const useColor = options.color;
  const out = [scopeLine(result, options.rowFor), ''];

  if (result.addedLines === 0 && result.findings.length === 0) {
    // The Action, --stdin and --commit-msg have no --all mode to suggest (#91, #193, #45).
    const showAllHint = options.allHint !== false && result.mode !== 'stdin' && result.mode !== 'stdin-file' && result.mode !== 'commit-msg';
    out.push(showAllHint ? 'Nothing to check. Use --all to check every tracked file.' : 'Nothing to check.');
    out.push(...baselineNote(result));
    if (result.ignoredFiles > 0) {
      out.push(`${result.ignoredFiles} ${result.ignoredFiles === 1 ? 'file' : 'files'} skipped by file markers or Git attributes.`);
    } else {
      out.push(...suppressedFilesNote(result));
    }
    out.push(...suppressedNote(result));
    out.push(...skippedLargeNote(result));
    out.push(...formatUnusedIgnores(result));
    out.push('');
    return out.join('\n');
  }

  if (result.findings.length > 0) {
    if (options.stats) {
      out.push(...formatStats(result.findings));
    } else if (options.rowFor) {
      out.push(...linkedFindingLines(result.findings, options.rowFor));
    } else {
      appendFindings(out, result.findings, useColor);
    }
    out.push('');
  }
  const scoreText = paint(`Slop score: ${result.score}/100  ${result.label}`, SCORE_COLORS[result.color], useColor);
  const summary = result.findings.length === 0 ? 'No slop found.' : countBySeverity(result.findings);
  const badgeHint = options.badgeHint === false ? '' : '  Run with --badge to add it to your README.';
  out.push(scoreText, summary + badgeHint);
  out.push(...reportNotes(result));
  // `passed` is false for a --fail-on hit too, and that is not a score-limit
  // failure: the caller says which one bit.
  const overLimit = options.scoreLimitHit ?? (options.maxScore != null && options.passed === false);
  if (options.maxScore != null && overLimit) {
    out.push(paint(`Score ${result.score} is above the limit of ${options.maxScore}.`, 'red', useColor));
  }
  out.push(...formatUnusedIgnores(result));
  out.push('');
  return out.join('\n');
}

function appendFindings(out, findings, useColor) {
  const fileFindings = findings.filter((finding) => finding.file);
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
  for (const finding of findings.filter((item) => item.commit || item.heading)) {
    const heading = finding.heading || `commit ${finding.commit}`;
    if (heading !== currentCommit) {
      if (currentFile !== null || currentCommit !== null) {
        out.push('');
      }
      out.push(paint(heading, 'bold', useColor));
      currentCommit = heading;
    }
    out.push(findingRow('    ', finding, useColor));
  }
}

// GitHub shows 10 annotations per level per step. Two errors are kept free, because the Action
// also prints one for max-score and one for fail-on.
const ANNOTATION_LIMITS = { high: 8, medium: 10, low: 10 };
const ANNOTATION_COMMANDS = { high: 'error', medium: 'warning', low: 'notice' };

export function escapeMessage(value) {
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
  const warnOrder = (a.level === 'warn') - (b.level === 'warn');
  if (warnOrder !== 0) {
    return warnOrder;
  }
  if (a.weight !== b.weight) {
    return b.weight - a.weight;
  }
  if (a.file !== b.file) {
    return a.file < b.file ? -1 : 1;
  }
  return a.line - b.line;
}

let cachedDocsUrl;

export function docsUrl() {
  if (!cachedDocsUrl) {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    cachedDocsUrl = `${REPO_URL}/blob/v${version}/docs/rules.md`;
  }
  return cachedDocsUrl;
}

function ruleDocUrl(rule) {
  return `${docsUrl()}#${encodeURIComponent(rule)}`;
}

// The Action and `--format github` print the same lines. Only `restHint`, the text about the findings
// that were left out, differs, since the command line has no job summary.
export function formatAnnotations(findings, restHint = 'See the job summary for the rest.') {
  const fileFindings = findings.filter((finding) => finding.file && Number.isInteger(finding.line));
  fileFindings.sort(byWeightThenLocation);
  const lines = [];
  const remaining = { ...ANNOTATION_LIMITS };
  for (const finding of fileFindings) {
    // A notebook finding has a cell line, which is not a line of the .ipynb file.
    if (finding.cell) continue;
    const level = finding.level === 'warn' ? 'low' : severityOf(finding);
    if (remaining[level] === 0) continue;
    remaining[level] -= 1;
    const file = escapeProperty(finding.file);
    const title = escapeProperty(finding.rule);
    const doc = finding.custom ? '' : ` ${ruleDocUrl(finding.rule)}`;
    const message = escapeMessage(`${finding.message}${doc}`);
    lines.push(`::${ANNOTATION_COMMANDS[level]} file=${file},line=${finding.line},title=${title}::${message}`);
  }
  if (lines.length < fileFindings.length) {
    lines.push(`slop-check: Annotated ${lines.length} of ${fileFindings.length} file findings. ${restHint}`);
  }
  return lines;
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
  const seen = new Map();
  const entries = result.findings
    .filter((finding) => finding.file)
    .map((finding) => {
      const key = JSON.stringify([finding.rule, finding.file, finding.lineText ?? finding.message]);
      const count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      const input = count === 1 ? key : `${key}:${count}`;
      return {
        description: finding.message,
        check_name: finding.rule,
        fingerprint: createHash('sha256').update(input).digest('hex'),
        severity: finding.level === 'warn' ? 'info' : gitlabSeverity(finding.weight),
        location: { path: finding.file, lines: { begin: finding.line ?? 1 } },
      };
    });
  return `${JSON.stringify(entries, null, 2)}\n`;
}

const SARIF_SCHEMA = 'https://json.schemastore.org/sarif-2.1.0.json';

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
  // A notebook finding has a cell line, which is not a line of the .ipynb file.
  const fileFindings = result.findings.filter((finding) => finding.file && !finding.cell);
  const rulesRef = options.version ? `v${options.version}` : 'main';
  const rulesById = new Map();
  for (const finding of fileFindings) {
    if (!rulesById.has(finding.rule)) {
      const ruleDef = RULES_BY_ID.get(finding.rule);
      rulesById.set(finding.rule, {
        id: finding.rule,
        shortDescription: { text: ruleDef?.message ?? finding.message },
        defaultConfiguration: { level: sarifLevel(ruleDef?.weight ?? finding.weight) },
        ...(ruleDef && { helpUri: `${REPO_URL}/blob/${rulesRef}/docs/rules.md#${finding.rule}` }),
      });
    }
  }

  const results = fileFindings.map((finding) => ({
    ruleId: finding.rule,
    level: finding.level === 'warn' ? 'note' : sarifLevel(finding.weight),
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

function xmlEscape(value) {
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uD800-\uDFFF\uFFFE\uFFFF]/gu, '\uFFFD')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// One test case per file with findings and one per commit with findings. A file
// with several findings holds one <failure> for each, so CI servers show every rule.
// A `"warn"` finding never fails a run, so it goes in <system-out>.
export function formatJunit(result) {
  const files = new Map();
  const commits = new Map();
  for (const finding of result.findings) {
    const groups = finding.file ? files : commits;
    const key = finding.file ?? finding.commit;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(finding);
  }
  const cases = [];
  // Jenkins rejects an empty test suite by default.
  if (result.findings.length === 0) {
    cases.push('<testcase name="slop-check" classname="slop-check"/>');
  }
  let failed = 0;
  for (const [name, findings] of [...files, ...[...commits].map(([commit, found]) => [`commit ${commit}`, found])]) {
    const failures = [];
    const warnings = [];
    for (const finding of findings) {
      const cell = finding.cell ? `:${finding.cell}` : '';
      const where = finding.file ? `${finding.file}${cell}:${finding.line ?? 1} ` : `${name}: `;
      const text = xmlEscape(`${where}${finding.rule}: ${finding.message}`);
      if (finding.level === 'warn') {
        warnings.push(text);
      } else {
        failures.push(`<failure type="${xmlEscape(finding.rule)}" message="${xmlEscape(finding.message)}">${text}</failure>`);
      }
    }
    failed += failures.length > 0 ? 1 : 0;
    const output = warnings.length > 0 ? `<system-out>${warnings.join('\n')}</system-out>` : '';
    cases.push(`<testcase name="${xmlEscape(name)}" classname="slop-check">${failures.join('')}${output}</testcase>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="slop-check" tests="${cases.length}" failures="${failed}">${cases.join('')}</testsuite>\n`;
}

// The public fields of a result, for `--json` and the Node API.
export function jsonFields(result, options = {}) {
  const maxScore = options.maxScore ?? null;
  const failOn = options.failOn ?? null;
  const passed = options.passed ?? (maxScore === null || result.score <= maxScore);
  const fields = {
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
    suppressedFiles: result.suppressedFiles ?? 0,
    baselined: result.baselined,
    staleBaseline: result.staleBaseline,
    suppressed: result.suppressed ?? 0,
    unusedIgnores: result.unusedIgnores,
    addedLines: result.addedLines,
    findings: result.findings.map(({ custom, ...finding }) => ({ ...finding, severity: severityOf(finding) })),
    stats: options.stats ? summarize(result.findings) : undefined,
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

export function formatJson(result, options = {}) {
  return `${JSON.stringify(jsonFields(result, options), null, 2)}\n`;
}

// GitHub rejects comments over 65536 characters.
const MAX_REPORT_LENGTH = 60000;

// A fence longer than any backtick run in the text, so file names cannot close it.
export function codeFence(text) {
  let longest = 0;
  for (const run of text.match(/`+/g) || []) {
    longest = Math.max(longest, run.length);
  }
  return '`'.repeat(Math.max(3, longest + 1));
}

function defaultFindingRow(finding) {
  const place = finding.cell ? ` cell ${finding.cell}, line ${finding.line}` : `:${finding.line}`;
  const location = finding.file ? `${finding.file}${place}` : (finding.heading || `commit ${finding.commit}`);
  const prefix = finding.level === 'warn' ? '[warn] ' : '';
  return `${location}  ${finding.rule}  ${prefix}${finding.message}`;
}

function shortenReport(result, fullReport, {
  limit = MAX_REPORT_LENGTH, size = (text) => text.length, countOmitted = false, rowFor = null,
} = {}) {
  const { findings } = result;
  function footer(shown) {
    const omitted = findings.length - shown;
    const count = countOmitted ? `${omitted} ${omitted === 1 ? 'finding' : 'findings'} not shown; ` : '';
    return `... report cut short; ${count}see the full report ${fullReport}.`;
  }
  const lines = [scopeLine(result, rowFor), '', countBySeverity(findings), ...reportNotes(result)];
  // This list can be long too, so a shortened report only counts it.
  const unused = result.unusedIgnores?.length ?? 0;
  if (unused > 0) {
    lines.push(`${unused} unused slop-check-ignore ${unused === 1 ? 'marker' : 'markers'} not shown.`);
  }
  lines.push('');
  const footerSize = Math.max(size(footer(0)), size(footer(findings.length)));
  // Linked rows need a blank line before the footer to end the list.
  let remaining = limit - size(lines.join('\n')) - (rowFor ? 2 : 1) - footerSize;
  let shown = 0;
  for (const finding of [...findings].sort((a, b) => (a.level === 'warn') - (b.level === 'warn') || b.weight - a.weight)) {
    const row = rowFor ? rowFor(finding) : defaultFindingRow(finding);
    const rowSize = size(row) + 1;
    if (rowSize > remaining) {
      break;
    }
    lines.push(row);
    remaining -= rowSize;
    shown += 1;
  }
  if (rowFor) {
    lines.push('');
  }
  lines.push(footer(shown));
  return lines.join('\n');
}

function escapeLinkText(value) {
  return String(value)
    .replace(/[\r\n]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`/g, '&#96;')
    .replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;')
    .replace(/[\\*_~]/g, '\\$&');
}

function findingLink(linkBase, finding) {
  const base = linkBase.endsWith('/') ? linkBase : `${linkBase}/`;
  const path = finding.file
    .split('/')
    .map((part) => encodeURIComponent(part).replace(/[()]/g, (ch) => (ch === '(' ? '%28' : '%29')))
    .join('/');
  // A cell line is not a line of the .ipynb file, so the link has no line.
  const anchor = finding.cell ? '' : `#L${finding.line ?? 1}`;
  const plain = /\.(?:md|markdown|mdx)$/i.test(finding.file) ? '?plain=1' : '';
  return `${base}${path}${plain}${anchor}`;
}

function linkedFindingRow(finding, linkBase) {
  const warn = finding.level === 'warn' ? '[warn] ' : '';
  if (!finding.file) {
    return `- ${finding.heading || `commit ${finding.commit}`}: ${finding.rule}: ${warn}${finding.message}`;
  }
  const place = finding.cell ? ` cell ${finding.cell}, line ${finding.line}` : `:${finding.line}`;
  return `- [${escapeLinkText(`${finding.file}${place}`)}](${findingLink(linkBase, finding)}) ${finding.rule}: ${warn}${finding.message}`;
}

function linkedFindingLines(findings, rowFor) {
  const fileFindings = findings.filter((finding) => finding.file);
  fileFindings.sort(byFileThenLine);
  const lines = fileFindings.map(rowFor);
  for (const finding of findings.filter((item) => item.commit || item.heading)) {
    lines.push(rowFor(finding));
  }
  return lines;
}

function ruleDocLinks(findings, docsUrl) {
  const rules = [...new Set(findings.map((finding) => finding.rule))];
  return rules
    .map((rule) => (RULES_BY_ID.has(rule) ? `[\`${rule}\`](${docsUrl}#${encodeURIComponent(rule)})` : `\`${rule}\``))
    .join(', ');
}

function renderMarkdown(result, text, options, fence) {
  const version = options.version;
  const docsUrl = options.docsUrl ?? (version ? `${REPO_URL}/blob/v${version}/docs/rules.md` : `${REPO_URL}/blob/main/docs/rules.md`);
  const lines = [];
  if (options.marker) {
    lines.push(options.marker);
    if (options.scoreMarker) {
      lines.push(options.scoreMarker);
    }
  }
  const previous = options.previousScore;
  const was = Number.isInteger(previous) && previous >= 0 && previous <= 100 && previous !== result.score
    ? `, was ${previous}`
    : '';
  lines.push(`### Slop score: ${result.score}/100 (${result.label})${was}`, '');
  const failed = [];
  if (options.scoreLimitHit) failed.push(`\`max-score ${options.maxScore}\``);
  if (options.failOnHit) failed.push(`\`fail-on ${options.failOn}\``);
  if (failed.length) lines.push(`Failed ${failed.join(' and ')}.`, '');
  if (options.configChanged) lines.push('This pull request changes the slop-check config.', '');
  if (fence) {
    lines.push(`${fence}text`, text.trimEnd(), fence, '');
  } else {
    lines.push(text.trimEnd(), '');
  }
  if (result.findings.length > 0) {
    lines.push(`Rules: ${ruleDocLinks(result.findings, docsUrl)}`, '');
  }
  lines.push(badgeMarkdown(result.score, result.color), '');
  return lines.join('\n');
}

// The PR comment and `--format markdown` keep their character limit. The
// Action's job summary instead has a byte limit for the whole Markdown report.
export function formatMarkdown(result, options = {}) {
  const fullReport = options.fullReport ?? 'in the text output';
  // Links do not work inside a code block, so a report with links has no fence.
  const rowFor = options.linkBase && result.findings.length > 0
    ? (finding) => linkedFindingRow(finding, options.linkBase)
    : null;
  const fullText = formatText(result, { color: false, allHint: false, badgeHint: false, rowFor });
  const render = (text, fenceText = text) => renderMarkdown(result, text, options, rowFor ? '' : codeFence(fenceText));
  if (options.maxBytes !== undefined) {
    const full = render(fullText);
    if (Buffer.byteLength(full) <= options.maxBytes) return full;
    // The fence for the full text is at least as long as the shortened one.
    // Reserve its size and the other Markdown parts before selecting rows.
    const overhead = Buffer.byteLength(render('', fullText));
    const text = shortenReport(result, fullReport, {
      limit: options.maxBytes - overhead, size: Buffer.byteLength, countOmitted: true, rowFor,
    });
    return render(text);
  }

  const text = fullText.length > MAX_REPORT_LENGTH ? shortenReport(result, fullReport, { rowFor }) : fullText;
  return render(text);
}
