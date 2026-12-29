#!/usr/bin/env node
import { constants, lstatSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { allRules, CONFIG_FILE, enabledRules, loadConfig, loadConfigFile, loadConfigIfInRepo, warnRules } from '../src/config.js';
import { commitExists, findRepoRoot, parseRange, SlopCheckError } from '../src/git.js';
import { checkLimits, SEVERITY_RANK } from '../src/limits.js';
import { describeFile } from '../src/print-config.js';
import { formatAnnotations, formatGitlab, formatJson, formatJunit, formatMarkdown, formatSarif, formatText, formatUnusedIgnores } from '../src/report.js';
import { RULES } from '../src/rules.js';
import { repoPathOf, runCheck } from '../src/run.js';
import { badgeMarkdown } from '../src/score.js';

const HELP = `Usage: slop-check [base] [options]

Checks the lines your branch added for leftovers of unreviewed AI output.

  slop-check               check the current branch against main
  slop-check <base>        check the current branch against <base>
  slop-check <A>..<B>      check commits from merge base of <A> and <B> up to <B>

Options:
  --staged                 check staged changes only
  --commit-msg <file>      check a commit message file (for a commit-msg hook)
  --all                    check every tracked file
  --baseline <file>        with --all, hide findings recorded in a baseline
  --update-baseline <file> with --all, save the current findings as a baseline
  --report-unused-ignores  with --all, list slop-check-ignore markers that hide nothing
  --no-untracked           skip untracked files in branch mode
  --no-commits             skip commit messages in branch and range mode
  --stdin                  read a unified diff from standard input
  --stdin-filename <path>  check one unsaved file from standard input
  --quiet                  print nothing when there are no findings
  --stats                  summarize findings by rule and top 10 files (also with --json)
  --json                   print JSON instead of text
  --badge                  print a README badge for this score
  --format <name>          print a report in gitlab, github, sarif, markdown or junit format
  --output <file>          save the selected report and print text on stdout
  --max-score <n>          exit 1 if the score is above n
  --fail-on <level>        exit 1 if a finding is at or above high, medium or low
  --exit-zero              report failed limits but exit 0
  --config <file>          read this config file, not .slopcheckrc.json in the root
  --ignore <glob>          skip paths matching glob (repeatable)
  --path <path>            check only this file or folder, or a glob (repeatable)
  --rule <id>              run only this rule, ignoring config and overrides (repeatable)
  --list-rules             print every rule with its weight and status (supports --json)
  --print-config <path>    say whether a file is checked, or why not, and which rules are on for it
  --init                   create a starter .slopcheckrc.json in the repository root
  --explain <rule>         explain a rule with examples
  --no-color               disable colour (also set by NO_COLOR)
                           Non-empty FORCE_COLOR enables colour in pipes
                           unless --no-color or NO_COLOR disables it.
  -h, --help               show this help
  -v, --version            show the version
`;

const OPTIONS = {
  staged: { type: 'boolean' },
  'commit-msg': { type: 'boolean' },
  all: { type: 'boolean' },
  baseline: { type: 'string' },
  'update-baseline': { type: 'string' },
  'report-unused-ignores': { type: 'boolean' },
  'no-untracked': { type: 'boolean' },
  'no-commits': { type: 'boolean' },
  stdin: { type: 'boolean' },
  'stdin-filename': { type: 'string' },
  quiet: { type: 'boolean' },
  stats: { type: 'boolean' },
  json: { type: 'boolean' },
  badge: { type: 'boolean' },
  format: { type: 'string' },
  output: { type: 'string' },
  'max-score': { type: 'string' },
  'fail-on': { type: 'string' },
  'exit-zero': { type: 'boolean' },
  config: { type: 'string' },
  ignore: { type: 'string', multiple: true },
  path: { type: 'string', multiple: true },
  rule: { type: 'string', multiple: true },
  'print-config': { type: 'string' },
  init: { type: 'boolean' },
  'list-rules': { type: 'boolean' },
  explain: { type: 'string' },
  'no-color': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

function weightName(weight) {
  if (weight >= 5) {
    return 'high';
  }
  return weight >= 3 ? 'medium' : 'low';
}

function readVersion() {
  const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  return packageJson.version;
}

function initConfig() {
  const file = join(findRepoRoot(process.cwd()), CONFIG_FILE);
  const config = {
    $schema: `https://raw.githubusercontent.com/tisankanj/slop-check/v${readVersion()}/schema/slopcheckrc.schema.json`,
    rules: {},
    ignore: [],
    failOn: 'high',
  };
  try {
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new SlopCheckError(`${file} already exists`);
    }
    throw new SlopCheckError(`could not write ${file}: ${error.message}`);
  }
  return `created ${file}\n`;
}

function loadNamedConfig(file) {
  if (file === '') {
    throw new SlopCheckError('--config needs a config file');
  }
  let repoRoot;
  try {
    repoRoot = findRepoRoot(process.cwd());
  } catch {
    // --stdin and --list-rules work outside a repository. The config's folder is the limit then.
    repoRoot = undefined;
  }
  return loadConfigFile(resolve(process.cwd(), file), file, repoRoot);
}

function printConfigProblems(config) {
  for (const warning of config.warnings) {
    process.stderr.write(`slop-check: warning: ${warning}\n`);
  }
  for (const error of config.errors) {
    process.stderr.write(`slop-check: error: ${error}\n`);
  }
}

function listRules(json, config) {
  const enabled = enabledRules(config);
  const warned = warnRules(config);
  const rules = allRules(config);
  if (json) {
    const version = readVersion();
    const list = rules.map(({ id, weight, message, custom }) => ({
      id,
      weight,
      severity: weightName(weight),
      enabled: enabled.has(id),
      ...(warned.has(id) && { level: 'warn' }),
      ...(custom && { custom: true }),
      message,
      ...(!custom && { docs: `https://github.com/tisankanj/slop-check/blob/v${version}/docs/rules.md#${id}` }),
    }));
    return `${JSON.stringify(list, null, 2)}\n`;
  }
  const rows = [];
  for (const rule of rules) {
    const status = warned.has(rule.id) ? 'warn' : (enabled.has(rule.id) ? 'on' : 'off');
    rows.push(`${rule.id.padEnd(24)}${weightName(rule.weight).padEnd(8)}${status.padEnd(5)}${rule.message}`);
  }
  return `${rows.join('\n')}\n`;
}

function explainRule(ruleId) {
  const rule = RULES.find((item) => item.id === ruleId);
  if (!rule) {
    const validIds = RULES.map((item) => item.id).join(', ');
    throw new SlopCheckError(`unknown rule "${ruleId}". Valid rules: ${validIds}`);
  }
  const docs = readFileSync(new URL('../docs/rules.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const heading = `## ${rule.id}\n`;
  const start = docs.startsWith(heading) ? 0 : docs.indexOf(`\n${heading}`);
  if (start === -1) {
    throw new SlopCheckError(`no documentation found for rule "${rule.id}"`);
  }
  const sectionStart = docs.startsWith(heading) ? 0 : start + 1;
  const next = docs.indexOf('\n## ', sectionStart + heading.length);
  const section = (next === -1 ? docs.slice(sectionStart) : docs.slice(sectionStart, next)).trimEnd();
  return `${section}\n`;
}

// Only `--config` and `--ignore` change the answer, so any other flag is a mistake.
function printConfig(flags, positionals, namedConfig) {
  const other = Object.keys(flags).find((name) => !['print-config', 'config', 'ignore', 'no-color'].includes(name));
  if (other !== undefined || positionals.length > 0) {
    throw new SlopCheckError(`--print-config cannot be used with ${other === undefined ? 'a base' : `--${other}`}`);
  }
  if (flags['print-config'] === '') {
    throw new SlopCheckError('--print-config needs a file');
  }
  const root = findRepoRoot(process.cwd());
  const config = namedConfig || loadConfig(root);
  printConfigProblems(config);
  if (config.errors.length > 0) {
    return 2;
  }
  config.ignore = [...config.ignore, ...(flags.ignore || [])];
  process.stdout.write(describeFile(root, repoPathOf(flags['print-config'], root, process.cwd(), '--print-config'), config));
  return 0;
}

function parseRules(values, config) {
  if (!values) {
    return null;
  }
  const knownIds = allRules(config).map((rule) => rule.id);
  const unique = [];
  for (const ruleId of values) {
    if (!knownIds.includes(ruleId)) {
      throw new SlopCheckError(`unknown rule "${ruleId}". Valid rules: ${knownIds.join(', ')}`);
    }
    if (!unique.includes(ruleId)) {
      unique.push(ruleId);
    }
  }
  return unique;
}

function parseMaxScore(value) {
  if (value === undefined) {
    return null;
  }
  // Number('') is 0 and Number('0x1e') is 30, so only digits count.
  const text = value.trim();
  const number = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(number) || number < 0 || number > 100) {
    throw new SlopCheckError('--max-score must be a whole number from 0 to 100');
  }
  return number;
}

const VALUE_OPTIONS = new Set(['--max-score', '--config', '--ignore', '--rule', '--fail-on', '--baseline', '--update-baseline', '--output', '--stdin-filename', '--print-config']);

// `--commit-msg` takes the file as a positional so pre-commit can run
// `slop-check --commit-msg <user-args...> <file>`, while still allowing
// `--commit-msg=<file>` on the command line.
function parseCliArgs(argv) {
  const args = [];
  let inlineCommitMsg = null;
  let commitMsgCount = 0;
  let afterDoubleDash = false;
  let expectsValue = false;
  for (const arg of argv) {
    if (afterDoubleDash) {
      args.push(arg);
      continue;
    }
    if (expectsValue) {
      expectsValue = false;
      args.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDoubleDash = true;
      args.push(arg);
      continue;
    }
    if (VALUE_OPTIONS.has(arg)) {
      expectsValue = true;
      args.push(arg);
      continue;
    }
    if (arg === '--commit-msg') {
      commitMsgCount += 1;
      args.push(arg);
      continue;
    }
    if (arg.startsWith('--commit-msg=')) {
      commitMsgCount += 1;
      const file = arg.slice('--commit-msg='.length);
      if (file === '') {
        throw new SlopCheckError('--commit-msg needs a commit message file');
      }
      inlineCommitMsg = file;
      args.push('--commit-msg');
      continue;
    }
    args.push(arg);
  }
  if (commitMsgCount > 1) {
    throw new SlopCheckError('use --commit-msg only once');
  }

  let parsed;
  try {
    parsed = parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new SlopCheckError(`${error.message}. Run slop-check --help.`);
  }
  return { flags: parsed.values, positionals: parsed.positionals, inlineCommitMsg };
}

function parseFailOn(value) {
  if (value === undefined) {
    return null;
  }
  const level = value.trim().toLowerCase();
  // `in` also finds inherited keys, so `--fail-on constructor` used a function as the
  // threshold and the run always passed (codex P2 on #200).
  if (!Object.hasOwn(SEVERITY_RANK, level)) {
    throw new SlopCheckError('--fail-on must be high, medium or low');
  }
  return level;
}

function selectedReport(result, flags, options) {
  if (flags.format === 'gitlab') return formatGitlab(result);
  if (flags.format === 'github') {
    const lines = formatAnnotations(result.findings, 'Run slop-check without --format to see the rest.');
    return lines.map((line) => `${line}\n`).join('');
  }
  if (flags.format === 'sarif') return formatSarif(result, { version: readVersion() });
  if (flags.format === 'markdown') return formatMarkdown(result, { ...options, version: readVersion() });
  if (flags.format === 'junit') return formatJunit(result);
  if (flags.json) return formatJson(result, options);
  if (flags.badge) return `${badgeMarkdown(result.score, result.color)}\n`;
  return formatText(result, { ...options, color: false });
}

function writeReport(file, report) {
  try {
    const existing = lstatSync(file, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) {
      throw new SlopCheckError(`--output "${file}" must be a regular file`);
    }
    const flag = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW || 0);
    writeFileSync(file, report, { flag });
  } catch (error) {
    if (error instanceof SlopCheckError) throw error;
    throw new SlopCheckError(`cannot write --output "${file}". Check that the parent folder exists and is writable.`);
  }
}

function withPathHint(message, positionals) {
  const cwd = process.cwd();
  const pathGiven = positionals.some((value) => {
    let info;
    try {
      info = statSync(resolve(cwd, value), { throwIfNoEntry: false });
    } catch {
      return false;
    }
    return (info?.isFile() || info?.isDirectory()) && !commitExists(cwd, value);
  });
  if (!pathGiven) return message;
  return `${message}${message.endsWith('.') ? '' : '.'} To check a file or folder, use --path (repeatable).`;
}

function main() {
  const { flags, positionals, inlineCommitMsg } = parseCliArgs(process.argv.slice(2));

  if (flags.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (flags.version) {
    process.stdout.write(`${readVersion()}\n`);
    return 0;
  }
  if (flags['print-config'] !== undefined) {
    return printConfig(flags, positionals, flags.config === undefined ? null : loadNamedConfig(flags.config));
  }
  const runsNoCheck = flags.init || flags['list-rules'] || flags.explain !== undefined;
  if (flags.rule && runsNoCheck) {
    throw new SlopCheckError('--rule only works with a check, not with --init, --list-rules or --explain');
  }
  if (flags.output !== undefined && runsNoCheck) {
    throw new SlopCheckError('--output only works with a check, not with --init, --list-rules or --explain');
  }
  // The report is written last, so it would replace the baseline this run reads or saves.
  const baselineFile = flags.baseline ?? flags['update-baseline'];
  if (flags.output !== undefined && baselineFile !== undefined && resolve(flags.output) === resolve(baselineFile)) {
    throw new SlopCheckError('--output and the baseline must be two different files');
  }
  if (flags.init) {
    if (flags.config !== undefined) {
      throw new SlopCheckError('--init cannot be used with --config');
    }
    process.stdout.write(initConfig());
    return 0;
  }
  const namedConfig = flags.config === undefined ? null : loadNamedConfig(flags.config);
  if (flags['list-rules']) {
    if (namedConfig) {
      printConfigProblems(namedConfig);
      if (namedConfig.errors.length > 0) {
        return 2;
      }
    }
    process.stdout.write(listRules(flags.json, namedConfig || loadConfigIfInRepo(process.cwd())));
    return 0;
  }
  if (flags.explain !== undefined) {
    process.stdout.write(explainRule(flags.explain));
    return 0;
  }
  if (flags.stdin && (flags.staged || flags.all)) {
    throw new SlopCheckError('--stdin cannot be used with --staged or --all');
  }
  if (flags.stdin && flags['commit-msg']) {
    throw new SlopCheckError('--stdin cannot be used with --commit-msg');
  }
  if (flags.stdin && positionals.length > 0) {
    throw new SlopCheckError('--stdin cannot be used with a base');
  }
  // An empty value from a shell variable would otherwise check the whole folder and score it as one.
  for (const value of flags.path || []) {
    if (value === '') {
      throw new SlopCheckError('--path needs a file or folder');
    }
  }
  if (flags['stdin-filename'] !== undefined) {
    if (flags['stdin-filename'] === '') {
      throw new SlopCheckError('--stdin-filename needs a file name');
    }
    if (flags.stdin) {
      throw new SlopCheckError('--stdin-filename cannot be used with --stdin');
    }
    if (flags.staged || flags.all || flags['commit-msg']) {
      throw new SlopCheckError('--stdin-filename cannot be used with --staged, --all or --commit-msg');
    }
    if (positionals.length > 0) {
      throw new SlopCheckError('--stdin-filename cannot be used with a base');
    }
  }
  const modeCount = [flags.staged, flags.all, flags['commit-msg']].filter(Boolean).length;
  if (modeCount > 1) {
    if (flags.staged && flags.all && !flags['commit-msg']) {
      throw new SlopCheckError('use --staged or --all, not both');
    }
    throw new SlopCheckError('use only one of --staged, --all or --commit-msg');
  }
  // A diff shows only some of the lines, so a marker that hides nothing in it may still be needed.
  if (flags.rule && flags['report-unused-ignores']) {
    throw new SlopCheckError('--rule cannot be used with --report-unused-ignores, which needs every rule');
  }
  if (flags['report-unused-ignores'] && !flags.all) {
    throw new SlopCheckError('--report-unused-ignores only works with --all');
  }
  if (flags['no-commits'] && flags['commit-msg']) {
    throw new SlopCheckError('--no-commits cannot be used with --commit-msg');
  }
  if (flags.rule && flags['update-baseline'] !== undefined) {
    throw new SlopCheckError('--rule cannot be used with --update-baseline');
  }
  let commitMsgFile = null;
  if (flags['commit-msg']) {
    const files = inlineCommitMsg !== null ? [inlineCommitMsg, ...positionals] : positionals;
    if (files.length === 0) {
      throw new SlopCheckError('--commit-msg needs a commit message file');
    }
    if (files.length > 1) {
      throw new SlopCheckError('give one commit message file with --commit-msg');
    }
    commitMsgFile = files[0];
  } else if ((flags.staged || flags.all) && positionals.length > 0) {
    throw new SlopCheckError(withPathHint('a base only works without --staged or --all', positionals));
  } else if (positionals.length > 1) {
    throw new SlopCheckError(withPathHint('give at most one base. Run slop-check --help.', positionals));
  } else if (positionals.length === 1) {
    try {
      parseRange(positionals[0]);
    } catch (error) {
      // `../src` looks like a range with no base.
      error.message = withPathHint(error.message, positionals);
      throw error;
    }
  }
  if (flags.format !== undefined && !['gitlab', 'github', 'sarif', 'markdown', 'junit'].includes(flags.format)) {
    throw new SlopCheckError(`unknown --format "${flags.format}". Use --format gitlab, --format github, --format sarif, --format markdown or --format junit.`);
  }
  if (flags.format && (flags.json || flags.badge)) {
    throw new SlopCheckError('use only one of --format, --json and --badge');
  }
  if (flags.stats && (flags.format || flags.badge)) {
    throw new SlopCheckError('--stats cannot be combined with --badge or --format');
  }
  if (flags.quiet && (flags.format || flags.json || flags.badge)) {
    throw new SlopCheckError('--quiet cannot be combined with --json, --badge or --format');
  }

  const flagMaxScore = parseMaxScore(flags['max-score']);
  const flagFailOn = parseFailOn(flags['fail-on']);
  let config;
  if (namedConfig) {
    config = namedConfig;
  } else if (flags['commit-msg'] || flags.stdin || flags['stdin-filename'] !== undefined) {
    config = loadConfigIfInRepo(process.cwd());
  } else {
    config = loadConfig(findRepoRoot(process.cwd()));
  }
  printConfigProblems(config);
  if (config.errors.length > 0) {
    return 2;
  }
  if (flags.ignore) {
    config.ignore = [...config.ignore, ...flags.ignore];
  }
  const flagRules = parseRules(flags.rule, config);
  if (flagRules) {
    config.onlyRules = flagRules;
  }

  let mode = 'branch';
  if (flags['stdin-filename'] !== undefined) {
    mode = 'stdin-file';
  } else if (flags.stdin) {
    mode = 'stdin';
  } else if (flags.staged) {
    mode = 'staged';
  } else if (flags.all) {
    mode = 'all';
  } else if (flags['commit-msg']) {
    mode = 'commit-msg';
  }
  const diffText = flags.stdin ? readFileSync(0, 'utf8') : undefined;
  const stdinText = flags['stdin-filename'] !== undefined ? readFileSync(0, 'utf8') : undefined;
  let result;
  try {
    result = runCheck({
      baseline: flags.baseline, updateBaseline: flags['update-baseline'],
      cwd: process.cwd(), mode, ref: positionals[0], commitMsg: commitMsgFile, config, diffText, stdinText, stdinFilename: flags['stdin-filename'],
      reportUnusedIgnores: flags['report-unused-ignores'], paths: flags.path, extraIgnores: Boolean(flags.ignore), untracked: !flags['no-untracked'], commits: !flags['no-commits'], output: flags.output,
      notebooks: flags.format !== 'gitlab' && flags.format !== 'github' && flags.format !== 'sarif',
    });
  } catch (error) {
    if (error instanceof SlopCheckError && error.message === `unknown base "${positionals[0]}"`) {
      error.message = withPathHint(error.message, positionals);
    }
    throw error;
  }
  for (const warning of result.notebookWarnings || []) {
    process.stderr.write(`slop-check: warning: ${warning}\n`);
  }
  if (result.baseMissing) {
    process.stderr.write(
      'slop-check: no base branch found, checking uncommitted changes only. Pass a base, for example: slop-check trunk\n',
    );
  }
  // A typo in `--path` would otherwise give a green gate that checked nothing.
  if ((flags.path || []).length > 0 && result.files === 0) {
    process.stderr.write('slop-check: --path selected no files to check\n');
  }
  const maxScore = flagMaxScore === null ? config.maxScore : flagMaxScore;
  const failOn = flagFailOn === null ? config.failOn : flagFailOn;
  const { worst, failOnHit, scoreLimitHit, passed } = checkLimits(result, { maxScore, failOn });
  if (failOnHit) {
    process.stderr.write(`slop-check: a ${worst} finding is at or above --fail-on ${failOn}\n`);
  }
  // The text report already prints the reason. Every other output usually goes to a
  // file in CI, so without this line the job log shows a red step with no explanation.
  const printsTextToStdout = flags.output !== undefined || (!flags.format && !flags.json && !flags.badge);
  if (scoreLimitHit && !printsTextToStdout) {
    process.stderr.write(`slop-check: score ${result.score} is above --max-score ${maxScore}\n`);
  }
  // These outputs have no place for the list.
  if (!printsTextToStdout && (flags.badge || flags.format === 'gitlab' || flags.format === 'github' || flags.format === 'sarif' || flags.format === 'junit')) {
    for (const line of formatUnusedIgnores(result)) {
      process.stderr.write(`${line}\n`);
    }
  }

  const options = { maxScore, failOn, passed, scoreLimitHit, failOnHit, stats: flags.stats };
  if (flags.output !== undefined) {
    writeReport(flags.output, selectedReport(result, flags, options));
  }
  if (!printsTextToStdout) {
    process.stdout.write(selectedReport(result, flags, options));
  } else if (!flags.quiet || result.findings.length > 0 || result.unusedIgnores?.length > 0) {
    const color = !flags['no-color'] && !process.env.NO_COLOR &&
      Boolean(process.stdout.isTTY || process.env.FORCE_COLOR);
    process.stdout.write(formatText(result, { ...options, color }));
  }

  return passed || flags['exit-zero'] ? 0 : 1;
}

// The reader of a pipe (`| head`, `| grep -m1`) closing early is the reader
// choosing to stop, not a failure. Node reports it as an async 'error' event
// on stdout, so the try/catch below never sees it. macOS reports ENOTCONN
// instead of EPIPE when stdout is a socket, as it is for a child started by
// Node's spawn.
process.stdout.on('error', (error) => {
  if (error.code === 'EPIPE' || error.code === 'ENOTCONN') {
    // Keep the code main() already set, so a score above --max-score still exits 1.
    process.exit();
  }
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exit(2);
});

try {
  process.exitCode = main();
} catch (error) {
  if (error instanceof SlopCheckError) {
    process.stderr.write(`slop-check: ${error.message}\n`);
  } else {
    // A crash is a bug in slop-check, so keep the stack trace. It still
    // exits 2, because exit 1 means the score was above --max-score.
    process.stderr.write(`${error.stack ?? error}\n`);
  }
  process.exitCode = 2;
}
