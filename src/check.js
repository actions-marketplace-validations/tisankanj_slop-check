// Runs the enabled rules over one file's added lines.

import { BLOCK_LINE_STAR, PHP_EXTENSIONS, consumeHeredocLine, findHtmlCommentEnd, getBlockCommentSyntax, getComment, readBladeComments, readBlockLine, readHtmlComments, readSlashComments, readTestCode, scanSlashBlock, trackAfterBlock, tracksMultilineStrings } from './comments.js';
import { getLanguage, getRuleExtension, isBladeFile, isExampleFile, isFixtureFile, isTestFile } from './languages.js';
import { RULES, isMarkdownFile, withoutJsxTextLines } from './rules.js';
import { readStringBlocks } from './string-blocks.js';

// Very long lines are almost always minified or generated code.
export const MAX_LINE_LENGTH = 1000;
const IGNORE_MARKER = 'slop-check-ignore';

// Non-enumerable so --json and the Node API keep the same shape while GitLab fingerprints can hash the line.
export function attachLineText(finding, text) {
  if (typeof text === 'string') {
    Object.defineProperty(finding, 'lineText', { value: text, enumerable: false });
  }
  return finding;
}
const KNOWN_RULE_IDS = new Set(RULES.map((rule) => rule.id));
// Stops before `-->` or `--}}` so a block comment closing without a space keeps the last rule id.
const RULE_WORD = String.raw`([a-z0-9]+(?:-[a-z0-9]+)*)(?=-->|--\}\}|$|[^a-z0-9-])`;
const FIRST_RULE_WORD = new RegExp(`^\\s+${RULE_WORD}`);
// A next-line marker skips the line below it, not its own line.
const NEXT_LINE_MARKER = new RegExp(`${IGNORE_MARKER}-next-line(?![\\w-])`, 'g');
const NEXT_RULE_WORD = new RegExp(`^(?:(\\s*,\\s*)|(\\s+))${RULE_WORD}`);

export function knownIdsFor(customRules = []) {
  return customRules.length > 0 ? new Set([...KNOWN_RULE_IDS, ...customRules.map((rule) => rule.id)]) : KNOWN_RULE_IDS;
}

// The rule ids written after a marker: a Set of ids, or 'all' when the marker names none.
// A line marker, a file marker and a block marker all read their list here (#49).
function ignoredRulesAfter(text, knownRuleIds = KNOWN_RULE_IDS) {
  let rest = text;
  const first = FIRST_RULE_WORD.exec(rest);
  if (!first || !knownRuleIds.has(first[1])) {
    return 'all';
  }
  const ids = new Set([first[1]]);
  rest = rest.slice(first[0].length);
  // An unknown word after a comma is skipped, so a typo does not end the list. A space after
  // that word ends it, so a note such as `empty-catch, the debug-leftover is fine` names no rule.
  let afterUnknown = false;
  while (true) {
    const next = NEXT_RULE_WORD.exec(rest);
    if (!next) {
      break;
    }
    const afterComma = Boolean(next[1]);
    if (afterUnknown && !afterComma) {
      break;
    }
    if (!knownRuleIds.has(next[3])) {
      if (!afterComma) {
        break;
      }
      afterUnknown = true;
    } else {
      afterUnknown = false;
      ids.add(next[3]);
    }
    rest = rest.slice(next[0].length);
  }
  return ids;
}

function ignoredRulesFor(text, knownRuleIds = KNOWN_RULE_IDS) {
  const own = text.replace(NEXT_LINE_MARKER, '');
  const idx = own.indexOf(IGNORE_MARKER);
  if (idx === -1) {
    return null;
  }
  return ignoredRulesAfter(own.slice(idx + IGNORE_MARKER.length), knownRuleIds);
}

// A file or block marker is read only where it starts a line or follows a comment opener
// (`//`, `/*`, `*`, `#`, `--`, `<!--`, `{-`, `{{--`), and only as a whole word. Prose that names the marker
// ("use slop-check-ignore-file to skip"), bold text, quoted names and look-alikes such as
// `slop-check-ignore-endpoint` are not markers. An opener right after a quote or backtick is
// text that talks about a comment (`'// slop-check-ignore-file'`), not a comment (#49).
const AFTER_QUOTE = String.raw`(?<!['"\`][\/*#<!{\[-]{0,4})`;
const COMMENT_OPENER = String.raw`(?:^[ \t]*|${AFTER_QUOTE}(?:\/\/|\/\*|#|--\[\[|--|<!--|\{-|\{\{--)[ \t]*|${AFTER_QUOTE}\*[ \t]+)`;
const markerPattern = (kind) => new RegExp(`${COMMENT_OPENER}${IGNORE_MARKER}-${kind}(?![\\w-])`);
const IGNORE_FILE_PATTERN = markerPattern('file');
const IGNORE_START_PATTERN = markerPattern('start');
const IGNORE_END_PATTERN = markerPattern('end');
const IGNORE_NEXT_LINE_PATTERN = markerPattern('next-line');
// A line marker works anywhere on its line, also in prose that names it. Only one that is written
// like the others is reported as unused.
const IGNORE_LINE_PATTERN = new RegExp(`${COMMENT_OPENER}${IGNORE_MARKER}(?![\\w-])`);
const MARKER_COMMENT = new RegExp(`(?:\\/\\*+[ \\t]*|${COMMENT_OPENER})${IGNORE_MARKER}(?:-(?:file|start|end|next-line))?(?![\\w-]).*?(?:\\*/|--!?>|--\\}\\}|$)`, 'g');
const BLOCK_COMMENTS = [['/*', '*/'], ['<!--', '-->'], ['--[[', ']]'], ['{-', '-}'], ['{{--', '--}}']];
// A start and an end word on one line open no block, even when the end has no opener of its own.
const IGNORE_END_WORD = new RegExp(`${IGNORE_MARKER}-end(?![\\w-])`);

function readMarker(pattern, text, knownRuleIds = KNOWN_RULE_IDS) {
  const match = pattern.exec(text);
  return match ? ignoredRulesAfter(text.slice(match.index + match[0].length), knownRuleIds) : null;
}

function mergeIgnored(first, second) {
  if (!first || !second) {
    return first || second || null;
  }
  if (first === 'all' || second === 'all') {
    return 'all';
  }
  return new Set([...first, ...second]);
}

// File and block markers inside a Markdown example must not affect the surrounding
// document. Keep the line numbers so an outer block still covers the whole example.
// With --stdin a fence opened above the diff is unseen, so every marker counts there.
const EXAMPLE_SCOPE = /slop-check-ignore-(?:file|start|end)(?![\w-])/g;

export function markerContext(path, lines, fenceKnown = true) {
  if (!isMarkdownFile({ extension: getRuleExtension(path) })) {
    return { lines, fenced: null };
  }
  const fenced = markdownFenceLines(lines);
  if (!fenceKnown || !fenced.size) return { lines, fenced };
  const markers = lines.map((line) => {
    if (!fenced.has(line.number) || !line.text.includes(IGNORE_MARKER)) return line;
    return { ...line, text: line.text.replace(EXAMPLE_SCOPE, '') };
  });
  return { lines: markers, fenced };
}

// What the file markers of a file turn off for the whole file: null, 'all' or a Set of rule ids.
export function ignoredRulesForFile(lines, knownRuleIds = KNOWN_RULE_IDS) {
  let ignored = null;
  for (const line of lines) {
    ignored = mergeIgnored(ignored, readMarker(IGNORE_FILE_PATTERN, line.text, knownRuleIds));
    if (ignored === 'all') {
      break;
    }
  }
  return ignored;
}

// Maps the number of each line inside a start/end block to that block: the line of its start
// marker and what it turns off. Blocks do not nest: a second start inside a block does nothing,
// and the first end closes it. A block with no end runs to the end of the file.
function findIgnoredBlocks(lines, knownRuleIds = KNOWN_RULE_IDS) {
  const blocks = new Map();
  let open = null;
  for (const line of lines) {
    const start = readMarker(IGNORE_START_PATTERN, line.text, knownRuleIds);
    const hasEnd = IGNORE_END_PATTERN.test(line.text) || (start && IGNORE_END_WORD.test(line.text));
    if (start && hasEnd) {
      continue;
    }
    if (hasEnd) {
      open = null;
    } else if (start) {
      open = open || { start: line.number, rules: start };
    } else if (open) {
      blocks.set(line.number, open);
    }
  }
  return blocks;
}

// Maps the number of the line below each next-line marker to what it turns off.
function findNextLineIgnored(lines, knownRuleIds = KNOWN_RULE_IDS) {
  const ignored = new Map();
  for (const line of lines) {
    const rules = readMarker(IGNORE_NEXT_LINE_PATTERN, line.text, knownRuleIds);
    if (rules) {
      ignored.set(line.number + 1, mergeIgnored(ignored.get(line.number + 1), rules));
    }
  }
  return ignored;
}

// Every marker in the lines with its line, name, rules and the numbers of the lines it covers. A file
// marker has no `covers`, since it covers them all. `hidesOwnLine` is true for the file and start
// markers, which skip everything on the line they are written on.
function listMarkers(lines, knownRuleIds = KNOWN_RULE_IDS) {
  const markers = [];
  const blockLines = new Map();
  for (const [line, block] of findIgnoredBlocks(lines, knownRuleIds)) {
    if (!blockLines.has(block.start)) blockLines.set(block.start, []);
    blockLines.get(block.start).push(line);
  }
  for (const { number, text } of lines) {
    const add = (name, rules, options) => {
      if (rules) markers.push({ line: number, name: `${IGNORE_MARKER}${name}`, rules, ...options });
    };
    add('-file', readMarker(IGNORE_FILE_PATTERN, text, knownRuleIds), { hidesOwnLine: true });
    if (!IGNORE_END_WORD.test(text)) {
      add('-start', readMarker(IGNORE_START_PATTERN, text, knownRuleIds), { covers: blockLines.get(number) || [], hidesOwnLine: true });
    }
    add('-next-line', readMarker(IGNORE_NEXT_LINE_PATTERN, text, knownRuleIds), { covers: [number + 1] });
    if (IGNORE_LINE_PATTERN.test(text)) {
      add('', ignoredRulesFor(text, knownRuleIds), { covers: [number] });
    }
  }
  return markers;
}

// Cuts the marker comments out of a line. When a block comment goes on above or below the line, its
// opener or closer stays, or the code next to it would be read as a comment.
function cutMarkers(text) {
  return text.replace(MARKER_COMMENT, (comment) => {
    const block = BLOCK_COMMENTS.find(([open]) => comment.startsWith(open));
    if (block) {
      const [open, close] = block;
      const end = comment.indexOf(close, open.length);
      return end === -1 ? open : comment.slice(end + close.length);
    }
    const closed = BLOCK_COMMENTS.find(([, close]) => comment.includes(close));
    return closed ? closed[1] : '';
  });
}

// The findings of a file, or of the cells of a notebook, as a report shows them once the markers on
// some lines are deleted. `isDeleted(part, line)` picks those lines. A line that held only a marker
// goes away as a whole, and each finding keeps the line number it has in the file as it is.
function findingsAfterDeleting(parts, enabled, isDeleted, customRules = []) {
  const knownRuleIds = knownIdsFor(customRules);
  const copies = parts.map((part) => {
    const lines = [];
    const numbers = [];
    for (const line of part.lines) {
      const text = isDeleted(part, line.number) ? cutMarkers(line.text) : line.text;
      if (text !== line.text && text.trim() === '') continue;
      numbers.push(line.number);
      lines.push({ ...line, number: numbers.length, text });
    }
    return { part, lines, numbers };
  });
  const ignored = ignoredRulesForFile(copies.flatMap(({ part, lines }) => markerContext(part.path, lines).lines), knownRuleIds);
  if (ignored === 'all') {
    return [];
  }
  const rules = ignored ? new Set([...enabled].filter((id) => !ignored.has(id))) : enabled;
  return copies.flatMap(({ part, lines, numbers }) => checkFile({ ...part, lines }, rules, undefined, part.path, null, customRules)
    .map(({ rule, line }) => ({ part, rule, line: numbers[line - 1] })));
}

// The rules with a finding on each line of a part when no marker is read. Some rules skip a line that
// ends in a comment, such as a `debugger;` with a marker behind it, so the lines are checked as
// written and with the markers cut out.
function rulesByLine(part, enabled, customRules = []) {
  const byLine = new Map();
  const cut = { ...part, lines: part.lines.map((line) => ({ ...line, text: cutMarkers(line.text) })) };
  for (const version of [part, cut]) {
    for (const { rule, line } of checkFile({ ...version, skipMarkers: true }, enabled, undefined, part.path, null, customRules)) {
      if (!byLine.has(line)) byLine.set(line, new Set());
      byLine.get(line).add(rule);
    }
  }
  return byLine;
}

// The markers that hide no finding, and for a marker with rule ids the ids that hide none. `parts`
// holds the file, or the cells of a notebook, which share their file markers. A finding that two
// markers cover counts for both. An id of a rule that is off is left out, since the marker may be
// needed when the rule is on.
export function findUnusedIgnores(parts, enabled, customRules = []) {
  const knownRuleIds = knownIdsFor(customRules);
  const markers = parts.flatMap((part) => {
    const { lines } = markerContext(part.path, part.lines);
    return listMarkers(lines, knownRuleIds).map((marker) => ({ ...marker, part }));
  });
  if (markers.length === 0) {
    return [];
  }
  const found = new Map(parts.map((part) => [part, rulesByLine(part, enabled, customRules)]));
  const foundAnywhere = new Set([...found.values()].flatMap((byLine) => [...byLine.values()].flatMap((rules) => [...rules])));
  const unused = new Set();
  for (const marker of markers) {
    const byLine = found.get(marker.part);
    if (marker.hidesOwnLine && byLine.has(marker.line)) {
      continue;
    }
    const hidden = marker.covers ? new Set(marker.covers.flatMap((line) => [...(byLine.get(line) || [])])) : foundAnywhere;
    marker.idle = marker.rules === 'all' ? [] : [...marker.rules].filter((id) => enabled.has(id) && !hidden.has(id));
    if (marker.rules === 'all' ? hidden.size === 0 : marker.idle.length > 0) {
      unused.add(marker);
    }
  }
  // Markers that share a line are listed only when all of them can go, so a line is deleted or stays.
  const canGo = (marker) => unused.has(marker) && (marker.rules === 'all' || marker.idle.length === marker.rules.size);
  for (const part of parts) {
    const sameLine = new Map();
    for (const marker of markers.filter((other) => other.part === part)) {
      sameLine.set(marker.line, [...(sameLine.get(marker.line) || []), marker]);
    }
    for (const group of sameLine.values()) {
      if (group.length > 1 && !group.every(canGo)) group.forEach((marker) => unused.delete(marker));
    }
  }
  keepNeededComments(parts, enabled, markers, unused, customRules);
  return [...unused].map(({ part, line, name, idle }) => ({ ...(part.cell && { cell: part.cell }), line, marker: name, rules: idle }));
}

// A marker is also a comment, and a comment can be what makes the code next to it fine, as in an empty
// `catch`. So the unused markers are deleted in a copy, and a marker is taken off the list when a
// finding shows up next to it. In the end, deleting every marker on the list adds no finding.
function keepNeededComments(parts, enabled, markers, unused, customRules = []) {
  const key = ({ rule, line }) => `${rule}:${line}`;
  const before = new Map(parts.map((part) => [part, new Set()]));
  for (const finding of findingsAfterDeleting(parts, enabled, () => false, customRules)) {
    before.get(finding.part).add(key(finding));
  }
  for (;;) {
    // A comment stays when one of its markers or ids is still needed.
    const byLine = new Map(parts.map((part) => [part, new Map()]));
    for (const marker of markers) {
      const goes = unused.has(marker) && (marker.rules === 'all' || marker.idle.length === marker.rules.size);
      const others = byLine.get(marker.part).get(marker.line) || { markers: [], goes: true };
      byLine.get(marker.part).set(marker.line, { markers: [...others.markers, marker], goes: others.goes && goes });
    }
    const isDeleted = (part, line) => Boolean(byLine.get(part).get(line)?.goes);
    const added = findingsAfterDeleting(parts, enabled, isDeleted, customRules).filter((finding) => !before.get(finding.part).has(key(finding)));
    if (added.length === 0) {
      return;
    }
    const size = unused.size;
    for (const { part, line } of added) {
      // The closest marker first, and the one below before the one above, since most rules that care
      // about a comment look down. If it was the other one, the next round finds it.
      for (let distance = 0; distance <= LOOKAHEAD_LINES; distance += 1) {
        const at = [line + distance, line - distance].find((number) => isDeleted(part, number));
        if (at !== undefined) {
          byLine.get(part).get(at).markers.forEach((marker) => unused.delete(marker));
          break;
        }
      }
    }
    // No marker is close enough to be the reason, so none of them is known to be safe to delete.
    if (unused.size === size) {
      unused.clear();
      return;
    }
  }
}

const DOC_BLOCK_AFTER_CODE = /(?:^|[;{}),])\s*\/\*[*!]/;

function cleanBlockLine(text) {
  return text.trim().replace(/^\/?\*+/, '').replace(/\*\/\s*$/, '').trim();
}

// The `*` that starts a line, after its indent. Only this one is blanked: a later `*`
// on the line (`* quantity * 2`) is part of the code. A space keeps the columns.
const LEADING_STAR = /^(\s*)\*/;

const PERL_EXTENSIONS = new Set(['pl', 'pm']);
const POD_START = /^=[A-Za-z]/;
const POD_END = /^=cut(?:\s|$)/;
const PERL_END = /^__(?:END|DATA)__[ \t]*$/;

const PYTHON_HEADER = /^(?:async\s+def|def|class)\b/;
const DOCSTRING_OPEN = /^[rRuU]?("""|''')/;
const DOCTEST_PROMPT = /^>>>(?:\s|$)/;
const DOCTEST_CONTINUATION = /^\.\.\.(?:\s|$)/;

function bracketDepth(code) {
  const bare = code.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '');
  return (bare.match(/[([{]/g) || []).length - (bare.match(/[)\]}]/g) || []).length;
}

// Python explains itself in docstrings, not only `#` comments (#38). A triple-quoted
// string right after a `def` or `class` header, or at the top of a module, is read as
// a comment, so the comment rules see it. Doctest lines (`>>>`, and `...` right after
// one) inside it are documentation, so code rules skip them. Any other triple-quoted
// string stays code.
// Returns a step function: the entry for a docstring line, or null for any other line.
function pythonDocstrings() {
  let quote = null;
  let allowed = false;
  let header = false;
  let depth = 0;
  let example = false;
  // A `...` line continues a doctest only right below a `>>>` line; elsewhere it is
  // prose, such as "... rest of the class remains the same".
  function docstringEntry(text) {
    const trimmed = text.trim();
    example = DOCTEST_PROMPT.test(trimmed) || (example && DOCTEST_CONTINUATION.test(trimmed));
    if (trimmed === '' || example) {
      return { comment: null, isCommentLine: false, isDoc: true };
    }
    return { comment: trimmed, isCommentLine: true, isDoc: false, isDocstring: true };
  }

  return (line, contiguous, trimmed, inString) => {
    if (!contiguous) {
      quote = null;
      header = false;
      example = false;
      allowed = line.number === 1;
    }
    if (quote) {
      const end = line.text.indexOf(quote);
      if (end !== -1) {
        quote = null;
      }
      return docstringEntry(end === -1 ? line.text : line.text.slice(0, end));
    }
    if (inString) {
      allowed = false;
      return null;
    }
    const open = allowed ? DOCSTRING_OPEN.exec(trimmed) : null;
    if (open) {
      const rest = trimmed.slice(open[0].length);
      const end = rest.indexOf(open[1]);
      quote = end === -1 ? open[1] : null;
      allowed = false;
      return docstringEntry(end === -1 ? rest : rest.slice(0, end));
    }
    // Blank and `#` lines keep a docstring allowed below them. A header ends where its
    // brackets close; it may span lines, and `class A: pass` holds its body on one line.
    if (trimmed !== '' && !trimmed.startsWith('#')) {
      const code = trimmed.replace(/\s+#.*$/, '');
      if (PYTHON_HEADER.test(trimmed)) {
        header = true;
        depth = 0;
      }
      allowed = false;
      if (header) {
        depth += bracketDepth(code);
        if (depth <= 0) {
          header = false;
          allowed = code.endsWith(':');
        }
      }
    }
    return null;
  };
}

// Whether the HTML comment left open on line `index` goes on below it. A `<!--` in a script string
// or a `{...}` expression is text. Below it comes another `<!--` or nothing, not a `-->`.
function htmlCommentGoesOn(lines, index, wasInComment) {
  const text = lines[index].text.trim();
  const startsLine = wasInComment || text.startsWith('<!--');
  if (startsLine && findHtmlCommentEnd(text, wasInComment ? 0 : 4) === -1) {
    return true;
  }
  for (let i = index + 1; i < lines.length && lines[i].number === lines[i - 1].number + 1; i += 1) {
    const mark = /<!--|--!?>/.exec(lines[i].text);
    if (mark !== null) {
      return mark[0] !== '<!--';
    }
  }
  return false;
}

// Works out which lines are comments, following /* ... */ blocks across lines so
// code examples inside doc comments are not read as code. For Perl files, also
// marks POD blocks (=word ... =cut) and lines at/after __END__ or __DATA__ as
// documentation so code rules skip them. For Python, reads docstrings as comments.
function readComments(fileLines, style, extension = '') {
  const { lines, startsInString, stringLines } = readStringBlocks(fileLines, extension);
  const result = [];
  const isPerl = PERL_EXTENSIONS.has(extension);
  const isBlade = extension === 'blade.php';
  const docstring = extension === 'py' ? pythonDocstrings() : null;
  const block = getBlockCommentSyntax(extension);
  const tracksStrings = tracksMultilineStrings(extension);
  let stringState = null;
  // How many block comments are open. Rust, Kotlin and Scala can have more than one.
  let blockDepth = 0;
  let inDocBlock = false;
  let htmlState = {};
  let bladeState = {};
  let inPod = false;
  let inEnd = false;
  let previousNumber = null;

  for (const [index, line] of lines.entries()) {
    const contiguous = previousNumber !== null && line.number === previousNumber + 1;
    if (!contiguous) {
      blockDepth = 0;
      inDocBlock = false;
      htmlState = {};
      bladeState = {};
      inPod = false;
      stringState = tracksStrings ? { quote: null, interpolation: [], inBlock: false, heredocs: [], blockDepth: 0 } : null;
    }
    const above = result[result.length - 1];
    const afterCode = contiguous && above.comment === null && !above.isDoc;
    previousNumber = line.number;
    const trimmed = line.text.trim();

    if (consumeHeredocLine(line.text, extension, stringState)) {
      result.push({ comment: null, isCommentLine: false, isDoc: false, startsInString: true });
      continue;
    }

    const inString = startsInString[index] || Boolean(stringState?.quote);
    const docstringLine = docstring && docstring(line, contiguous, trimmed, inString);
    if (docstringLine) {
      result.push(docstringLine);
      continue;
    }

    if (isPerl) {
      if (inEnd) {
        result.push({ comment: null, isCommentLine: false, isDoc: true });
        continue;
      }
      if (inPod) {
        result.push({ comment: null, isCommentLine: false, isDoc: true });
        if (POD_END.test(line.text)) {
          inPod = false;
        }
        continue;
      }
      if (PERL_END.test(line.text)) {
        inEnd = true;
        result.push({ comment: null, isCommentLine: false, isDoc: true });
        continue;
      }
      if (POD_START.test(line.text)) {
        inPod = !POD_END.test(line.text);
        result.push({ comment: null, isCommentLine: false, isDoc: true });
        continue;
      }
    }

    if (block) {
      result.push({ ...readBlockLine(line.text, extension, stringState), startsInString: inString });
      continue;
    }

    // Kept apart from `startsInString`, so code rules can skip the line also when it looks like code.
    if (stringLines[index]) {
      result.push({ comment: null, isCommentLine: false, isDoc: false, startsInString: true, isStringLine: true });
      continue;
    }

    if (blockDepth) {
      const { closeAt, depth } = scanSlashBlock(trimmed, 0, extension, blockDepth);
      let comment = cleanBlockLine(line.text);
      let comments;
      if (closeAt !== -1) {
        const beforeClose = cleanBlockLine(trimmed.slice(0, closeAt));
        const afterClose = trimmed.slice(closeAt + 2);
        const trailing = readSlashComments(afterClose, style, extension);
        comment = beforeClose;
        if (trailing.length) {
          comments = [beforeClose, ...trailing];
        }
      }
      result.push({ comment, comments, isCommentLine: true, isDoc: false, isDocComment: inDocBlock });
      blockDepth = depth;
      if (closeAt !== -1) {
        const nextState = stringState ?? { quote: null, interpolation: [], inBlock: false, heredocs: [], blockDepth: 0 };
        trackAfterBlock(trimmed, closeAt, extension, nextState);
        blockDepth = nextState.inBlock || 0;
        inDocBlock = nextState.inDocBlock;
        nextState.inBlock = false;
      }
      continue;
    }
    if (isBlade && !inString) {
      const blade = readBladeComments(line.text, bladeState);
      if (blade.sawBlade) {
        if (blade.isCommentLine) {
          result.push({
            comment: blade.comment,
            comments: blade.comments.length > 1 ? blade.comments : undefined,
            isCommentLine: true,
            isDoc: false,
            startsInString: inString,
          });
          continue;
        }
        const info = {};
        const phpComment = getComment(blade.codeText, style, 'php', stringState, info);
        const phpComments = phpComment !== null ? readSlashComments(blade.codeText, style, 'php', stringState?.quote ?? null) : [];
        const allComments = [...blade.comments, ...(phpComments.length ? phpComments : phpComment !== null ? [phpComment] : [])];
        const trimmedCode = blade.codeText.trimStart();
        if (trimmedCode.startsWith('/*')) {
          blockDepth = scanSlashBlock(trimmedCode, 2, 'php').depth;
          if (blockDepth) inDocBlock = info.isDocComment;
        }
        const codeIsOnlyComment = phpComment !== null && (
          trimmedCode.startsWith('//') || trimmedCode.startsWith('/*') || /^#(?!\[)/.test(trimmedCode)
        );
        result.push({
          comment: allComments[0] ?? null,
          comments: allComments.length > 1 ? allComments : undefined,
          ...(codeIsOnlyComment ? {} : { text: blade.codeText }),
          isCommentLine: codeIsOnlyComment,
          isDoc: false,
          isDocComment: info.isDocComment,
          startsInString: inString,
        });
        continue;
      }
    }
    if (style === 'html') {
      const startsInComment = Boolean(htmlState.inComment);
      const { comments, markupText } = readHtmlComments(line.text, htmlState);
      if (htmlState.inComment && !htmlCommentGoesOn(lines, index, startsInComment)) {
        htmlState = {};
      }
      const comment = comments[0] ?? (startsInComment ? '' : null);
      const isCommentLine = startsInComment || trimmed.startsWith('<!--');
      result.push({ comment, comments, markupText, isCommentLine: comment !== null && isCommentLine, isDoc: false });
      continue;
    }
    const fallbackExtension = isBlade ? 'php' : extension;
    if (!inString && (style === 'slash' || style === 'css') && trimmed.startsWith('/*')) {
      blockDepth = scanSlashBlock(trimmed, 2, fallbackExtension).depth;
    }

    // Outside a tracked block, a `*` line right below plain code continues that code
    // (`price` then `* quantity`), since a comment block would have opened above it (#34).
    // With no code line above, it may sit inside a block the change did not touch.
    const starStyle = style === 'slash' || style === 'css';
    const starIsCode = starStyle && afterCode && trimmed.startsWith('*') && !trimmed.startsWith('*/');
    const info = {};
    const text = starIsCode ? line.text.replace(LEADING_STAR, '$1 ') : line.text;
    const openQuote = stringState?.quote ?? null;
    const comment = style === 'text' ? null : getComment(text, style, fallbackExtension, stringState, info);
    if (blockDepth) inDocBlock = info.isDocComment;
    // Some languages have no multiline string state to track a block that starts after code.
    // The code before it has to end there, so a `/**` in the text of a multiline string does not count.
    if (!stringState && info.opensDocBlock && !blockDepth && DOC_BLOCK_AFTER_CODE.test(trimmed)) {
      blockDepth = 1;
      inDocBlock = true;
    }
    if (stringState?.inBlock) {
      blockDepth = stringState.inBlock;
      inDocBlock = stringState.inDocBlock;
      stringState.inBlock = false;
    }
    const markers = {
      slash: ['//', '/*'],
      css: ['/*'],
      html: ['<!--'],
      hash: ['#'],
      dash: ['--'],
      text: [],
    }[style];
    const startsWithMarker = !inString && (markers.some((marker) => trimmed.startsWith(marker))
      || (PHP_EXTENSIONS.has(fallbackExtension) && /^#(?!\[)/.test(trimmed))
      || (starStyle && !starIsCode && BLOCK_LINE_STAR.test(trimmed)));
    // Every comment on the line, so a second `/* */` or a trailing `//` after one is read too.
    const comments = starStyle && comment !== null ? readSlashComments(line.text, style, fallbackExtension, openQuote) : undefined;
    // In a `*` line with globs such as `src/**/*.js`, the text around them is the real comment.
    if (comments?.length > 1 && !comments.includes(comment)) {
      comments.unshift(comment);
    }
    result.push({ comment, comments, isCommentLine: comment !== null && startsWithMarker, isDoc: false, isDocComment: info.isDocComment, startsInString: inString });
  }
  return result;
}

// Rules that read a block (a Ruby rescue with blank lines in it) need more than one
// line below. Only lines this change also added, in an unbroken run, are returned.
const LOOKAHEAD_LINES = 4;

// The comment lines around line `index` with nothing between them, or null when an earlier line of the
// block is new too, because a rule reads a block once. `above` holds the block over it when only blank
// lines are in between and it has a new line.
function readCommentBlock(lines, comments, index, isNew) {
  // `/* name= */ value,` has code behind the comment.
  const isWhole = (i) => comments[i]?.isCommentLine && !/\*\/\s*\S/.test(lines[i].text);
  const touches = (i) => lines[i]?.number === lines[i - 1]?.number + 1;
  const continuesUp = (i) => i > 0 && touches(i) && isWhole(i - 1);
  const textsOf = (from, to) => comments.slice(from, to).map(({ comment }) => comment ?? '');
  let first = index;
  while (continuesUp(first)) {
    first -= 1;
    if (isNew(lines[first].number)) return null;
  }
  let end = index + 1;
  while (touches(end) && isWhole(end)) {
    end += 1;
  }
  let aboveEnd = first;
  while (aboveEnd > 0 && touches(aboveEnd) && lines[aboveEnd - 1].text.trim() === '') {
    aboveEnd -= 1;
  }
  let aboveFirst = aboveEnd;
  let aboveIsNew = false;
  while (aboveEnd < first && continuesUp(aboveFirst)) {
    aboveFirst -= 1;
    aboveIsNew ||= isNew(lines[aboveFirst].number);
  }
  return { texts: textsOf(first, end), above: aboveIsNew ? textsOf(aboveFirst, aboveEnd) : null };
}

function readLookahead(lines, comments, index) {
  const result = [];
  let expected = lines[index].number + 1;
  for (let i = index + 1; i < lines.length && result.length < LOOKAHEAD_LINES; i += 1) {
    if (lines[i].number !== expected) {
      break;
    }
    result.push({ number: lines[i].number, text: lines[i].text, ...comments[i] });
    expected += 1;
  }
  return result;
}

// How far to look below a line for code, so a long block of comments stays cheap to read.
const MAX_LOOKAHEAD_SCAN = 100;

// The next lines that hold code, skipping blank and comment lines. A catch or
// except handler can sit below a long comment (#447).
function readLookaheadCode(lines, comments, index) {
  const result = [];
  let expected = lines[index].number + 1;
  const end = Math.min(lines.length, index + 1 + MAX_LOOKAHEAD_SCAN);
  for (let i = index + 1; i < end && result.length < LOOKAHEAD_LINES; i += 1) {
    if (lines[i].number !== expected) {
      break;
    }
    expected += 1;
    if (lines[i].text.trim() === '' || comments[i]?.isCommentLine) {
      continue;
    }
    result.push({ number: lines[i].number, text: lines[i].text, ...comments[i] });
  }
  return result;
}

const RUST_TEST_ATTR = /^#\[(?:cfg\(test\)\]|(?:[A-Za-z_][A-Za-z0-9_]*::)*test\s*(?:\(|\]))/;

// Blanks Rust string and char literals and cuts a line comment, so only real braces are
// counted. A lifetime such as `'a` has no closing quote and is left alone.
function rustBraceCode(text) {
  return text
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\(?:u\{[0-9a-fA-F]+\}|.)|[^'\\])'/g, "''")
    .split('//')[0];
}

// Rust keeps unit tests next to the code, in an item under `#[cfg(test)]` (#148),
// `#[test]`, or a runner attribute like `#[tokio::test]` (#170). Marks the lines from
// that attribute to the item's closing brace, or to its `;` when it has no body
// (`mod tests;`). A gap in the line numbers hides the item's end, so it stops there.
function findRustTestLines(lines, comments) {
  const marked = new Set();
  let active = false;
  let opened = false;
  let depth = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (active && lines[i].number !== lines[i - 1].number + 1) {
      active = false;
    }
    const code = comments[i].isCommentLine ? '' : rustBraceCode(lines[i].text);
    if (!active) {
      if (!RUST_TEST_ATTR.test(code.trim())) {
        continue;
      }
      active = true;
      opened = false;
      depth = 0;
    }
    marked.add(i);
    for (const char of code) {
      if (char === '{') {
        depth += 1;
        opened = true;
      } else if (char === '}') {
        depth -= 1;
      } else if (char === ';' && !opened) {
        active = false;
        break;
      }
      if (opened && depth === 0) {
        active = false;
        break;
      }
    }
  }
  return marked;
}

// PHP debug helpers (`dd`, `dump`) are the debug output themselves when they live in a
// wrapper of the same name. Only a `function dd(` or `function dump(` line can prove the
// wrapper. It is read from the whole file when the caller has it; otherwise a declaration
// outside the added lines keeps the call flagged (#31).
const PHP_DEBUG_WRAPPER_START = /(?:^|[^\w$])(?:(?:public|protected|private|static|final|abstract)\s+)*function\s+&?\s*(dd|dump)\s*\(/i;
const PHP_COMMENT_OR_BLOCK = /\/\/|\/\*|#/;

// Blanks strings and cuts a line comment without moving columns, so a wrapper's
// braces line up with the text the rule reads.
function phpCodeLine(text) {
  const blanked = text.replace(/(['"])(?:\\.|(?!\1)[^\\])*\1/g, (literal) => ' '.repeat(literal.length));
  const commentAt = blanked.search(PHP_COMMENT_OR_BLOCK);
  return commentAt === -1 ? blanked : blanked.slice(0, commentAt);
}

// Returns, for each added line, the same-name wrapper bodies that cover it. A body
// runs from its opening `{` to the matching `}`, so a call after that brace on the
// closing line is still outside. A gap in the added lines hides the end of the body,
// so the wrapper is dropped there. PHP heredocs, nowdocs and backtick strings are not
// tracked, so a stray `{` in one keeps the wrapper open to the end of the file.
function findPhpDebugWrappers(lines, comments) {
  const result = lines.map(() => []);
  const frames = [];
  let depth = 0;
  let pending = null;
  let pendingStart = 0;
  let previousNumber = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (previousNumber !== null && line.number !== previousNumber + 1) {
      frames.length = 0;
      depth = 0;
      pending = null;
    }
    previousNumber = line.number;
    if (comments[i].isCommentLine) {
      continue;
    }
    const code = phpCodeLine(line.text);
    const intervals = result[i];
    for (const frame of frames) {
      frame.current = { name: frame.name, start: 0, end: code.length };
      intervals.push(frame.current);
    }
    if (pending !== null) {
      pendingStart = 0;
    } else {
      const start = PHP_DEBUG_WRAPPER_START.exec(code);
      if (start) {
        pending = start[1].toLowerCase();
        pendingStart = start.index;
      }
    }
    for (let at = 0; at < code.length; at += 1) {
      const char = code[at];
      if (char === ';' && pending !== null && at >= pendingStart) {
        pending = null;
      } else if (char === '{') {
        if (pending !== null && at >= pendingStart) {
          const current = { name: pending, start: at, end: code.length };
          intervals.push(current);
          frames.push({ name: pending, base: depth, current });
          pending = null;
        }
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
        while (frames.length > 0 && frames[frames.length - 1].base === depth) {
          frames.pop().current.end = at;
        }
      }
    }
  }
  return result;
}

function commentExtension(info) {
  return isBladeFile(info.path) ? 'blade.php' : info.extension;
}

// In a diff the `function dd(` line is often unchanged. The whole file, when the caller
// has it, still shows the wrapper, so an edit inside it is not flagged (#31).
function readPhpDebugWrappers(file, info, comments) {
  const whole = file.markerLines;
  const matches = whole && file.lines.every(({ number, text }) => whole[number - 1]?.text === text);
  if (!matches) {
    return findPhpDebugWrappers(file.lines, comments);
  }
  const wrappers = findPhpDebugWrappers(whole, readComments(whole, info.style, commentExtension(info)));
  return file.lines.map(({ number }) => wrappers[number - 1]);
}

// HTML, Vue and Svelte files mix markup with `<script>` and `<style>` blocks. Each block is
// read in its own syntax. Markup is page content, not code, so only its `<!-- -->` comments
// are read (#48).
const MARKUP_STYLES = new Set(['html', 'sfc']);
const MARKUP = { style: 'html', extension: 'html', isMarkup: true };
// One object for the whole block, since lines are read together when they share a section.
const FRONTMATTER = { style: 'slash', extension: 'ts', isMarkup: false };
// The `>` may sit on a later line when the attributes wrap.
const SECTION_TAG = /<(script|style)(?=[\s>/]|$)([^>]*)(>?)/i;
const SCRIPT_LANGS = new Set(['ts', 'tsx', 'jsx']);
// A script whose `type` is not JavaScript holds data (`application/ld+json`) or a template
// (`text/x-template`), so it is read like the markup around it.
const SCRIPT_TYPE = /\btype\s*=\s*["']?([\w/+.-]+)/i;
const JAVASCRIPT_TYPES = /^(module|(text|application)\/(javascript|ecmascript|babel|typescript))$/i;

function sectionFor(tag, attributes, isAstro = false) {
  const lang = /\blang\s*=\s*["']?(\w+)/i.exec(attributes)?.[1].toLowerCase();
  if (tag.toLowerCase() === 'script') {
    const type = SCRIPT_TYPE.exec(attributes)?.[1];
    if (type && !JAVASCRIPT_TYPES.test(type)) {
      return MARKUP;
    }
    const extension = lang === 'js' ? 'js' : SCRIPT_LANGS.has(lang) ? lang : (isAstro ? 'ts' : 'js');
    return { style: 'slash', extension, isMarkup: false };
  }
  if (lang === 'scss' || lang === 'less') {
    return { style: 'slash', extension: lang, isMarkup: false };
  }
  return { style: 'css', extension: 'css', isMarkup: false };
}

function openBlock(name, attributes, isAstro = false) {
  // Astro closes `<script src="/x.js" />` and `<style is:global />` on the spot.
  if (isAstro && /\/\s*$/.test(attributes)) {
    return null;
  }
  return { section: sectionFor(name, attributes, isAstro), close: new RegExp(`</${name}\\s*>`, 'i') };
}

// Astro reads the part between the first two `---` lines at the top of the file as TypeScript.
function astroFrontmatterEnd(lines) {
  if (lines[0]?.number !== 1 || !/^\uFEFF?---\s*$/.test(lines[0].text)) {
    return -1;
  }
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].number !== lines[i - 1].number + 1) return -1;
    if (/^---\s*$/.test(lines[i].text)) {
      return i;
    }
  }
  return -1;
}

// A line that holds a `<script>` or `<style>` tag counts as markup, so a block that opens and
// closes on one line is markup too. One line can close a block and open the next one. A tag
// inside an HTML comment is commented out, so it opens nothing.
function findMarkupSections(lines, extension = '') {
  const sections = [];
  const isAstro = extension === 'astro';
  const frontmatterEnd = isAstro ? astroFrontmatterEnd(lines) : -1;
  let open = null;
  let opener = null;
  let htmlState = {};
  for (const [index, { text }] of lines.entries()) {
    if (frontmatterEnd !== -1 && index > 0 && index < frontmatterEnd) {
      sections.push(FRONTMATTER);
      continue;
    }
    const wasInComment = Boolean(htmlState.inComment);
    if (open !== null && !open.close.test(text)) {
      sections.push(open.section);
      continue;
    }
    sections.push(MARKUP);
    let at = 0;
    while (at < text.length) {
      if (open !== null) {
        const close = open.close.exec(text.slice(at));
        if (close === null) {
          break;
        }
        at += close.index + close[0].length;
        open = null;
      } else if (opener !== null) {
        // An opening tag can wrap its attributes over several lines.
        const end = text.indexOf('>', at);
        opener.attributes += ` ${text.slice(at, end === -1 ? text.length : end)}`;
        if (end === -1) {
          break;
        }
        at = end + 1;
        open = openBlock(opener.name, opener.attributes, isAstro);
        opener = null;
      } else {
        const tag = SECTION_TAG.exec(text.slice(at));
        readHtmlComments(text.slice(at, tag === null ? text.length : at + tag.index), htmlState);
        if (tag === null) {
          break;
        }
        if (htmlState.inComment) {
          const end = findHtmlCommentEnd(text, at + tag.index);
          if (end === -1) {
            break;
          }
          htmlState.inComment = false;
          at = end;
          continue;
        }
        htmlState = {};
        at += tag.index + tag[0].length;
        if (tag[3]) {
          open = openBlock(tag[1], tag[2], isAstro);
        } else {
          opener = { name: tag[1], attributes: tag[2] };
        }
      }
    }
    if (htmlState.inComment && !htmlCommentGoesOn(lines, index, wasInComment)) {
      htmlState = {};
    }
  }
  return sections;
}

function readMarkupLineData(lines, needsCode, extension = '') {
  const sections = findMarkupSections(lines, extension);
  const data = [];
  let start = 0;
  for (let end = 1; end <= lines.length; end += 1) {
    if (end < lines.length && sections[end] === sections[start]) {
      continue;
    }
    const part = lines.slice(start, end);
    const { style, extension, isMarkup } = sections[start];
    const partData = readComments(part, style, extension);
    const isScript = !isMarkup && style === 'slash';
    const code = needsCode && isScript ? readTestCode(part, extension) : null;
    const jsxCode = code ? withoutJsxTextLines(code, extension) : null;
    partData.forEach((entry, index) => {
      if (!needsCode) {
        data.push({ ...entry, isMarkup, blockExtension: extension });
        return;
      }
      data.push({ ...entry, isMarkup, blockExtension: extension, code: code ? code[index] : '', jsxCode: jsxCode ? jsxCode[index] : '' });
    });
    start = end;
  }
  return data;
}

function readAddedLineData(file, info, needsCode) {
  // A hunk inside a `<script>` block needs the lines above it to know it is script.
  const source = MARKUP_STYLES.has(info.style) ? file.markerLines || file.sourceLines : file.sourceLines;
  const useSource = source && file.lines.every(({ number, text }) => source[number - 1]?.text === text);
  const lines = useSource ? source : file.lines;
  if (MARKUP_STYLES.has(info.style)) {
    const markupData = readMarkupLineData(lines, needsCode, info.extension);
    return useSource ? file.lines.map(({ number }) => markupData[number - 1]) : markupData;
  }
  // Unchanged lines supply lexical context, but are not passed to the rules.
  const data = readComments(lines, info.style, commentExtension(info));
  if (needsCode) {
    const code = readTestCode(readStringBlocks(lines, info.extension).lines, info.extension);
    const jsxCode = withoutJsxTextLines(code, info.extension);
    for (let i = 0; i < lines.length; i += 1) {
      data[i].code = code[i];
      data[i].jsxCode = jsxCode[i];
    }
  }
  return useSource ? file.lines.map(({ number }) => data[number - 1]) : data;
}

// A line that opens or closes a Markdown code fence, also in a quote or on the first line of a list
// item. The closing fence uses the same mark and at least as many of them, with nothing after it.
// "```js foo```" on one line is inline code, not a fence.
const MARKDOWN_FENCE = /^(?:[\s>]|[-*+]\s|\d{1,9}[.)]\s)*(`{3,}|~{3,})(.*)$/;
// A comment that starts a line, also in a quote or a list item, and goes on below it.
const OPEN_HTML_COMMENT = /^ {0,3}(?:(?:>|[-*+]|\d{1,9}[.)])\s+)*<!--(?!.*-->)/;

// The numbers of the lines inside a fenced code block, fences included. The whole file is needed:
// a diff can add lines inside a fence whose opening line it does not hold.
function markdownFenceLines(lines) {
  const inside = new Set();
  let open = null;
  let quotes = 0;
  let isIndented = false;
  let inComment = false;
  for (const line of lines) {
    const match = MARKDOWN_FENCE.exec(line.text);
    const isClosing = open !== null && match !== null && match[1][0] === open[0]
      && match[1].length >= open.length && match[2].trim() === '';
    // A fence in a quote ends with the quote, and one indented by four spaces ends where the text
    // starts at the margin again, also when nothing closes it.
    if (open !== null && (countQuotes(line.text) < quotes || (isIndented && !isClosing && /^\S/.test(line.text)))) {
      open = null;
    }
    if (open === null) {
      if (inComment) {
        inComment = !line.text.includes('-->');
        continue;
      }
      inComment = OPEN_HTML_COMMENT.test(line.text);
      if (match && !(match[1][0] === '`' && match[2].includes('`'))) {
        open = match[1];
        quotes = countQuotes(line.text);
        isIndented = /^(?: {4}| {0,3}\t)/.test(line.text);
        inside.add(line.number);
      }
      continue;
    }
    inside.add(line.number);
    if (isClosing) {
      open = null;
    }
  }
  return inside;
}

function countQuotes(text) {
  return /^[\s>]*/.exec(text)[0].split('>').length - 1;
}

// Reading the code around strings and comments takes time, so a rule can give the words that
// have to be in the change first.
function readsCode(rule, lines) {
  const needs = rule.needsCode;
  return needs instanceof RegExp ? lines.some(({ text }) => needs.test(text)) : Boolean(needs);
}

// What the rules know about a file, for `appliesTo`.
function fileInfo(path, firstLine = '') {
  return {
    path,
    style: getLanguage(path, firstLine).style,
    extension: getRuleExtension(path, firstLine),
    isTest: isTestFile(path),
    isFixture: isFixtureFile(path),
    isExample: isExampleFile(path),
  };
}

// True when a rule can find something in a file with this path. Rust keeps tests beside the code, so
// a rule for tests can run in any Rust file.
export function ruleRunsOn(rule, path, firstLine = '') {
  const info = fileInfo(path, firstLine);
  if (rule.scope !== 'line') return false;
  return rule.appliesTo(info) || (info.extension === 'rs' && rule.appliesTo({ ...info, isTest: true }));
}

export function checkFile(file, allEnabled, baseline, path = file.path, stats = null, customRules = []) {
  const firstLine = file.firstLine ?? (file.lines[0]?.number === 1 ? file.lines[0].text : '');
  if (!getLanguage(file.path, firstLine)) {
    return [];
  }

  const knownRuleIds = knownIdsFor(customRules);
  // Markers are read from the whole file when the caller has it (`markerLines`), so a marker on
  // an unchanged line counts. `sourceLines` is separate: it only feeds the comment reader.
  const markerLines = file.markerLines || file.sourceLines || file.lines;
  const context = file.markerContext || markerContext(file.path, markerLines, file.fenceKnown);
  const boundaryLines = new Set();
  if (allEnabled.has('source-code-fence') && file.fenceKnown === true) {
    const first = markerLines.find((line) => line.text.trim());
    const last = markerLines.findLast((line) => line.text.trim());
    if (first) boundaryLines.add(first.number);
    if (last) boundaryLines.add(last.number);
  }
  const { fenced } = context;
  const ignoreLines = file.skipMarkers ? [] : context.lines;
  const fileIgnored = file.skipMarkers ? null : mergeIgnored(ignoredRulesForFile(ignoreLines, knownRuleIds), file.fileIgnored || null);
  if (fileIgnored === 'all') {
    return [];
  }
  const blocks = findIgnoredBlocks(ignoreLines, knownRuleIds);
  const nextLine = findNextLineIgnored(ignoreLines, knownRuleIds);

  const info = fileInfo(file.path, firstLine);
  const docInfo = { ...info, style: 'text' };
  const allRules = customRules.length > 0 ? [...RULES, ...customRules] : RULES;
  const rules = allRules.filter((rule) => rule.scope === 'line' && allEnabled.has(rule.id) && rule.appliesTo(info));
  const docRules = rules.filter((rule) => rule.appliesTo(docInfo));
  const testInfo = { ...info, isTest: true };
  const testRules = allRules.filter((rule) => rule.scope === 'line' && allEnabled.has(rule.id) && rule.appliesTo(testInfo));
  const needsCode = rules.some((rule) => readsCode(rule, file.lines))
    || (info.extension === 'rs' && testRules.some((rule) => readsCode(rule, file.lines)));
  const comments = readAddedLineData(file, info, needsCode);
  let newLineNumbers = null;
  const isNewLine = (number) => {
    newLineNumbers ??= new Set(file.lines.map((line) => line.number));
    return newLineNumbers.has(number);
  };
  const contextLines = file.markerLines || file.lines;
  let contextComments = comments;
  let contextIndexByNumber = null;
  if (contextLines !== file.lines) {
    contextComments = MARKUP_STYLES.has(info.style)
      ? readMarkupLineData(contextLines, false, info.extension)
      : readComments(contextLines, info.style, commentExtension(info));
    contextIndexByNumber = new Map(contextLines.map((line, index) => [line.number, index]));
  }
  const debugWrappers = info.extension === 'php' ? readPhpDebugWrappers(file, info, comments) : null;
  const testLines = info.extension === 'rs' && !info.isTest
    ? new Set([...findRustTestLines(contextLines, contextComments)].map((index) => contextLines[index].number))
    : new Set();
  const findings = [];
  const hiddenRulesByLine = new Map();

  for (let i = 0; i < file.lines.length; i += 1) {
    const line = file.lines[i];
    const markerText = file.fenceKnown !== false && fenced?.has(line.number) ? line.text.replace(EXAMPLE_SCOPE, '') : line.text;
    const ownIgnored = file.skipMarkers ? null : ignoredRulesFor(markerText, knownRuleIds);
    const ignored = mergeIgnored(mergeIgnored(ownIgnored, blocks.get(line.number)?.rules), nextLine.get(line.number));
    if (line.text.length > MAX_LINE_LENGTH) {
      continue;
    }
    if (comments[i].isMarkup && comments[i].comment === null) {
      continue;
    }

    // A rule may only look ahead at a line this change also added, right below.
    const following = file.lines[i + 1];
    let next = null;
    if (following && following.number === line.number + 1) {
      next = { number: following.number, text: following.text, ...comments[i + 1] };
    }

    const previous = file.lines[i - 1];
    // A `#` comment right below a docstring starts its own comment; it does not
    // continue the docstring.
    const belowDocstring = i > 0 && comments[i - 1].isDocstring && !comments[i].isDocstring;
    const previousIsComment = Boolean(previous && previous.number === line.number - 1 && comments[i - 1].isCommentLine && !belowDocstring);
    let activeInfo = comments[i].isDoc ? docInfo : info;
    let activeRules = comments[i].isDoc ? docRules : rules;
    if (testLines.has(line.number)) {
      activeInfo = testInfo;
      activeRules = testRules;
    }
    // The line right above in the whole file, when the caller has it. A rule that reads a
    // header (a Python `def test_...:`) needs it; of the comment data it only says if the line is a comment.
    const contextIndex = contextIndexByNumber ? contextIndexByNumber.get(line.number) : i;
    const contextLine = contextIndex === undefined ? null : contextLines[contextIndex - 1];
    const above = contextLine && contextLine.number === line.number - 1
      ? { number: contextLine.number, text: contextLine.text, isCommentLine: contextComments[contextIndex - 1].isCommentLine }
      : null;
    const lookahead = contextIndex === undefined
      ? readLookahead(file.lines, comments, i)
      : readLookahead(contextLines, contextComments, contextIndex);
    // Only a catch header asks for this, so it is read on demand.
    const codeBelow = () => (contextIndex === undefined
      ? readLookaheadCode(file.lines, comments, i)
      : readLookaheadCode(contextLines, contextComments, contextIndex));
    const commentBlock = () => (contextIndex === undefined
      ? readCommentBlock(file.lines, comments, i, isNewLine)
      : readCommentBlock(contextLines, contextComments, contextIndex, isNewLine));
    const text = comments[i].markupText ?? line.text;
    const baseCtx = { text, ...comments[i], previousIsComment, previous: above, next, lookahead, codeBelow, commentBlock, file: activeInfo, debugWrappers: debugWrappers ? debugWrappers[i] : null, inFence: Boolean(fenced && fenced.has(line.number)), fenceKnown: file.fenceKnown, isFileBoundary: boundaryLines.has(line.number) };
    const lineComments = comments[i].comments;
    const contexts = lineComments && lineComments.length > 1
      ? lineComments.map((comment) => ({ ...baseCtx, comment }))
      : [baseCtx];
    const hiddenRules = new Set();
    if (fileIgnored || ignored) {
      for (const rule of activeRules) {
        if (fileIgnored?.has(rule.id) || ignored === 'all' || ignored?.has(rule.id)) {
          hiddenRules.add(rule.id);
        }
      }
    }
    if (stats && hiddenRules.size > 0) {
      hiddenRulesByLine.set(line.number, hiddenRules);
    }
    for (const rule of activeRules) {
      if (!contexts.some((ctx) => rule.check(ctx))) {
        continue;
      }
      if (hiddenRules.has(rule.id)) {
        continue;
      }
      if (baseline?.hides(rule.id, path, line.text)) continue;
      findings.push(attachLineText({ rule: rule.id, weight: rule.weight, message: rule.messageFor?.(activeInfo) ?? rule.message, file: file.path, line: line.number, ...(rule.custom && { custom: true }) }, line.text.trim()));
    }
  }

  if (hiddenRulesByLine.size > 0) {
    const wouldBe = rulesByLine(file, allEnabled, customRules);
    const reported = new Set(findings.map((finding) => `${finding.rule}:${finding.line}`));
    for (const [lineNumber, hidden] of hiddenRulesByLine) {
      const found = wouldBe.get(lineNumber);
      if (!found) continue;
      for (const rule of hidden) {
        if (found.has(rule) && !reported.has(`${rule}:${lineNumber}`)) {
          if (stats) stats.suppressed += 1;
        }
      }
    }
  }

  return findings;
}

// Commit messages are plain text, so only rules that also read markdown apply,
// plus the commit-only rules.
const COMMIT_TEXT = { path: '', style: 'text', extension: '', isTest: false, isExample: false };

const BLOCKQUOTE_TAG = /<(\/?)blockquote(?:\s[^<>]*)?>/gi;

// Takes out every closed `<blockquote>`. One that never closes only names the tag, so the
// author's words below it are still checked.
function withoutBlockquotes(message) {
  const open = [];
  const quotes = [];
  for (const tag of message.matchAll(BLOCKQUOTE_TAG)) {
    const isClosing = tag[1] !== '';
    if (!isClosing) {
      open.push(tag.index);
    } else if (open.length > 0) {
      const start = open.pop();
      // An outer quote covers the ones inside it.
      while (quotes.length > 0 && quotes[quotes.length - 1].start > start) {
        quotes.pop();
      }
      quotes.push({ start, end: tag.index + tag[0].length });
    }
  }

  let text = '';
  let at = 0;
  for (const { start, end } of quotes) {
    text += message.slice(at, start) + '\n';
    at = end;
  }
  return text + message.slice(at);
}

// Unlike `markdownFenceLines()`, a fence that never closes hides nothing here, so the rest of the
// message is still read.
function withoutClosedFences(lines) {
  const kept = [];
  let open = null;
  let start = 0;
  for (const line of lines) {
    kept.push(line);
    const match = MARKDOWN_FENCE.exec(line);
    if (match === null) continue;
    const [, fence, info] = match;
    if (open === null) {
      if (fence[0] === '`' && info.includes('`')) continue;
      open = fence;
      start = kept.length - 1;
    } else if (fence[0] === open[0] && fence.length >= open.length && info.trim() === '') {
      kept.length = start;
      open = null;
    }
  }
  return kept;
}

function readAuthoredLines(message) {
  const [subject, ...body] = withoutBlockquotes(message).split(/\r?\n/);
  // Only the subject can be a title copied by Git.
  const ownSubject = /^(?:fixup|squash|amend)! /.test(subject) ? '' : subject.replace(/^(?:Revert|Reapply) ".*"/, '');
  // Quotes go first, so a fence that opens in a quote cannot hide the author's own words.
  return withoutClosedFences([ownSubject, ...body].filter((line) => !line.trimStart().startsWith('>')));
}

function commitRules(enabled, customRules = []) {
  const allRules = customRules.length > 0 ? [...RULES, ...customRules] : RULES;
  return allRules.filter((rule) => {
    if (!enabled.has(rule.id)) {
      return false;
    }
    return rule.scope === 'commit' || rule.appliesTo(COMMIT_TEXT);
  });
}

function checkMessageLines(lines, rules, makeFinding, stats = null, knownRuleIds = KNOWN_RULE_IDS) {
  const findings = [];
  for (const text of lines) {
    const ignored = ignoredRulesFor(text, knownRuleIds);
    const ctx = { text, comment: null, isCommentLine: false, previousIsComment: false, next: null, file: COMMIT_TEXT };
    for (const rule of rules) {
      if (!rule.check(ctx)) {
        continue;
      }
      if (ignored === 'all' || ignored?.has(rule.id)) {
        if (stats) stats.suppressed += 1;
        continue;
      }
      findings.push(makeFinding(rule));
    }
  }
  return findings;
}

export function checkCommit(commit, enabled, stats = null, customRules = []) {
  return checkMessageLines(readAuthoredLines(commit.message), commitRules(enabled, customRules), (rule) => ({
    rule: rule.id, weight: rule.weight, message: rule.message, commit: commit.sha.slice(0, 7), ...(rule.custom && { custom: true }),
  }), stats, knownIdsFor(customRules));
}

// Pull request titles and descriptions are checked like commit messages, so a quote and the title
// in `Revert "..."` do not count. Lines inside code fences or HTML comments that templates use
// are left out too (#390).
function readPullRequestLines(text) {
  const lines = String(text || '').split(/\r?\n/).map((text, index) => ({ number: index + 1, text }));
  const fenced = markdownFenceLines(lines);
  // A `<!--` right after a backtick is a word in inline code, not a comment. One that never ends
  // hides the rest only at the start of a line, as on GitHub.
  const written = lines.filter((line) => !fenced.has(line.number))
    .map((line) => line.text).join('\n')
    .replace(/(?<!`)<!--[\s\S]*?-->|^ {0,3}<!--[\s\S]*/gm, '');
  return readAuthoredLines(written);
}

export function checkPullRequestText(text, enabled, heading, stats = null, customRules = []) {
  return checkMessageLines(readPullRequestLines(text), commitRules(enabled, customRules), (rule) => ({
    rule: rule.id, weight: rule.weight, message: rule.message, heading, ...(rule.custom && { custom: true }),
  }), stats, knownIdsFor(customRules));
}
