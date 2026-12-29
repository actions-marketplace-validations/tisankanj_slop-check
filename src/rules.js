// Every rule slop-check knows. Each rule looks at one added line (or one line of a
// commit message) and answers yes or no. Weights: high 5, medium 3, low 1.

import { findStop, newLineMemory, skipJsxExpression } from './comments.js';

export const EM_DASH = String.fromCharCode(0x2014);

const HIGH = 5;
const MEDIUM = 3;
const LOW = 1;

const TYPESCRIPT_EXTENSIONS = ['ts', 'tsx', 'mts', 'cts'];
const JAVASCRIPT_EXTENSIONS = ['js', 'jsx', 'mjs', 'cjs', ...TYPESCRIPT_EXTENSIONS, 'vue', 'svelte', 'astro'];

// A test that cannot fail tests nothing (#186). The assertions name the literal
// `true`; `expect(result).toBe(true)` and `assert result` compare a real value
// and stay clean, and `it.todo` is Jest's own way to list a planned test.
// A quoted name may hold escapes, but the two alternatives must not both eat a
// backslash or a long escaped name backtracks exponentially (codex P1 on #199).
const PLACEHOLDER_TEST_ASSERTIONS = [
  // The matcher argument has to be the whole `true` literal: `true?` also matched a
  // variable named `tru`, which can be false (codex P2 on #199).
  /\b(?:expect|assert)\s*\(\s*true\s*\)\.(?:toBe|toEqual|toStrictEqual|toBeTruthy)\s*\(\s*true\s*\)/,
  /\bexpect\s*\(\s*true\s*\)\.toBeTruthy\s*\(\s*\)/,
  /\bexpect\s*\(\s*true\s*\)\.to\.be\.true(?![\w$])/,
  /\bexpect\s*\(\s*true\s*\)\.to\.equal\s*\(\s*true\s*\)/,
  /\bassert(?:\.(?:ok|isTrue))?\s*\(\s*true\s*\)/,
  /\bassertTrue\s*\(\s*true\s*\)/,
  /\bAssert\.(?:True|IsTrue)\s*\(\s*true\s*\)/,
  /\b(?:assert|require)\.True\s*\(\s*[A-Za-z_$][\w$]*\s*,\s*true\s*\)/,
  /\bassert!\s*\(\s*true\s*\)/,
  /\bXCTAssertTrue\s*\(\s*true\s*\)/,
];

// The tracked code view replaces string titles with `""`; a template title with `${...}`
// keeps interpolation tokens after that placeholder until the closing `}`. Bound the
// title scan so it cannot cross the separator into the test body (codex P2 on #199).
// A callback with a parameter is empty too (#487): `({ page }) => {}` and `t => {}` check
// nothing. A `done` or `cb` parameter is the exception, because the test waits for it.
const EMPTY_TEST_CALLBACK = /^\s*(?:async\s*)?(?:\(([^()]*)\)\s*=>|([A-Za-z_$][\w$]*)\s*=>|function\s*\(([^()]*)\))\s*\{\s*\}\s*,?\s*\)/;
const DONE_PARAMETER = /\b_*(?:done|cb|callback)\b/;

function hasPlaceholderTestCall(code) {
  for (const match of code.matchAll(/\b(?:it|test|specify)\s*\(\s*/g)) {
    const start = match.index + match[0].length;
    if (!code.startsWith('""', start)) {
      continue;
    }
    let depth = 0;
    let separator = -1;
    for (let i = start + 2; i < code.length; i += 1) {
      const char = code[i];
      if (char === '"' && code[i + 1] === '"') {
        i += 1;
        continue;
      }
      if (char === '(' || char === '[' || char === '{') {
        depth += 1;
      } else if (char === ')' || char === ']' || char === '}') {
        if (depth === 0) {
          if (char === ')') {
            break;
          }
          continue;
        }
        depth -= 1;
      } else if (char === ',' && depth === 0) {
        separator = i;
        break;
      }
    }
    const callback = separator === -1 ? null : EMPTY_TEST_CALLBACK.exec(code.slice(separator + 1));
    if (callback && !DONE_PARAMETER.test(callback[1] ?? callback[2] ?? callback[3])) {
      return true;
    }
  }
  return false;
}

// Python: a `def test_...` whose whole body is `assert True` (#186). One line cannot tell
// a test body from a helper, a fixture string or a test of a test runner, so the line
// above must be the test header and the lines below must leave its body. A one-line
// `def test_x(): pass` counts only at module or top-level class depth: deeper ones are
// usually fixtures inside a test of unittest or pytest themselves. A `pass` body on its
// own line is not read: skipped tests and abstract hooks are written that way by hand.
const PYTHON_TEST_HEADER = /^(\s*)(?:async\s+)?def\s+test_\w*\s*\([^)]*\)\s*(?:->\s*[^:]+)?:\s*$/;
const PYTHON_ONE_LINE_PASS = /^(\s*)(?:async\s+)?def\s+test_\w*\s*\([^)]*\)\s*(?:->\s*[^:]+)?:\s*pass\s*$/;
const PYTHON_ONLY_STATEMENT = /^\s*(?:assert True|self\.assertTrue\(\s*True\s*\))\s*$/;
const MAX_ONE_LINE_TEST_INDENT = 4;

function indentOf(text) {
  return text.length - text.trimStart().length;
}

function isPlaceholderPythonTest(ctx) {
  const code = codeBeforeComment(ctx.text, '#');
  const oneLine = PYTHON_ONE_LINE_PASS.exec(code);
  if (oneLine) {
    return oneLine[1].length <= MAX_ONE_LINE_TEST_INDENT;
  }
  if (!PYTHON_ONLY_STATEMENT.test(code) || !ctx.previous) {
    return false;
  }
  const header = PYTHON_TEST_HEADER.exec(codeBeforeComment(ctx.previous.text, '#'));
  if (!header || indentOf(ctx.text) <= header[1].length) {
    return false;
  }
  // A comment at the margin does not end the test, so the line after it decides.
  const below = ctx.lookahead.find((line) => line.text.trim() !== '' && !(line.isCommentLine && indentOf(line.text) <= header[1].length));
  return !below || indentOf(below.text) <= header[1].length;
}

// Edit blocks and unresolved Git conflicts left in a file. `=======` alone is not
// flagged: it is also a Markdown heading underline, and the other markers are enough.
const EDIT_MARKER = /^(?:(?:<{7}|>{7}) \w|\*\*\* (?:Begin Patch|End Patch)(?:\s|$)|\*\*\* (?:Update|Add|Delete) File: )/;

// Citation markers copied from a chat window. They mean nothing outside the chat.
const CHAT_CITATIONS = [
  /\boaicite\b/i,
  /【\d+†/,
  /\b(?:filecite|navlist|cite)?(?:turn\d+(?:search|view|news|file)\d+)+\b/i,
];

// Links and paths into a chat code sandbox (ChatGPT /mnt/data, Claude /mnt/user-data/outputs).
// Pasted into a project, the link is dead and the path does not exist.
const SANDBOX_LINK = /\bsandbox:\/(?:\/\/)?mnt\//i;
// A container volume such as `/mnt/data/pg:/var/lib/data` names a real folder.
const SANDBOX_PATH_PREFIX = /^\/mnt\/(?:data|user-data\/outputs)\/(?!.*:\/)/;
const QUOTE_PREFIX = /(?:^|[^\w$])(?:[rRbBuUfFeEnN]|[rR][bBfFuU]|[bBfFuU][rR])$/;

function hasQuotedSandboxPath(text) {
  if (!text.includes('/mnt/')) {
    return false;
  }
  for (let i = 0; i < text.length; i += 1) {
    const quote = text[i];
    if (quote !== '\'' && quote !== '"' && quote !== '`') {
      continue;
    }
    // An apostrophe in prose (`don't`, `users'`) does not open a quoted path.
    if (quote === '\'' && i > 0 && /[A-Za-z]/.test(text[i - 1]) && !QUOTE_PREFIX.test(text.slice(0, i))) {
      continue;
    }
    let openLen = 1;
    if ((quote === '"' || quote === '\'') && text.startsWith(quote.repeat(3), i)) {
      openLen = 3;
    } else if (quote === '`') {
      while (text[i + openLen] === '`') {
        openLen += 1;
      }
    }
    const delimiter = quote.repeat(openLen);
    let j = i + openLen;
    let closed = false;
    while (j < text.length) {
      if (quote !== '`' && openLen === 1 && text[j] === '\\') {
        j += 2;
        continue;
      }
      if (text.startsWith(delimiter, j)) {
        closed = true;
        break;
      }
      j += 1;
    }
    if (!closed) {
      continue;
    }
    const inner = text.slice(i + openLen, j);
    if (SANDBOX_PATH_PREFIX.test(inner) || hasQuotedSandboxPath(inner)) {
      return true;
    }
    i = j + openLen - 1;
  }
  return false;
}

function hasSandboxPath(text) {
  if (!text.includes('/mnt/')) {
    return false;
  }
  return SANDBOX_LINK.test(text) || hasQuotedSandboxPath(text);
}

const PLACEHOLDER_CODE = [
  /^(?:\.{3}|…)\s*[([]?\s*(?:rest of|keep (?:the )?rest)\b/i,
  /^(?:\.{3}|…)\s*[([]?\s*(?:existing|remaining|other|previous|unchanged)\s+(?:code|methods?|functions?|fields?|properties|props|imports?|exports?|styles?|routes?|handlers?|tests?|cases?|steps?|items?|options?|config|configuration|setup|logic|implementation|helpers?|components?|modules?|classes?|types?|interfaces?|endpoints?|rules?|lines?|statements?|checks?|validators?|middleware|hooks?|reducers?|actions?|selectors?|columns?|rows?|tables?|queries|schemas?|models?|views?|templates?|blocks?|sections?|branches?|args?|arguments?|params?|parameters?|vars?|variables?|constants?|definitions?|declarations?|members?|attributes?|entries|values?|keys?|elements?|nodes?|tokens?|patterns?|callbacks?|listeners?|events?|commands?|tasks?|jobs?|stages?|targets?|deps|dependencies|plugins?|presets?|scripts?|files?|paths?|headers?|body|content|markup|html|css|jsx|tsx|stuff)(?:,?\s*[([]?(?:(?:remains?|stays?|is|are|goes)\s+)?(?:the same|unchanged|as[- ]is|here|above|below))?\s*[)\]]?\s*(?:\.{1,3}|…)?$/i,
  // Only the word, as in "... unchanged", or a note between two ellipses, as in "... existing user code ...".
  /^(?:\.{3}|…)\s*[([]?\s*(?:existing|unchanged)\s*[)\]]?$/i,
  /^(?:\.{3}|…)\s*[([]?\s*(?:existing|remaining|other|previous|unchanged)\b[^.…]{0,60}(?:\.{3}|…)\s*[)\]]?$/i,
  // The same leftover worded as a sentence or a bracketed tag (#36). The sentence must end
  // after "the same" or "unchanged", so "rest of the code runs after login" stays quiet.
  /^(?:the\s+)?rest of (?:the|this|your)\s+(?:code|file|component|function|implementation|class|module|method|logic|body|script|page|template)\s+(?:remains|stays|is|are)\s+(?:the same|unchanged|as[- ]is|as before)\s*[.)]?$/i,
  /^[([]\s*(?:(?:\.{3}|…)\s*)?(?:existing|previous|unchanged|other|remaining) code\s*(?:(?:\.{3}|…)\s*)?[)\]]$/i,
  /^todo:?\s*implement(?:\s+(?:this|me|it|here))?\s*\.?$/i,
  /\byour code (?:goes )?here\b/i,
  /\bimplementation goes here\b/i,
];

// Documentation examples often leave out details deliberately.
const OMITTED_CODE = [
  /\b(?:omitted|truncated|shortened|removed|elided)\s+for\s+(?:brevity|clarity)\b/i,
  /^(?:\.{3}|…)?\s*[([]?\s*(?:code|function|method|implementation|logic|imports)\s+(?:unchanged|remains the same|same as (?:above|before))\s*[)\]]?\s*(?:\.{1,3}|…)?$/i,
  /^(?:\.{3}|…)\s*same as before\s*(?:\.{3}|…)$/i,
];

// Kotlin's TODO("...") call. A declaration (fun TODO, class TODO), an annotation (@TODO) and a
// member access (helper.TODO()) are not calls to it.
const KOTLIN_TODO_CALL = /(?<!\b(?:fun|class|object|interface|typealias)\s+)(?<![\w$.@])\bTODO\s*\(/;

const PLACEHOLDER_STUB_BY_EXTENSION = {
  kt: KOTLIN_TODO_CALL,
  kts: KOTLIN_TODO_CALL,
  cs: /\bthrow\s+new\s+(?:(?:global::)?System\.)?NotImplementedException\s*\(/,
};

// Go stub messages an editor or coding tool leaves behind (#652). Only these two
// narrow forms count: `panic("unimplemented")` and `panic("not implemented")` are
// often written on purpose for methods that must never run.
const GO_PLACEHOLDER_PANIC_MESSAGES = new Set(['implement me', 'todo: implement']);

// Plain print calls whose first string starts with a debugging word. For `debug`
// and `here`, only a string that is just the word (`"here"`, `"HERE 2"`,
// `"debug {}"`) or the word followed by `:` or `=` (`"debug: " + user`) counts,
// so `"Run the test suite here"` stays clean. `test` and `testing` count only on
// their own (`"testing"`, `"test 2"`): test runners print `"Testing {}"` and
// `"test {} ... "` as real output.
const DEBUG_PRINT_CALLS = {
  java: String.raw`System\.(?:out|err)\.print(?:ln|f)?`,
  kt: String.raw`(?:System\.(?:out|err)\.)?print(?:ln)?`,
  go: String.raw`(?:(?:fmt|log)\.Print(?:ln|f)?|println|print)`,
  cs: String.raw`Console\.(?:Error\.)?Write(?:Line)?`,
  rb: String.raw`(?:puts|print|pp?)`,
  rs: String.raw`e?print(?:ln)?!`,
  php: String.raw`(?:echo|print|printf|error_log)`,
  swift: String.raw`(?:print|debugPrint|NSLog)`,
  dart: String.raw`(?:print|debugPrint)`,
  // The string can be interpolated, as in `println(s"debug: $user")`.
  scala: String.raw`println(?:\s*\(\s*(?:s|f|raw)(?="))?`,
  ps1: String.raw`Write-(?:Host|Debug)`,
  psm1: String.raw`Write-(?:Host|Debug)`,
};
const DEBUG_PRINT_TEXT = String.raw`[$@]*(["'` + '`' + String.raw`])\s*(?:>>>|(?:debug|here)\b(?:\s*[:=]|(?:\\.|[^A-Za-z\\"'` + '`' + String.raw`])*\1)|(?:testing|test)\b(?:\s*\d+)?[!.]*(?:\\n)?\1)`;
const DEBUG_PRINT_BY_EXTENSION = Object.fromEntries(
  Object.entries(DEBUG_PRINT_CALLS).map(([extension, calls]) => [
    extension,
    new RegExp(String.raw`(?<![\w$.>:])(?:${calls})\s*\(?\s*${DEBUG_PRINT_TEXT}`, 'i'),
  ]),
);
const DEBUG_CONSOLE_LOG = new RegExp(String.raw`\bconsole\.log\s*\(\s*${DEBUG_PRINT_TEXT}`, 'i');
const DEBUG_PYTHON_PRINT = new RegExp(
  String.raw`\bprint\s*\(\s*(?:f["'][^"']*\{[A-Za-z_][\w.]*(?:![rs])?\s*=\s*(?::[^}]*)?\}|f?${DEBUG_PRINT_TEXT})`,
  'i',
);

// Both take arguments, as in `ipdb.set_trace(context=5)`.
const PYTHON_DEBUGGER_CALL = /\b(?:ipdb|pudb)\.set_trace\(/;

const DEBUG_OUTPUT_CODE_ONLY = {
  js: [/^\s*debugger\s*;?\s*$/, /\bconsole\.debug\(/],
  py: [/(?<!\bdef\s+)(?<![\w.])(?:builtins\.)?breakpoint\(\)/, /\bpdb\.set_trace\(\)/],
};
// Other files, such as the script in an HTML page, have no reader for these calls yet.
const DEBUG_OUTPUT_RAW = [...DEBUG_OUTPUT_CODE_ONLY.js, /\bbreakpoint\(\)/, /\bpdb\.set_trace\(\)/];
const DEBUG_OUTPUT_TEXT = [
  /\bconsole\.log\(\s*(['"`])[A-Za-z]\w*:\s*\1\s*,/,
  DEBUG_CONSOLE_LOG,
];

const POWERSHELL_DEBUGGER = /(?:^|[;|{])\s*(?:Wait-Debugger|Set-PSBreakpoint)(?=\s|[;|}]|$)/i;
const DEBUG_BY_EXTENSION = {
  cs: /\bDebugger\.(?:Break|Launch)\s*\(\s*\)/,
  go: /\bruntime\.Breakpoint\s*\(\s*\)/,
  dart: /^\s*debugger\s*\(\s*\)\s*;?\s*$/,
  ps1: POWERSHELL_DEBUGGER,
  psm1: POWERSHELL_DEBUGGER,
  // Python debug prints live inside string literals: the f-string `=` form
  // (`f"{x=}"`) and words such as `here` or `debug` in the printed text.
  py: DEBUG_PYTHON_PRINT,
  rs: /\bdbg!\s*[(\[{]/,
  // `binding.break(do: 'info')` runs a debugger command there.
  rb: /(?:^|[;\s])(?:(?:binding\.(?:pry|irb|break|b)|byebug)(?=\s*(?:$|;|#|if\b|unless\b))|binding\.(?:break|b)\()/,
  php: /(?<!\bfunction\s+)(?<![\w$>:])\b(?:var_dump|dd|dump)\s*\(/i,
};

// Each PHP debug call on a line, with its name, to tell a call covered by a same-name
// wrapper from one that is not (#31).
const PHP_DEBUG_CALL = /(?<!\bfunction\s+)(?<![\w$>:])\b(var_dump|dd|dump)\s*\(/gi;

// `any` before a plain word is prose ("any other day"), unless that word can follow a type.
const TYPESCRIPT_ESCAPES = [
  /(?:\bas any\b|:\s*any\b(?![\w$.]|\s*\())(?!\s+(?!(?:as|extends|instanceof|satisfies)\b|in\s+[\w$.]+\s*(?:[;,)\]}[({&|?=]|$))[A-Za-z])/,
  /\bas\s+unknown\s+as\b/,
  // `any` as a type argument: `Promise<any>`, `Record<string, any>`, `Array<any[]>`. After `extends` it
  // is a constraint, such as `<T extends Schema<any>>`, where often no other type fits.
  /^(?!.*\bextends\b).*<(?:(?:[\w$.[\]'"` ]|\{[^{}]*\}|\([^()]*\)\s*=>)*[,|&])*\s*any(?:\[\])*\s*(?:[,>]|\|(?!\|)|&(?!&))/,
];

const LINT_ESCAPE_EXTENSIONS = [
  ...JAVASCRIPT_EXTENSIONS, 'py', 'go', 'java', 'kt', 'kts', 'cs', 'rb', 'swift', 'rs', 'php',
];
const PHP_BLANKET_IGNORE = /^(?:phpcs:(?:disable|ignore)(?:\s+--.*)?$|phpcs:ignoreFile\b|@phpstan-ignore-(?:next-)?line\b)/;
const ESLINT_BARE_DISABLE = /^eslint-disable(?:-(?:next-)?line)?(?:\s+--.*)?$/;
const PYTHON_BARE_LINT_DISABLE = /^(?:noqa(?:\s*:)?\s*$|pylint:\s*disable\s*=\s*all(?:\s|$|,))/i;
const PYTHON_FILE_NOQA = /^\s*#\s*(?:flake8|ruff):\s*noqa\s*$/i;
const MYPY_IGNORE_ERRORS = /^\s*#\s*mypy:\s*ignore-errors(?:\s*=\s*true)?\s*$/i;
const RUBOCOP_DISABLE_ALL = /^rubocop\s*:\s*disable\s+all(?:\s+--.*)?$/;
const SWIFTLINT_DISABLE_ALL = /^swiftlint:disable(?::(?:next|this|previous))?\s+all$/;
// The blanket lint may sit anywhere in the list. A list with a `reason = "..."` does not match.
const RUST_ALLOW_ALL = /^\s*#!?\s*\[\s*allow\s*\((?=(?:[^)]*,)?\s*(?:warnings|clippy::all)\s*[,)])[\w:\s,]*\)\s*\]/;
const PYTHON_DIRECTIVES = [
  /^type:\s*ignore(?:\s*\[[\w,\s-]+\])?$/,
  /^noqa(?:\s*:\s*(?:[a-z]+\d+(?:[,\s]+[a-z]+\d+)*)?)?$/i,
  /^pylint:\s*disable\s*=\s*[\w-]+(?:\s*,\s*[\w-]+)*$/i,
];
const GO_BARE_NOLINT = /^nolint(?::all)?(?:\s*\/\/.*)?$/;
const KOTLIN_SUPPRESS_ALL = /@(?:file:)?Suppress\s*\(\s*(?:"[^"]*"\s*,\s*)*"ALL"\s*[,)]/;
const JVM_SUPPRESS_ALL = /@SuppressWarnings\s*\(\s*(?:value\s*=\s*)?\{?\s*"all"\s*\}?\s*\)/i;
const CSHARP_BARE_PRAGMA = /^\s*#pragma\s+warning\s+disable\s*$/;

const HISTORY_CHANGE = /^(?:updated|changed|modified|refactored|replaced)\s+(?:to|from)\b/i;
// A past participle also describes the state of a value ("Converted to UTC before we compare"),
// so these three count as an edit only when they name what the edit is for.
const HISTORY_SWAP = /^(?:switched|moved|converted)\s+(?:to|from)\s+(?:use|using|the new)\b/i;
const HISTORY_VERB = /^(?:updated|changed|modified|added|removed|replaced|refactored|fixed)\s+([a-z]\S*)(?:\s+(\S+))?/i;
const HISTORY_NEXT_WORDS = [
  'the', 'a', 'an', 'this', 'that', 'support', 'proper', 'missing', 'new', 'unused', 'extra',
  'redundant', 'old',
];
const HISTORY_ACTION_NOUNS = ['handling', 'logging', 'checking', 'caching', 'parsing', 'rendering', 'tracking', 'limiting', 'testing'];

const NARRATION_PAST_VERBS = 'added|updated|fixed|removed|changed|implemented|created|refactored|modified|replaced|moved|adjusted|ensured|handled|wrapped|extracted|simplified|cleaned|restored|rewritten|switched|introduced|made|renamed|converted|included|optimized|corrected|improved';
const NARRATION_FUTURE_VERBS = 'add|update|fix|remove|change|implement|create|refactor|modify|replace|move|adjust|ensure|handle|wrap|extract|simplify|clean|restore|rewrite|switch|introduce|make|rename|convert|include|optimize|correct|improve';
// The assistant often puts a word such as "also" or "now" before the verb.
const NARRATION_FILLER = String.raw`(?:(?:also|now|just|gone ahead and)\s+)?`;
// Only "Note:" may come before the chat text (#708). Other labels such as "Warning:" do not.
const NARRATION_NOTE_LABEL = String.raw`(?:note:\s*)?`;
// Chat-answer openers are kept narrow: "here's the updated function" is narration,
// but "here's the thing ..." and "here is the complete description" are ordinary
// writing. "Sure," alone also starts a wrapped line such as "(make) sure, ...".
const NARRATION = new RegExp(
  String.raw`^${NARRATION_NOTE_LABEL}(?:let me\b|now let[’']s|as requested|as you requested|(?:i[’']ve|i have)\s+${NARRATION_FILLER}(?:${NARRATION_PAST_VERBS})\b|i[’']ll\s+${NARRATION_FILLER}(?:${NARRATION_FUTURE_VERBS})\b|here(?:[’']s| is) the (?:updated|fixed|corrected|complete|full|final|refactored) (?:code|version|function|file|implementation|component|class|method|script|snippet)\b|sure(?:!|,\s+here\b)|certainly[!,]|hope this helps\b|feel free to (?:modify|adjust|change)\b)`,
  'i',
);

// Read whole lines in Markdown and commit messages. Both can start with
// ordinary prose such as "Let me" or "I've added".
const CHAT_REPLY = new RegExp(
  String.raw`^(?:certainly!|absolutely!|sure! here\b|here(?:[’']s the|\s+is the|[’']s your) (?:updated|revised|complete|improved|polished) (?:version|readme|file|code|document|draft)\b|i hope this helps\b|let me know if you(?:[’']d| would) like (?:me to|any)\b|as an ai (?:language )?model\b)`,
  'i',
);

// After `Sure,` it is always a reply. Without it, the words have to end the line or lead to a colon,
// so `Here is the commit message parser` is prose.
const COMMIT_MESSAGE_INTRO = /^(?:sure[,!]\s+here(?:[’']s| is) (?:the|a) commit message\b|here(?:[’']s| is) (?:the|a) commit message(?:\s*$|\b[^.:]*:))/i;

const DISCLAIMERS = [
  /\bin a real(?:[- ]world)? (?:app|application|project|scenario|system|implementation)\b/i,
  /\bfor (?:demo|demonstration|illustration|illustrative|example) purposes\b/i,
  /\bthis is a (?:simplified|basic|simple|naive) (?:version(?! file\b)|implementation|example)\b/i,
  /\byou (?:may|might) want to (?:add|harden|replace)\b/i,
  /\bin (?:a )?production(?: (?:app|application|environment))?,? you (?:would|should|might)\b/i,
];
// A test file labels its fake with these words, which is why the rule skips them there.
// In the middle of a sentence they can describe real behavior, e.g. "if this is a mock location".
// Rust and Doxygen documentation comments can retain the ! from //! or /*!.
// "TODO(bob):", "@todo", "For now," and the like may come first.
const NOTE_START = String.raw`(?:(?:@?[a-z]+(?: ?[([][^)\]]*[)\]])?:|@[a-z]+|(?:todo|fixme|hack|note|for now|currently)\b)[\s,:*)\]-]*)`;
const TEST_DISCLAIMERS = [new RegExp(String.raw`^[\s!*([-]*${NOTE_START}{0,3}this is a (?:mock|placeholder)\b`, 'i')];

const PLACEHOLDER_VALUES = [
  /your[-_ ]?(?:api[-_ ]?key|secret|token|password)[-_ ]?here/i,
  /(?<![A-Za-z0-9])(?:INSERT|ENTER|PUT|ADD)[-_][A-Z_-]*(?:KEY|TOKEN|SECRET|PASSWORD)[-_]HERE(?![A-Za-z0-9_])/,
  // A verb a screen uses before YOUR_ makes a translation key such as `CHANGE_YOUR_PASSWORD`, not
  // a blank (#459). `sk_live_YOUR_KEY` and `PASTE_YOUR_TOKEN` are still blanks.
  /(?<![A-Za-z0-9])(?<!(?:CHANGE|CHECK|CHOOSE|CONFIRM|CREATE|DELETE|EDIT|FORGET|FORGOT|LOST|MANAGE|RECOVER|REMOVE|RESET|SAVE|SELECT|SHARE|SHOW|UPDATE|VERIFY|VIEW)[-_])YOUR[-_][A-Z_-]*(?:KEY|TOKEN|SECRET|PASSWORD|ID|URL)(?:[-_]HERE)?(?![A-Za-z0-9_])/,
  /(['"`])<your[-_ ][^>]+>\1/i,
  /\bREPLACE_ME\b/,
  /(['"`])changeme\1/i,
];

// YAML plain mapping values need neither quotes nor an equals sign. The whole scalar must match;
// a hash inside the scalar is not a comment unless a space separates it.
const YAML_PLACEHOLDER_VALUE = /^[ \t]*(?:-[ \t]+)?(?:[\w.-]+(?:[ \t]+[\w.-]+)*|'[^']+'|"[^"]+")[ \t]*:[ \t]+(?:changeme|<your[-_ ][^>\r\n#]+>)(?:[ \t]+#.*)?[ \t]*$/i;

// A placeholder is a value someone was meant to replace: "your-api-key-here",
// `Bearer YOUR_API_KEY`, 'changeme'. Only the words written with spaces, such as
// placeholder="Paste in your API key here", can be a sentence the user reads.
// They are copy when another word comes right before them.
const ASSIGNED = /[=:(\[,]\s*$/;
const PROSE_BEFORE = /[A-Za-z]{2,}[.!?,]?\s+$/;

const MARKDOWN_EXTENSIONS = ['md', 'mdx'];

const MARKDOWN_PLACEHOLDER_VALUES = [
  /\b(?:github|gitlab)\.com[/:]your-?username\//i,
  // A bracket right after a word or a ] is a Mermaid node label (G[insert row]) or a
  // reference link, not a blank.
  /(?<![\w\]])\[\s*(?:your\s+(?:name|email|company)|project\s+name|insert\s+[^\]\n]+)\]/i,
  // An address in quotes or after mailto: sits in a code sample, where the reader fills it in.
  /(?<!mailto:)(?<!['"`])\byour-?email@example\.com\b/i,
  /<(?:repository-url|your-repo-url)>/i,
];

// A Markdown line that tells the reader to replace a template value is an instruction,
// not a blank left behind.
const REPLACE_BEFORE = /\b(?:replac(?:e|ing)|substitut(?:e|ing)|instead of)\b/i;
const REPLACE_AFTER = /\b(?:should|must|to|can|needs?\s+to)\s+be\s+(?:replaced|substituted|changed)\b/i;

export function isMarkdownFile(file) {
  return MARKDOWN_EXTENSIONS.includes(file.extension);
}

// Issue and pull request templates, and any file named template, hold blanks on purpose.
function isTemplateFile(file) {
  return /(?:^|[/_.-])templates?(?:[/_.-]|$)/.test(file.path.toLowerCase());
}

function isContributingFile(file) {
  const name = file.path.split('/').pop().toLowerCase();
  return /^contributing(?:\.|$)/.test(name);
}

function isMarkdownPlaceholderValue(text) {
  for (const pattern of MARKDOWN_PLACEHOLDER_VALUES) {
    const match = pattern.exec(text);
    if (match === null) {
      continue;
    }
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    if (!REPLACE_BEFORE.test(before) && !REPLACE_AFTER.test(after)) {
      return true;
    }
  }
  return false;
}

function isPlaceholderValue(text) {
  for (const pattern of PLACEHOLDER_VALUES) {
    const match = pattern.exec(text);
    if (match === null) {
      continue;
    }
    const before = text.slice(0, match.index);
    const inSentence = match[0].includes(' ') && !ASSIGNED.test(before) && PROSE_BEFORE.test(before);
    if (!inSentence) {
      return true;
    }
  }
  return false;
}

// A secret read from the environment with a literal fallback. The app then starts without the
// variable and signs with a word that is in the repository. TOKEN_TTL does not end in a secret word.
const SECRET_NAME = '[A-Z0-9_]*(?:SECRET|PASSWORD|TOKEN|API_KEY|PRIVATE_KEY|SECRET_KEY)';
const QUOTED_SECRET_NAME = `\\s*['"]${SECRET_NAME}['"]\\s*`;
// A string that starts with an interpolation, such as `${config.secret}`, is not written in the code.
const NON_EMPTY_STRING = '(?:\'[^\']|"(?!#\\{)[^"]|`(?!\\$\\{)[^`])';
const PYTHON_NON_EMPTY_STRING = `(?:[bB][rR]?|[rR][bB]?|[uU])?${NON_EMPTY_STRING}`;
// Vite and Astro put these names in client code, so they are public by design.
const PRIVATE_META_NAME = `(?!(?:VITE|PUBLIC)_)${SECRET_NAME}`;
const JS_ENV_SECRET = `(?:\\b(?:process|Bun)\\.env(?:\\??\\.${SECRET_NAME}|(?:\\?\\.)?\\[${QUOTED_SECRET_NAME}\\])|\\bimport\\.meta\\.env(?:\\??\\.${PRIVATE_META_NAME}|(?:\\?\\.)?\\[\\s*['"]${PRIVATE_META_NAME}['"]\\s*\\]))!?`;
const SECRET_FALLBACKS = [
  // JavaScript / TypeScript: process.env.NAME || 'x', Bun.env.NAME || 'x', import.meta.env.NAME || 'x'
  new RegExp(`${JS_ENV_SECRET}(?:\\s+(?:as|[|&])\\s*[^\\s,|&;()]+)*\\s*(?:\\|\\||\\?\\?)=?\\s*${NON_EMPTY_STRING}`, 'g'),
  // Parenthesized TypeScript cast: (process.env.NAME as string) || 'x', (<string>process.env.NAME) || 'x'
  new RegExp(`(?<![\\w$.\\])]|[^=]>)\\(\\s*(?:<[^<>()\\n]+>\\s*)?${JS_ENV_SECRET}(?:\\s+as\\s+[^()\\n]+)?\\)!?\\s*(?:\\|\\||\\?\\?)=?\\s*${NON_EMPTY_STRING}`, 'g'),
  // Unparenthesized TypeScript prefix cast: <string>process.env.NAME || 'x'
  new RegExp(`(?<![\\w$.])<[^<>()\\n]+>\\s*${JS_ENV_SECRET}\\s*(?:\\|\\||\\?\\?)=?\\s*${NON_EMPTY_STRING}`, 'g'),
  // Deno: Deno.env.get('NAME') ?? 'x'
  new RegExp(`\\bDeno\\.env\\.get\\(${QUOTED_SECRET_NAME}\\)\\s*(?:\\|\\||\\?\\?)\\s*${NON_EMPTY_STRING}`, 'g'),
  // Python: os.getenv('NAME', 'x'), os.getenv('NAME', b'x'), os.environ.get('NAME') or 'x'
  new RegExp(`\\b(?:environ\\.get|getenv)\\(${QUOTED_SECRET_NAME}(?:,\\s*(?:default\\s*=\\s*)?|\\)\\s*or\\s+)${PYTHON_NON_EMPTY_STRING}`, 'g'),
  // Ruby: ENV.fetch('NAME', 'x'), ENV.fetch('NAME') { 'x' }, ENV['NAME'] || 'x'
  new RegExp(`\\bENV\\.fetch\\(?${QUOTED_SECRET_NAME}(?:,\\s*|\\)\\s*\\{\\s*)${NON_EMPTY_STRING}`, 'g'),
  new RegExp(`\\bENV\\[${QUOTED_SECRET_NAME}\\]\\s*\\|\\|=?\\s*${NON_EMPTY_STRING}`, 'g'),
];
// Python django-environ and python-decouple: require default= so unrelated config() calls stay quiet.
const PYTHON_SECRET_FALLBACK = new RegExp(
  `\\b(?:env(?:\\.str)?|config)\\(${QUOTED_SECRET_NAME}(?:,[^,\\n)]+)*,\\s*default\\s*=\\s*${PYTHON_NON_EMPTY_STRING}`,
  'g',
);
// `} = process.env`, but not a property of it, such as `} = process.env.config`.
const ENV_DESTRUCTURE_TARGET = /\}\s*=\s*(?:process|Bun)\??\.env\b(?!\s*(?:\?\.|[.[]))/g;
const DESTRUCTURED_SECRET_BINDING = new RegExp(
  `^(?:${SECRET_NAME}|\\[${QUOTED_SECRET_NAME}\\])(?:\\s*:\\s*[A-Za-z_$][\\w$]*)?\\s*=\\s*${NON_EMPTY_STRING}`,
);
// Most lines do not read the environment. This check first keeps the rule fast.
const READS_ENVIRONMENT = /(?:process|Bun|import\.meta|Deno)\??\.env|environ|getenv|ENV|\b(?:env(?:\.str)?|config)\(/;
const SECRET_FALLBACK_EXTENSIONS = ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'vue', 'svelte', 'astro', 'py', 'rb'];

// False when `index` is in a comment or in the text of a string, so a message that only names the
// code does not count. Code inside `${...}` or `#{...}` does. Scanning left to right keeps
// multi-match lines linear.
function createCodeReader(text, commentMarker, startsInString) {
  // The quotes and interpolations open at the current character, the innermost last.
  const open = startsInString ? ['`'] : [];
  let i = 0;
  let closedByComment = false;

  return (index) => {
    if (closedByComment) {
      return false;
    }
    while (i < index) {
      const inner = open.at(-1);
      if (inner && inner !== '}') {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === inner) {
          open.pop();
        } else if (inner !== "'" && text.startsWith(inner === '`' ? '${' : '#{', i)) {
          open.push('}');
          i += 2;
          continue;
        }
      } else if (text[i] === inner) {
        open.pop();
      } else if (/['"`]/.test(text[i])) {
        open.push(text[i]);
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        if (end === -1) {
          closedByComment = true;
          return false;
        }
        if (end > index) {
          return false;
        }
        i = end + 2;
        continue;
      } else if (text.startsWith(commentMarker, i)) {
        closedByComment = true;
        return false;
      }
      i += 1;
    }
    return open.length === 0 || open.at(-1) === '}';
  };
}

// Keeps code and string literals on a line while stripping inline and trailing comments,
// so custom rules with `in: "code"` do not trigger on comment text.
export function codeWithoutComments(text, style, startsInString = false) {
  const marker = style === 'slash' ? '//' : style === 'hash' ? '#' : style === 'dash' ? '--' : null;
  const hasBlock = style === 'slash' || style === 'css';
  if (!marker && !hasBlock) {
    return text;
  }
  const open = startsInString ? ['`'] : [];
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const inner = open.at(-1);
    if (inner && inner !== '}') {
      if (text[i] === '\\' && i + 1 < text.length) {
        out += text.slice(i, i + 2);
        i += 1;
        continue;
      }
      if (text[i] === inner) {
        open.pop();
      } else if (inner !== "'" && text.startsWith(inner === '`' ? '${' : '#{', i)) {
        open.push('}');
        out += text.slice(i, i + 2);
        i += 1;
        continue;
      }
      out += text[i];
      continue;
    }
    if (text[i] === inner) {
      open.pop();
    } else if (/['"`]/.test(text[i])) {
      open.push(text[i]);
    } else if (hasBlock && text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) {
        break;
      }
      out += ' ';
      i = end + 1;
      continue;
    } else if (marker && text.startsWith(marker, i)) {
      break;
    }
    out += text[i];
  }
  return out;
}

function hasSecretDefaultInObjectPattern(slice) {
  let depth = 0;
  let quote = null;
  let entryStart = 0;
  for (let i = 0; i <= slice.length; i += 1) {
    const ch = slice[i];
    if (i === slice.length) {
      if (DESTRUCTURED_SECRET_BINDING.test(slice.slice(entryStart).trimStart())) {
        return true;
      }
      break;
    }
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (slice.startsWith('/*', i)) {
      const end = slice.indexOf('*/', i + 2);
      if (end === -1) {
        break;
      }
      i = end + 1;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
    } else if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      if (DESTRUCTURED_SECRET_BINDING.test(slice.slice(entryStart, i).trimStart())) {
        return true;
      }
      entryStart = i + 1;
    }
  }
  return false;
}

function hasDestructuredSecretFallback(text, startsInString) {
  const targets = new Set();
  for (const match of text.matchAll(ENV_DESTRUCTURE_TARGET)) {
    targets.add(match.index);
  }
  if (targets.size === 0) {
    return false;
  }
  const open = startsInString ? ['`'] : [];
  const braceStack = [];
  for (let i = 0; i < text.length; i += 1) {
    const inner = open.at(-1);
    if (inner && inner !== '}') {
      if (text[i] === '\\') {
        i += 1;
      } else if (text[i] === inner) {
        open.pop();
      } else if (inner !== "'" && text.startsWith('${', i)) {
        open.push('}');
        i += 1;
      }
      continue;
    }
    if (text[i] === inner) {
      open.pop();
    } else if (/['"`]/.test(text[i])) {
      open.push(text[i]);
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) {
        break;
      }
      i = end + 1;
    } else if (text.startsWith('//', i)) {
      break;
    } else if (text[i] === '{') {
      braceStack.push(i);
    } else if (text[i] === '}' && braceStack.length > 0) {
      const openIndex = braceStack.pop();
      if (targets.has(i) && hasSecretDefaultInObjectPattern(text.slice(openIndex + 1, i))) {
        return true;
      }
    }
  }
  return false;
}

function hasSecretFallback(ctx) {
  if (!READS_ENVIRONMENT.test(ctx.text)) {
    return false;
  }
  const isJs = JAVASCRIPT_EXTENSIONS.includes(ctx.file.extension);
  const isPy = ctx.file.extension === 'py';
  const commentMarker = isJs ? '//' : '#';
  const patterns = isPy ? [...SECRET_FALLBACKS, PYTHON_SECRET_FALLBACK] : SECRET_FALLBACKS;
  for (const pattern of patterns) {
    const isCodeAt = createCodeReader(ctx.text, commentMarker, ctx.startsInString);
    for (const match of ctx.text.matchAll(pattern)) {
      if (isCodeAt(match.index)) {
        return true;
      }
    }
  }
  return isJs && hasDestructuredSecretFallback(ctx.text, ctx.startsInString);
}

// Text symbols count only when explicitly followed by the emoji variation selector.
const EMOJI = /(?:\p{Emoji_Presentation}|\p{Emoji}\uFE0F)/u;
const EMOJI_AT_START = new RegExp(`^${EMOJI.source}`, 'u');
const LOG_CALL = /\b(?:console\.(?:log|info|warn|error|debug)\s*\(|(?:logger|logging|log)\.\w+\s*\(|Console\.Write(?:Line)?\s*\(|fmt\.Print\w*\s*\(|e?println!\s*\(|println\s*\(|print\s*\(|System\.out\.printf\s*\()/i;
// Ruby and PHP print without parentheses. `echo` counts only in PHP: a shell script talks to the
// person who runs it, and there an emoji is not a log line.
const LOG_STATEMENT_BY_EXTENSION = {
  rb: /\b(?:puts(?:\s*\(|\s+['"`])|logger\.\w+\s+['"`])/,
  php: /\b(?:echo(?:\s*\(|\s+['"`])|error_log\s*\()/i,
  rs: /\b(?:trace|debug|info|warn|error)!\s*\(/,
  go: /\bslog\.(?:Debug|Info|Warn|Error)(?:Context)?\s*\(/,
};
const CONFIG_EXTENSIONS = ['yml', 'yaml', 'toml'];

const BUZZWORDS = [
  /\bdelv(?:e|es|ed|ing) into\b/i,
  /\btapestry\b/i,
  /\bit[’']s worth noting\b/i,
  /\bin today[’']s fast[- ]paced\b/i,
  /\bgame[- ]changer\b/i,
  /\bunleash(?:es|ed|ing)? the\b/i,
  /\belevate your\b/i,
  /\bembark(?:s|ed|ing)? on\b/i,
  /\btestament to\b/i,
  /\bever[- ]evolving\b/i,
  /\bcutting[- ]edge\b/i,
  /\bsupercharg(?:e|es|ed|ing)\b/i,
  /\bnavigat(?:e|ing) the complexities\b/i,
];

// In JavaScript, a catch without a binding can discard the error on purpose.
const EMPTY_CATCH_SAME_LINE = /(?<!\.\s*)\bcatch\s*\(([^)]*)\)\s*\{\s*\}/;
const CATCH_OPENS_BLOCK = /(?<!\.\s*)\bcatch\s*\(([^)]*)\)\s*\{\s*$/;
const POWERSHELL_BROAD_CATCH = /(?:^|\})\s*catch\s*(?=\{|$)/i;
const SWIFT_BROAD_CATCH = /(?:^|\})\s*catch(?:\s+let\s+[A-Za-z_]\w*)?\s*(?=\{|$)/;
const CATCH_NO_BRACE = /(?<!\.\s*)\bcatch\s*\(([^)]*)\)\s*$/;
const PROMISE_CATCH_OPENS = String.raw`(?:\)\s*\??|^\s*)\.\s*catch\s*\(\s*(?:async\s*)?(?:(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>|function(?:\s+[A-Za-z_$][\w$]*)?\s*\([^()]*\))\s*\{`;
const EMPTY_PROMISE_CATCH = new RegExp(String.raw`${PROMISE_CATCH_OPENS}\s*\}\s*,?\s*\)`);
const PROMISE_CATCH_OPENS_BLOCK = new RegExp(String.raw`${PROMISE_CATCH_OPENS}\s*$`);
const PROMISE_CATCH_CLOSES_BLOCK = /^\}\s*,?\s*\)/;
const PROMISE_RESULT_USED = /^\s*(?:return|yield)\b|[^=!<>]=(?![=>])|=>/;
const JS_COMMENT_MARKER = /\/\/|\/\*/;
// `if err != nil {`, also after `err := f();`, `n, err := f();` or `s.conn, err = f();`.
const GO_ERR_CHECK = String.raw`\bif\s+(?:(?:[\w.]+\s*,\s*)*err\s*(?::=|=)[^;]+;\s*)?err\s*!=\s*nil\s*\{`;
const GO_EMPTY_ERR_SAME_LINE = new RegExp(String.raw`${GO_ERR_CHECK}\s*\}`);
const GO_ERR_OPENS_BLOCK = new RegExp(String.raw`${GO_ERR_CHECK}\s*$`);
const BROAD_CLASS = String.raw`(?:Base)?Exception`;
const EXCEPTION_NAME = String.raw`\w+(?:\.\w+)*`;
const BROAD_TUPLE = String.raw`\(\s*(?:${EXCEPTION_NAME}\s*,\s*)*${BROAD_CLASS}(?:\s*,\s*${EXCEPTION_NAME})*\s*,?\s*\)`;
const BROAD_EXCEPT = String.raw`except(?:(?:\s+${BROAD_CLASS}|\s*${BROAD_TUPLE})(?:\s+as\s+\w+)?)?`;
const PYTHON_EXCEPT_PASS = new RegExp(String.raw`^\s*${BROAD_EXCEPT}\s*:\s*pass\s*$`);
const PYTHON_BROAD_EXCEPT_OPENS = new RegExp(String.raw`^\s*${BROAD_EXCEPT}\s*:\s*$`);
const PYTHON_EXCEPT_OPENS = /^\s*except\b([^:]*):\s*$/;

// Ruby `rescue` with no class, or only StandardError or Exception, catches every
// error. A named class such as `rescue LoadError` is a deliberate choice, like
// `except ImportError: pass`. `x rescue nil` is not a block, `rescue => @error`
// saves the error on the object, and a comment explains why it is dropped.
const RUBY_BROAD_RESCUE = String.raw`rescue(?:\s+(?:::)?(?:StandardError|Exception))?(?:\s*=>\s*\w+)?`;
const RUBY_RESCUE_OPENS = new RegExp(String.raw`^\s*${RUBY_BROAD_RESCUE}\s*$`);
const RUBY_RESCUE_SAME_LINE = new RegExp(String.raw`(?:^|[\s;])${RUBY_BROAD_RESCUE}\s*;\s*end\b`);
const RUBY_END_LINE = /^end\s*(?:#.*)?$/;

const RETHROW_SAME_LINE = /\bcatch\s*\(([^)]*)\)\s*\{\s*throw\s+(\$?\w+)\s*;?\s*\}/;
const RETHROW_BARE_SAME_LINE = /\bcatch\s*\([^)]*\)\s*\{\s*throw\s*;\s*\}/;
const CATCH_NAME_OPENS = /\bcatch\s*\(([^)]*)\)\s*\{\s*$/;
const CATCH_NAME_NO_BRACE = /\bcatch\s*\(([^)]*)\)\s*$/;
const NEXT_CATCH_LINE = /^\}?\s*catch\b/;
const NEXT_CATCH_SAME_LINE = /\{\s*throw\b[^}]*\}\s*catch\b/;

// The whole name must be the tool with its product, model and version words, so `Claude Opus 4.5`
// is a tool and `Claude Martin` is a person.
const AI_TOOL_NAME = String.raw`(?:github copilot|claude|copilot|cursor|chatgpt|openai|gemini|codeium|windsurf|devin(?: ai|-ai-integration))`;
const AI_MODEL_WORDS = String.raw`(?:\s+(?:code|codex|agent|ai|assist|chat|autofix|fable|opus|sonnet|haiku|instant|pro|flash|v?\d+(?:\.\d+)*o?))*(?:\s+powered by ai)?(?:\s+\((?:anthropic|openai|[\d.]+[km] context)\))?`;
const AI_ATTRIBUTION = [
  new RegExp(String.raw`^co-authored-by:\s*${AI_TOOL_NAME}${AI_MODEL_WORDS}\s*(?:<|$)`, 'i'),
  /^co-authored-by:[^<]*<(?:no-?reply@(?:anthropic|openai|cursor|codeium|windsurf)\.(?:com|ai)|cursoragent@cursor\.com|codex@openai\.com)>/i,
  /^co-authored-by:[^<]*\b(?:claude|copilot|cursor|chatgpt|openai|codex|gemini|codeium|windsurf|devin)(?:-[\w-]{0,40})?\[bot\]/i,
  /\bgenerated (?:with|by) \[?(?:claude|chatgpt|copilot|cursor|gemini|codex|windsurf)/i,
  /^(?:created|written|authored|powered) (?:with|by) \[?(?:claude|chatgpt|copilot|cursor|gemini|codex)/i,
];

const STOP_WORDS = ['the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'then', 'all', 'was'];
// Comments holding code (commented-out lines, examples) are not prose.
const CODE_IN_COMMENT = /[=(){}[\];`]/;
// Section banners such as `# ---- USERS ----` label a block, they do not restate a line.
const BANNER = /[─-╿]|[-=*#~_]{3,}|^[-=*#~_]{2,}.*[-=*#~_]{2,}$/;
// Numbered steps copied from a spec (WHATWG, RFC) match the code line by line on purpose.
const STEP_COMMENT = /^(?:\d+(?:\.\d+)*[.)]|step\s+\d+(?:\.\d+)*\s*:)/i;
const SCRIPT_FOLDERS = ['scripts', 'script', 'bin', 'tools', 'cli'];

// Code says some verbs with symbols, so `// increment the counter` matches `counter++`.
const SYMBOL_WORDS = [
  [/\+\+/, 'increment'],
  [/--/, 'decrement'],
  [/\bif\s*\(/, 'check'],
  [/[^=!<>]=[^=>]/, 'set'],
  [/\bnew\s/, 'create'],
];

function matchesAny(text, patterns) {
  for (const pattern of patterns) {
    if (pattern.test(text)) {
      return true;
    }
  }
  return false;
}

function isCodeFile(file) {
  return file.style !== 'text';
}

// The catch and debug rules were written for other languages, so only the comment rules matter
// here (#395).
const COMMENT_RULES_ONLY = ['fs', 'fsx', 'fsi', 'glsl', 'hlsl', 'wgsl', 'metal', 'nim', 'cr', 'gd', 'fish'];

function hasCatchAndDebugRules(file) {
  return isCodeFile(file) && !COMMENT_RULES_ONLY.includes(file.extension);
}

// Command line scripts print on purpose.
function isScriptFile(file) {
  const folders = file.path.split('/').slice(0, -1);
  return folders.some((folder) => SCRIPT_FOLDERS.includes(folder));
}

// Blank out string contents so `'pick: any'` is not read as a type.
function withoutStrings(text) {
  return text.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
}

const JSX_EXTENSIONS = ['jsx', 'tsx'];
const JSX_TAG_START = /[A-Za-z/>]/;
const JSX_NOT_A_TAG_CLOSER = new Set(['=', '-', '!', '<', '>']);
// The `>` that closes a tag, and the operators that no tag holds outside braces and quotes.
const JSX_TAG_STOPS = new Set(['>', '&', '|', '?', ';', '%']);

// Reads a JSX opening or closing tag at `open`; returns null for comparisons, type arguments,
// and other `<` operators.
function readJsxTag(line, open) {
  const { text } = line;
  if (text[open] !== '<' || open > line.lastTagEnd) {
    return null;
  }
  const next = text[open + 1] ?? '';
  if (!JSX_TAG_START.test(next)) {
    return null;
  }
  if (next !== '/' && open > 0 && /[\w$]/.test(text[open - 1])) {
    return null;
  }
  const stop = findStop(line, open, JSX_TAG_STOPS, line.tagStops);
  if (text[stop] !== '>' || JSX_NOT_A_TAG_CLOSER.has(text[stop - 1])) {
    return null;
  }
  return { end: stop, closing: next === '/', selfClosing: text[stop - 1] === '/' };
}

// JSX text renders to the user rather than executing, so a placeholder shown as text is
// not a test that cannot fail. `{...}` expressions stay executable and are kept.
// Preserve the open-element depth across source lines so multiline JSX is elided too.
export function withoutJsxTextLines(codes, extension) {
  if (!JSX_EXTENSIONS.includes(extension)) {
    return codes;
  }
  let open = 0;
  return codes.map((code) => {
    const line = newLineMemory(code);
    let out = '';
    let i = 0;
    while (i < code.length) {
      const tag = readJsxTag(line, i);
      if (tag) {
        out += code.slice(i, tag.end + 1);
        i = tag.end + 1;
        if (tag.closing) {
          open = Math.max(0, open - 1);
        } else if (!tag.selfClosing) {
          open += 1;
        }
        continue;
      }
      if (open > 0) {
        if (code[i] === '{') {
          const end = skipJsxExpression(line, i);
          out += code.slice(i, end);
          i = end;
          continue;
        }
        out += ' ';
        i += 1;
        continue;
      }
      out += code[i];
      i += 1;
    }
    return out;
  });
}

function withoutJsxText(code, extension) {
  return withoutJsxTextLines([code], extension)[0];
}

// Blank out string contents without moving columns, so a match index still lines up
// with the wrapper bodies check.js finds.
function maskStrings(text) {
  return text.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, (literal) => ' '.repeat(literal.length));
}

// A wrapper only hides a call of its own name. `var_dump` and a call to the other
// helper inside it are still debug output.
function isPhpDebugCallOutsideWrapper(code, wrappers) {
  for (const match of code.matchAll(PHP_DEBUG_CALL)) {
    const name = match[1].toLowerCase();
    if (name === 'var_dump') {
      return true;
    }
    const covered = wrappers?.some((wrapper) => wrapper.name === name
      && match.index >= wrapper.start && match.index < wrapper.end);
    if (!covered) {
      return true;
    }
  }
  return false;
}

// Cuts off a trailing comment but keeps string contents, so `"debug: #{x}"` in
// Ruby is not read as the start of a comment.
function codeBeforeComment(text, marker) {
  const blanked = text.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, (literal) => literal[0].repeat(literal.length));
  const index = blanked.indexOf(marker);
  return index === -1 ? text : text.slice(0, index);
}

function isHistoryComment(comment) {
  if (/^new:/i.test(comment) || HISTORY_CHANGE.test(comment) || HISTORY_SWAP.test(comment)) {
    return true;
  }
  const match = HISTORY_VERB.exec(comment);
  if (!match) {
    return false;
  }
  const nextWords = [match[1], match[2] || ''].map((word) => word.toLowerCase());
  if (HISTORY_NEXT_WORDS.includes(nextWords[0])) {
    return true;
  }
  return HISTORY_ACTION_NOUNS.includes(nextWords[1]);
}

// True when only blank lines sit between `rescue` and `end`. A comment or any
// expression (such as `nil`) means the rescue explains or returns something.
function rubyBodyIsEmpty(lookahead) {
  for (const line of lookahead) {
    const text = line.text.trim();
    if (RUBY_END_LINE.test(text)) {
      return true;
    }
    if (text !== '') {
      return false;
    }
  }
  return false;
}

function isEmptyRubyRescue(ctx, code) {
  if (RUBY_RESCUE_SAME_LINE.test(code)) {
    return true;
  }
  return RUBY_RESCUE_OPENS.test(code) && rubyBodyIsEmpty(ctx.lookahead || []);
}

function promiseResultIsUsed(code) {
  const catchAt = code.search(/\.\s*catch\s*\(/);
  return catchAt >= 0 && PROMISE_RESULT_USED.test(code.slice(0, catchAt));
}

const CPP_EXTS = new Set(['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'h']);

// Empties each template or generic argument list to `<>`, so a comma and its space
// inside `<...>` do not read as a second token (#149). Nesting is kept track of. When
// the brackets do not balance, as with a shift in `Error<1 << 2> e`, the text is kept.
function withoutGenericArguments(text) {
  let out = '';
  let depth = 0;
  for (const ch of text) {
    if (ch === '<') {
      if (depth === 0) {
        out += ch;
      }
      depth += 1;
    } else if (ch === '>' && depth > 0) {
      depth -= 1;
      if (depth === 0) {
        out += ch;
      }
    } else if (depth === 0) {
      out += ch;
    }
  }
  return depth === 0 ? out : text;
}

// A name right after the closing `>`, as in `std::pair<int, int>e`, still names the error.
const NAME_AFTER_GENERIC = />\w/;

function isTypeOnlyCatch(error, ext) {
  if (ext === 'php') {
    return !error.includes('$');
  }
  if (ext === 'cs') {
    const type = withoutGenericArguments(error);
    return !/\s/.test(type) && !NAME_AFTER_GENERIC.test(type);
  }
  if (CPP_EXTS.has(ext)) {
    // `std::exception&e` names its error even without a space after the & or * (#144).
    const type = withoutGenericArguments(error.replace(/^const\s+/, ''));
    return error === '...' || /[&*]$/.test(error) || (!/[\s&*]/.test(type) && !NAME_AFTER_GENERIC.test(type));
  }
  return false;
}

// A catch that names its error `_`, `_error`, `ignore` or `ignored` says the same thing as
// `catch {}`: the error is dropped on purpose. Java writes the type first (`IOException ignored`)
// and Kotlin writes the type after a colon (`_: IOException`).
function isDeliberateCatchName(params, ext) {
  // Dart can also name the stack trace (`catch (e, stack)`), and the error is
  // the first name, so read that one instead of the last. Only Dart has a second
  // name; elsewhere a comma sits inside a type such as `std::pair<int, int>` (#141).
  const error = (ext === 'dart' ? params.split(',')[0] : params).trim();
  if (error === '' || isTypeOnlyCatch(error, ext)) {
    return true;
  }
  const name = catchBindingName(error);
  return name === 'ignore' || name === 'ignored' || name.startsWith('_');
}

// The name a catch binds: `e` in `e: IOException` (Kotlin, TypeScript) or `IOException e`
// (Java), and `e` in `Exception $e` (PHP). Empty when the catch binds no name.
function catchBindingName(params) {
  const withoutType = params.split(/(?<!:):(?!:)/)[0].trim();
  const tokens = withoutType.split(/\s+/);
  return tokens[tokens.length - 1].replace(/^[$&*]+/, '');
}

function emptyBroadCatch(ctx, code, pattern) {
  const header = pattern.exec(code);
  if (!header || ctx.startsInString || ctx.comment != null) return false;
  // Keep comments in the body: even an otherwise empty handler can explain itself.
  const body = [code.slice(header.index + header[0].length), ...ctx.lookahead.map((line) => line.text)];
  return /^\s*\{\s*\}/.test(body.join('\n'));
}

// The comment must come right after a closing brace: in `} finally { // close it` it is about the finally block.
function hasCommentAfterBrace(text, comment) {
  return /\}\s*(?:\/\/|\/\*|#)/.test(text) && typeof comment === 'string' && comment.trim() !== ''
    && !/\bslop-check-ignore(?![\w-])/.test(comment);
}

function isEmptyCatch(ctx) {
  if (ctx.isCommentLine || ctx.isStringLine) {
    return false;
  }
  const code = withoutStrings(ctx.text);
  // Blank lines are not a body, so the block is read without them.
  const nonBlank = ctx.lookahead.filter((line) => line.text.trim() !== '');
  const [nextObj, afterNextObj] = nonBlank;
  const nextLine = nextObj?.text.trim() ?? '';
  const lineAfterNext = afterNextObj?.text.trim() ?? '';
  if (ctx.file.extension === 'ps1' || ctx.file.extension === 'psm1') {
    return emptyBroadCatch(ctx, code, POWERSHELL_BROAD_CATCH);
  }
  if (ctx.file.extension === 'swift') {
    return emptyBroadCatch(ctx, code, SWIFT_BROAD_CATCH);
  }
  if (ctx.file.extension === 'py') {
    return PYTHON_EXCEPT_PASS.test(code) || (PYTHON_BROAD_EXCEPT_OPENS.test(code) && nextLine === 'pass');
  }
  if (ctx.file.extension === 'go') {
    return (GO_EMPTY_ERR_SAME_LINE.test(code) && !hasCommentAfterBrace(code, ctx.comment))
      || (GO_ERR_OPENS_BLOCK.test(code) && nextLine === '}');
  }
  if (ctx.file.extension === 'rb') {
    return isEmptyRubyRescue(ctx, code);
  }
  if (JAVASCRIPT_EXTENSIONS.includes(ctx.file.extension) && !ctx.previousIsComment && !ctx.previous?.isCommentLine && !JS_COMMENT_MARKER.test(code) &&
      !promiseResultIsUsed(code)) {
    if (EMPTY_PROMISE_CATCH.test(code) || (PROMISE_CATCH_OPENS_BLOCK.test(code) &&
        PROMISE_CATCH_CLOSES_BLOCK.test(nextLine) && !JS_COMMENT_MARKER.test(withoutStrings(nextLine)))) {
      return true;
    }
  }
  const sameLine = EMPTY_CATCH_SAME_LINE.exec(code);
  if (sameLine && !isDeliberateCatchName(sameLine[1], ctx.file.extension) && !hasCommentAfterBrace(code, ctx.comment)) {
    return true;
  }
  const opensBlock = CATCH_OPENS_BLOCK.exec(code);
  if (opensBlock !== null && !isDeliberateCatchName(opensBlock[1], ctx.file.extension) && nextLine.startsWith('}') && !hasCommentAfterBrace(nextLine, nextObj?.comment)) {
    return true;
  }
  // Allman style: `catch (...)` with `{` on the next line.
  const noBrace = CATCH_NO_BRACE.exec(code);
  if (noBrace !== null && !isDeliberateCatchName(noBrace[1], ctx.file.extension)) {
    return nextLine === '{' && lineAfterNext.startsWith('}') && !hasCommentAfterBrace(lineAfterNext, afterNextObj?.comment);
  }
  return false;
}

function isCatchRethrow(ctx) {
  if (ctx.isCommentLine || ctx.isStringLine) {
    return false;
  }
  const code = withoutStrings(ctx.text);
  const nextLine = ctx.next ? ctx.next.text.trim() : (ctx.lookahead?.[0]?.text.trim() ?? '');
  if (ctx.file.extension === 'py') {
    const opens = PYTHON_EXCEPT_OPENS.exec(code);
    if (!opens) {
      return false;
    }
    // A re-raise before a sibling except lets that error skip the broader handler.
    const following = (ctx.codeBelow?.() ?? ctx.lookahead ?? []).slice(1).find((line) => line.text.trim() && !line.isCommentLine);
    const sameIndent = following && following.text.search(/\S/) === ctx.text.search(/\S/);
    if (sameIndent && /^except\b/.test(following.text.trimStart())) {
      return false;
    }
    const name = /\bas\s+(\w+)\s*$/.exec(opens[1]);
    return nextLine === 'raise' || (name !== null && nextLine === `raise ${name[1]}`);
  }
  if (!rethrowsTheSameError(ctx, code, nextLine)) {
    return false;
  }
  // A catch that only rethrows still matters when another catch follows it:
  // it lets this error type skip the broader handler below.
  return !anotherCatchFollows(ctx, code);
}

function rethrowsTheSameError(ctx, code, nextLine) {
  const sameLine = RETHROW_SAME_LINE.exec(code);
  if (sameLine) {
    // Java writes `Type name` with a space and no `:` or `$`. Leave that same-line form alone.
    if (/\s/.test(sameLine[1].trim()) && !/[:$]/.test(sameLine[1])) {
      return false;
    }
    return isRethrowOf(`throw ${sameLine[2]}`, sameLine[1]);
  }
  if (RETHROW_BARE_SAME_LINE.test(code)) {
    return true;
  }
  const opens = CATCH_NAME_OPENS.exec(code);
  if (opens !== null) {
    return isRethrowOf(nextLine, opens[1]);
  }
  const allman = CATCH_NAME_NO_BRACE.exec(code);
  const following = ctx.lookahead || [];
  if (allman !== null && nextLine === '{' && following[1]) {
    return isRethrowOf(following[1].text.trim(), allman[1]);
  }
  return false;
}

// `params` is the text between the catch brackets. PHP writes the name as `$e` in both places.
function isRethrowOf(line, params) {
  if (line === 'throw;') {
    return true;
  }
  const name = catchBindingName(params);
  if (name === '') {
    return false;
  }
  const thrown = /^throw\s+([$\w]+)\s*;?$/.exec(line);
  return thrown !== null && thrown[1] === (params.includes(`$${name}`) ? `$${name}` : name);
}

function anotherCatchFollows(ctx, code) {
  if (NEXT_CATCH_SAME_LINE.test(code)) {
    return true;
  }
  const following = ctx.codeBelow?.() ?? ctx.lookahead ?? [];
  // A handler with less indent belongs to an outer `try`.
  return following.some((line) => NEXT_CATCH_LINE.test(line.text.trim()) && indentOf(line.text) >= indentOf(ctx.text));
}

function commentWords(comment) {
  const words = comment.toLowerCase().split(/[^a-z]+/);
  return words.filter((word) => word.length >= 3 && !STOP_WORDS.includes(word));
}

function codeWords(code) {
  const words = new Set();
  const identifiers = code.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/);
  for (const word of identifiers) {
    words.add(word);
  }
  for (const [pattern, word] of SYMBOL_WORDS) {
    if (pattern.test(code)) {
      words.add(word);
    }
  }
  return words;
}

// RDoc and YARD read the comment above a declaration.
function isRubyDocComment(ctx) {
  return ctx.file.extension === 'rb' && /^\s*(?:def|class|module|attr_reader|attr_writer|attr_accessor)\b/.test(ctx.next.text);
}

// Go requires doc comments to start with the name they describe.
function isGoDocComment(ctx) {
  if (ctx.file.extension !== 'go') {
    return false;
  }
  const firstWord = ctx.comment.split(/\s+/)[0].replace(/\W/g, '');
  return firstWord !== '' && new RegExp(`\\b${firstWord}\\b`).test(ctx.next.text);
}

// The languages the commented-out-code rule reads. Settings files are left out: people switch their
// lines on and off on purpose.
const STATEMENT_EXTENSIONS = [
  ...JAVASCRIPT_EXTENSIONS, 'java', 'kt', 'scala', 'go', 'rs', 'swift', 'dart', 'cs', 'php',
  'c', 'h', 'cc', 'cpp', 'cxx', 'hh', 'hpp', 'hxx', 'm', 'mm', 'py',
];
// In these a statement ends with `;`, so a line without one is a note such as `f(x) = g(x)`.
const NO_SEMICOLON_EXTENSIONS = [...JAVASCRIPT_EXTENSIONS, 'kt', 'scala', 'go', 'swift', 'py'];
const NAME = String.raw`[$&*]*[A-Za-z_][\w$]*(?:(?:\??\.|->|::)[$\w]+|\[[^\]]*\])*`;
const DECLARED = String.raw`(?:(?:export|const|let|var|val|static|final|mut|auto|public|private|protected|readonly)\s+)*`;
const ASSIGN = String.raw`\s*(?:[-+*/%|&^]|\|\||&&|\?\?|:)?=(?![=>])`;
// Lines that only close or continue code. They fit in a block and prove nothing on their own.
const CODE_FILLER = /^(?:[\])};,\s]+|\}?\s*(?:else|finally|try|do)\s*[{:]?|.*[,([{]|(?:\?\.|\.|\|\||&&|[?:+])\s*[\w$('"`].*)$/;
const CODE_BLOCKS = [
  /^\}?\s*(?:else\s+)?(?:if|for|while|switch|catch|foreach)\s*\(.*(?:[{;]|\))$/,
  /^\}?\s*(?:else\s+)?(?:if|for|while|switch|match|guard|select)\s.*\{$/,
  /^(?:async|func|fn|fun|function|pub|public|private|protected|static|export|override|final|class)\b.*\{$/,
];
// These start like a sentence, so two plain words in a row are enough to make them one.
const PYTHON_HEADER = /^(?:(?:if|while|elif|with|except|def|class|async)\b.*|for\s.*\sin\s.*):$/;
const KEYWORD_STATEMENT = /^(?:return|throw|break|continue|import|using)\b.*;$/;
const STATEMENTS = [
  // `test('name', () => {` or `app.use({`
  new RegExp(String.raw`^(?:(?:await|return|throw|new)\s+)*${NAME}\((?:.*[\s,(])?[{[(]$`),
  // `const a = b;` or `a.b += 1;`
  new RegExp(String.raw`^${DECLARED}${NAME}(?:\s*:\s*[\w<>[\],.|?]+)?${ASSIGN}.*;$`),
  // `Foo<Bar> baz = qux();`
  new RegExp(String.raw`^(?:[\w<>[\],?*&:]+\s+){1,3}${NAME}${ASSIGN}.*;$`),
];
const ASSIGNED_CALL = new RegExp(String.raw`^${DECLARED}${NAME}(?:\s*:\s*[\w<>[\],.|?]+)?${ASSIGN}\s*(?:await\s+)?${NAME}\(.*\)$`);
// `foo.bar(a, b);` or `return run().then(b);` with `@` in the place of each pair of brackets.
const CALL = new RegExp(String.raw`^(?:(?:await|return|raise|throw|new|yield|defer|go|echo|try)\s+)*${NAME}!?@[\w$.?!@[\]>-]*(?:;|$)`);

// `TODO(url)` and a signature such as `add(name, ..., value)` have the shape of a call.
const NOT_A_CALL = /^(?:TODO|FIXME|XXX|HACK|NOTE)\b|\.\.\.\s*[,)]/;
// A setting such as `# CACHE_URL = env("CACHE_URL")`, which people switch on and off.
const PYTHON_SETTING = /^[A-Z][A-Z0-9_]*\s*=/;

// A longer comment line is text or data.
const MAX_CODE_COMMENT = 300;
const QUOTED = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
// Words that stand next to each other in code.
const CODE_WORDS = new Set([
  'abstract', 'and', 'as', 'async', 'await', 'case', 'catch', 'char', 'class', 'const', 'def', 'defer', 'double', 'elif',
  'else', 'enum', 'except', 'export', 'extends', 'final', 'float', 'for', 'from', 'func', 'function', 'go', 'if',
  'implements', 'import', 'in', 'instanceof', 'int', 'interface', 'is', 'lambda', 'let', 'long', 'mut', 'namespace', 'new',
  'not', 'of', 'or', 'override', 'private', 'protected', 'pub', 'public', 'raise', 'range', 'readonly', 'return', 'short',
  'static', 'struct', 'super', 'throw', 'throws', 'try', 'type', 'typeof', 'unsafe', 'unsigned', 'using', 'val', 'var',
  'void', 'while', 'with', 'yield',
]);

// The most plain words in a row, such as 4 in `if you need a timeout:`.
function plainWordsInARow(code) {
  let most = 0;
  let count = 0;
  for (const word of code.split(' ')) {
    const isPlain = /^[A-Za-z]+(?:'[a-z]+)?[.,;:?]?$/.test(word) && !CODE_WORDS.has(word);
    count = isPlain ? count + 1 : 0;
    most = Math.max(most, count);
  }
  return most;
}

function isCall(code, extension) {
  if (!code.endsWith(';') && !NO_SEMICOLON_EXTENSIONS.includes(extension)) {
    return false;
  }
  let short = code.replaceAll('@', '#');
  let previous;
  do {
    previous = short;
    short = short.replace(/\([^()]*\)/g, '@');
  } while (short !== previous);
  return CALL.test(short);
}

// 'code', 'filler' for a line that only fits between code, or 'text'.
function commentKind(comment, extension) {
  if (comment.length > MAX_CODE_COMMENT || NOT_A_CALL.test(comment) || (extension === 'py' && PYTHON_SETTING.test(comment))) {
    return 'text';
  }
  const code = comment.replace(QUOTED, '""');
  const words = plainWordsInARow(code);
  if (words >= 3) {
    return 'text';
  }
  if ((extension === 'py' && PYTHON_HEADER.test(code)) || KEYWORD_STATEMENT.test(code)) {
    return words < 2 ? 'code' : 'text';
  }
  if (matchesAny(code, CODE_BLOCKS) || matchesAny(code, STATEMENTS) || isCall(code, extension)
      || (NO_SEMICOLON_EXTENSIONS.includes(extension) && ASSIGNED_CALL.test(code))) {
    return 'code';
  }
  return CODE_FILLER.test(code) ? 'filler' : 'text';
}

function isBlockOfCode(texts, extension) {
  const lines = texts.map((comment) => comment.trim()).filter((comment) => comment !== '');
  // PHP ports of C code keep the C lines above their own. PHP code has a `$` somewhere.
  if (extension === 'php' && !lines.some((comment) => comment.includes('$'))) {
    return false;
  }
  const kinds = lines.map((comment) => commentKind(comment, extension));
  return !kinds.includes('text') && kinds.filter((kind) => kind === 'code').length >= 2;
}

// Two or more comment lines in a row that are all code. One line of prose means the code around it is
// an example or an explanation.
function isCommentedOutCode(ctx) {
  if (!ctx.isCommentLine || ctx.previousIsComment || !ctx.next?.isCommentLine || ctx.isDocComment || ctx.isDocstring) {
    return false;
  }
  const { extension } = ctx.file;
  const block = ctx.commentBlock();
  return block !== null && isBlockOfCode(block.texts, extension)
    // Blank lines inside code that was commented out do not start a new finding.
    && !(block.above !== null && isBlockOfCode(block.above, extension));
}

function isRestatingComment(ctx) {
  if (!ctx.isCommentLine || ctx.previousIsComment || ctx.next === null || ctx.next.isCommentLine) {
    return false;
  }
  // A Python docstring documents the function's API, so a short one such as
  // """Set spans.""" above `self._spans = spans` is expected, not a restatement.
  // A doc comment such as `/** The package name. */` or `/// The number of minutes.`
  // is API documentation too, not a comment repeating the line below.
  if (ctx.isDocstring || ctx.isDocComment || isRubyDocComment(ctx)
      || (ctx.file.extension === 'py' && ctx.text.trimStart().startsWith('#:'))) {
    return false;
  }
  if (STEP_COMMENT.test(ctx.comment) || CODE_IN_COMMENT.test(ctx.comment) || BANNER.test(ctx.comment) || isGoDocComment(ctx)) {
    return false;
  }
  // Single-word section labels such as `// render` are a common human habit.
  const words = commentWords(ctx.comment);
  if (words.length < 2 || words.length > 6) {
    return false;
  }
  const code = codeWords(withoutStrings(ctx.next.text));
  let matched = 0;
  for (const word of words) {
    if (code.has(word) || code.has(word.replace(/s$/, ''))) {
      matched += 1;
    }
  }
  return matched / words.length >= 0.75;
}

function isPlaceholderComment(ctx) {
  if (ctx.comment === null) return false;
  if (matchesAny(ctx.comment, PLACEHOLDER_CODE)) return true;
  return !ctx.isDocComment && !ctx.isDocstring && matchesAny(ctx.comment, OMITTED_CODE);
}

// A Go `panic("implement me")` stub (#652). The message is inside a string, so
// this reads the line instead of stripping strings first: a panic mentioned in a
// comment or another string is not a stub, and neither is a member call such as
// `helper.panic("implement me")`.
function isGoPlaceholderPanic(text) {
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      return false;
    }
    if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) return false;
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === '`' || ch === "'") {
      i += 1;
      while (i < text.length && text[i] !== ch) {
        i += ch !== '`' && text[i] === '\\' ? 2 : 1;
      }
      i += 1;
      continue;
    }
    const call = /^panic\s*\(\s*(["`])/.exec(text.slice(i));
    if (call && !/[\w$.]/.test(text[i - 1] || '')) {
      const quote = call[1];
      let j = i + call[0].length;
      let message = '';
      while (j < text.length && text[j] !== quote) {
        if (quote !== '`' && text[j] === '\\' && j + 1 < text.length) {
          message += text[j + 1];
          j += 2;
        } else {
          message += text[j];
          j += 1;
        }
      }
      if (text[j] === quote && /^\s*\)/.test(text.slice(j + 1))
        && GO_PLACEHOLDER_PANIC_MESSAGES.has(message.toLowerCase())) {
        return true;
      }
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return false;
}

function isPlaceholderStub(ctx) {
  // Test fakes often stub uncalled interface methods with NotImplementedException or TODO().
  // A line inside a multi-line string is text, not code.
  if (ctx.isCommentLine || ctx.startsInString || ctx.file.isTest) {
    return false;
  }
  if (ctx.file.extension === 'go') {
    return isGoPlaceholderPanic(ctx.text);
  }
  const pattern = PLACEHOLDER_STUB_BY_EXTENSION[ctx.file.extension];
  if (!pattern) {
    return false;
  }
  const code = withoutStrings(ctx.text).replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '').split('//')[0];
  return pattern.test(code);
}

function hasPythonSuppression(ctx, pattern) {
  if (ctx.comment === null || ctx.isDocstring) {
    return false;
  }
  for (const part of ctx.comment.split(/\s#/)) {
    const directive = part.trim();
    if (pattern.test(directive)) {
      return true;
    }
    // A trailing explanation can mention another directive without applying it.
    if (!matchesAny(directive, PYTHON_DIRECTIVES)) {
      break;
    }
  }
  return false;
}

function isLintEscape(ctx) {
  const ext = ctx.file.extension;
  if (ext === 'php') {
    return ctx.comment !== null && PHP_BLANKET_IGNORE.test(ctx.comment);
  }
  if (JAVASCRIPT_EXTENSIONS.includes(ext)) {
    return ctx.comment !== null && ESLINT_BARE_DISABLE.test(ctx.comment);
  }
  if (ext === 'py') {
    return hasPythonSuppression(ctx, PYTHON_BARE_LINT_DISABLE)
      || (ctx.isCommentLine && !ctx.isDocstring
        && (PYTHON_FILE_NOQA.test(ctx.text) || MYPY_IGNORE_ERRORS.test(ctx.text)));
  }
  if (ext === 'rb') {
    return ctx.comment !== null && !ctx.text.trimStart().startsWith('##')
      && RUBOCOP_DISABLE_ALL.test(ctx.comment);
  }
  if (ext === 'swift') {
    return ctx.comment !== null && !ctx.text.trimStart().startsWith('///')
      && SWIFTLINT_DISABLE_ALL.test(ctx.comment);
  }
  if (ext === 'rs') {
    return !ctx.isCommentLine && !ctx.startsInString && RUST_ALLOW_ALL.test(ctx.text);
  }
  if (ext === 'go') {
    return ctx.comment !== null && GO_BARE_NOLINT.test(ctx.comment);
  }
  if (ctx.isCommentLine) {
    return false;
  }
  const code = codeBeforeComment(ctx.text, '//').replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '');
  if (ext === 'cs') {
    return CSHARP_BARE_PRAGMA.test(code);
  }
  if ((ext === 'kt' || ext === 'kts') && !ctx.startsInString && KOTLIN_SUPPRESS_ALL.test(code)) {
    return true;
  }
  return JVM_SUPPRESS_ALL.test(code);
}

const FOCUSED_CALL = /(?<![\p{ID_Continue}$\u200c\u200d])(?:(?:test\s*\.\s*describe|describe|it|test|context|suite)(?:\s*\.\s*(?:concurrent|serial|parallel))*\s*\.\s*only(?:\s*\.\s*each)?|(fit|fdescribe))\s*\(/gu;
// `{ only: true }` as the first argument or right after the name of the test, so an object in the
// test body does not count.
const FOCUSED_OPTION = /(?<![\p{ID_Continue}$\u200c\u200d.#])(?:Deno\s*\.\s*test|it|test|describe|suite)\s*\(\s*(?:(?:""|[\w$.]+)\s*,\s*)?\{[^{}]*\bonly\s*:\s*true\b/u;

// Jasmine's fit('name', fn) is a statement that opens with a quoted name. A test of a
// library that exports its own fit(), such as `const scale = fit(box)`, is not a focus.
function isJasmineFocus(code, match) {
  const before = code.slice(0, match.index).trimEnd();
  const after = code.slice(match.index + match[0].length).trimStart();
  const startsStatement = before === '' || /[;{}]$/.test(before);
  return startsStatement && (after === '' || after.startsWith('""'));
}

const RSPEC_FOCUSED = /^\s*(?:RSpec\.)?f(?:it|describe|context|specify|example)(?=\s|\(|\{)(?!\s*=)/;
const RSPEC_EXAMPLE = /^\s*(?:RSpec\.)?(?:it|describe|context|specify|example)(?=\s|\()(?!\s*=)/;
const RSPEC_FOCUS_TAG = /(?:^|[,(])\s*(?::focus(?:\s*=>\s*true)?|focus:\s*true)\s*(?=[,)]|$)/;
const GINKGO_FOCUSED = /(?:^|(?<!:)=|[,;{(])\s*(?:ginkgo\.)?F(?:It|Describe|Context|When|Specify|Entry|DescribeTable)\s*\(/;

function isRSpecFocus(code) {
  // Only the metadata before the block can focus the example.
  const block = code.search(/\s+do\b|\{/);
  if (RSPEC_FOCUSED.test(code)) {
    return block !== -1;
  }
  const call = block === -1 ? code : code.slice(0, block);
  return RSPEC_EXAMPLE.test(call) && RSPEC_FOCUS_TAG.test(call.replace(RSPEC_EXAMPLE, ''));
}

function isFocusedTest({ code, file }) {
  if (file.extension === 'rb') {
    return isRSpecFocus(code);
  }
  if (file.extension === 'go') {
    return GINKGO_FOCUSED.test(code);
  }
  for (const match of code.matchAll(FOCUSED_CALL)) {
    const before = code.slice(0, match.index).trimEnd();
    if (before.endsWith('.') || before.endsWith('#')) {
      continue;
    }
    if (match[1] && !isJasmineFocus(code, match)) {
      continue;
    }
    return true;
  }
  return FOCUSED_OPTION.test(code);
}

export const RULES = [
  {
    id: 'empty-catch',
    weight: HIGH,
    defaultOn: true,
    scope: 'line',
    message: 'Error swallowed. Log it, handle it, or let it throw.',
    appliesTo: hasCatchAndDebugRules,
    check: isEmptyCatch,
  },
  {
    id: 'focused-test',
    weight: HIGH,
    defaultOn: true,
    scope: 'line',
    needsCode: true,
    message: 'Remove the test focus so the other tests run too.',
    appliesTo: (file) => isCodeFile(file) && file.isTest && !file.isFixture
      && (JAVASCRIPT_EXTENSIONS.includes(file.extension) || file.extension === 'rb' || (file.extension === 'go' && file.path.endsWith('_test.go'))),
    check: isFocusedTest,
  },
  {
    id: 'placeholder-code',
    weight: HIGH,
    defaultOn: true,
    scope: 'line',
    message: 'Unfinished code pasted from a chat.',
    appliesTo: isCodeFile,
    check: (ctx) => isPlaceholderComment(ctx) || isPlaceholderStub(ctx),
  },
  {
    id: 'edit-marker',
    weight: HIGH,
    defaultOn: true,
    scope: 'line',
    message: 'Edit or conflict marker left in the file.',
    appliesTo: (file) => isCodeFile(file) && !file.isTest && !file.isFixture,
    check: (ctx) => !ctx.isMarkup && EDIT_MARKER.test(ctx.text),
  },
  {
    id: 'source-code-fence',
    weight: HIGH,
    defaultOn: true,
    scope: 'line',
    message: 'Remove the Markdown code fence left in the source file.',
    appliesTo: (file) => isCodeFile(file) && !file.isFixture,
    check: (ctx) => ctx.isFileBoundary && /^\s*`{3,}(?:[\w.+#-]+)?\s*$/.test(ctx.text),
  },
  {
    id: 'chat-citation',
    weight: HIGH,
    defaultOn: true,
    scope: 'line',
    message: 'Citation marker pasted from a chat.',
    appliesTo: (file) => !file.isTest && !file.isFixture,
    // The page text of an HTML file is content, so only its comments are read.
    check: (ctx) => matchesAny(ctx.isMarkup ? ctx.comment ?? '' : ctx.text, CHAT_CITATIONS),
  },
  {
    id: 'placeholder-test',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    needsCode: true,
    message: 'This test cannot fail, so it checks nothing.',
    appliesTo: (file) => file.isTest && !file.isFixture
      && (JAVASCRIPT_EXTENSIONS.includes(file.extension) || ['py', 'java', 'kt', 'kts', 'cs', 'go', 'rs', 'swift'].includes(file.extension)),
    check: (ctx) => {
      if (ctx.isCommentLine && !JAVASCRIPT_EXTENSIONS.includes(ctx.file.extension)) {
        return false;
      }
      if (ctx.file.extension === 'py') {
        // A trailing `# smoke test` annotation must not hide the placeholder
        // (codex P2 on #199).
        return isPlaceholderPythonTest(ctx);
      }
      // A fixture string or a trailing comment can hold the same text, and neither
      // is a test that cannot fail (codex P2 on #199). The tracked JavaScript code
      // view also elides lines inside a multiline template fixture, not just
      // same-line strings (codex P2 on #199). Leading block comments can also leave
      // executable code on the same line, so inspect the tracked view there too
      // (codex P2 on #199).
      const code = ctx.jsxCode ?? withoutJsxText(ctx.code ?? codeBeforeComment(ctx.text, '//'), ctx.file.extension);
      if (matchesAny(withoutStrings(code), PLACEHOLDER_TEST_ASSERTIONS)) {
        return true;
      }
      return JAVASCRIPT_EXTENSIONS.includes(ctx.file.extension) && hasPlaceholderTestCall(code);
    },
  },
  {
    id: 'catch-rethrow',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    message: 'This try/catch does nothing. Remove it.',
    appliesTo: hasCatchAndDebugRules,
    check: isCatchRethrow,
  },
  {
    id: 'debug-leftover',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    needsCode: /\bdebugger\b|\bbreakpoint\(|\bset_trace\(|\bconsole\.debug\(/,
    message: 'Debug output left behind.',
    // An example prints to show its output, so its `console.log` is the point (#73).
    appliesTo: (file) => hasCatchAndDebugRules(file) && !file.isTest && !file.isExample && !isScriptFile(file),
    check: (ctx) => {
      if (ctx.isCommentLine || ctx.isStringLine) {
        return false;
      }
      if (matchesAny(ctx.text, DEBUG_OUTPUT_TEXT)) {
        return true;
      }
      const isPython = ctx.file.extension === 'py';
      if (isPython || JAVASCRIPT_EXTENSIONS.includes(ctx.file.extension)) {
        const code = codeBeforeComment(ctx.code ?? withoutStrings(ctx.text), isPython ? '#' : '//')
          .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '');
        if (matchesAny(code, isPython ? DEBUG_OUTPUT_CODE_ONLY.py : DEBUG_OUTPUT_CODE_ONLY.js)) {
          return true;
        }
      } else if (matchesAny(ctx.text, DEBUG_OUTPUT_RAW)) {
        return true;
      }
      const marker = ['rb', 'ps1', 'psm1'].includes(ctx.file.extension) ? '#' : '//';
      const printCall = DEBUG_PRINT_BY_EXTENSION[ctx.file.extension];
      if (printCall && printCall.test(codeBeforeComment(ctx.text, marker))) {
        return true;
      }
      const pattern = DEBUG_BY_EXTENSION[ctx.file.extension];
      if (!pattern) {
        return false;
      }
      // Keep string contents for print(f"{x=}") and print("here"), but blank them
      // for debugger calls so a quoted example stays quiet.
      if (ctx.file.extension === 'py') {
        const code = codeBeforeComment(ctx.text, '#');
        return pattern.test(code) || (!ctx.startsInString && PYTHON_DEBUGGER_CALL.test(withoutStrings(code)));
      }
      if (ctx.startsInString && ['rb', 'cs', 'go', 'dart', 'ps1', 'psm1'].includes(ctx.file.extension)) {
        return false;
      }
      const code = ctx.file.extension === 'php'
        ? maskStrings(ctx.text).split(marker)[0]
        : withoutStrings(ctx.text).split(marker)[0];
      const source = ['cs', 'go', 'dart'].includes(ctx.file.extension)
        ? code.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
        : code;
      if (!pattern.test(source)) {
        return false;
      }
      return ctx.file.extension !== 'php' || isPhpDebugCallOutsideWrapper(code, ctx.debugWrappers);
    },
  },
  {
    id: 'type-escape',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    needsCode: /\bany\b|\bunknown\b/,
    message: 'The type checker was silenced instead of satisfied.',
    appliesTo: (file) => !file.isTest && (TYPESCRIPT_EXTENSIONS.includes(file.extension) || file.extension === 'py' || file.extension === 'vue' || file.extension === 'svelte' || file.extension === 'astro'),
    check: (ctx) => {
      if (ctx.file.extension === 'py') {
        return hasPythonSuppression(ctx, /^type:\s*ignore$/);
      }
      if ((ctx.file.extension === 'vue' || ctx.file.extension === 'svelte' || ctx.file.extension === 'astro') && !TYPESCRIPT_EXTENSIONS.includes(ctx.blockExtension)) {
        return false;
      }
      if (ctx.comment !== null && /^@ts-(?:ignore|nocheck)\b/.test(ctx.comment)) {
        return true;
      }
      return !ctx.isCommentLine && matchesAny(ctx.code ?? withoutStrings(ctx.text), TYPESCRIPT_ESCAPES);
    },
  },
  {
    id: 'lint-escape',
    weight: LOW,
    defaultOn: true,
    scope: 'line',
    message: 'Linter silenced without naming a rule. Name the rule or fix the warning.',
    appliesTo: (file) => !file.isTest && LINT_ESCAPE_EXTENSIONS.includes(file.extension),
    check: isLintEscape,
  },
  {
    id: 'change-history-comment',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    message: 'Comments describe the code, not your edit. Put history in the commit.',
    appliesTo: isCodeFile,
    // A docstring may record API history on purpose, such as the text under a
    // Sphinx `.. versionchanged::` line.
    check: (ctx) => ctx.comment !== null && !ctx.isDocstring && !ctx.previousIsComment && isHistoryComment(ctx.comment),
  },
  {
    id: 'narration-comment',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    message: 'The AI is talking to you, not to the next reader.',
    appliesTo: isCodeFile,
    check: (ctx) => ctx.comment !== null && NARRATION.test(ctx.comment),
  },
  {
    id: 'chat-reply-markdown',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    message: 'A chat reply was pasted into the docs.',
    appliesTo: (file) => isMarkdownFile(file) && !file.isTest && !file.isExample,
    // check.js marks lines inside a code fence; a sample there is not the assistant talking.
    // With --stdin the fences above a diff are unknown, so the rule stays silent there.
    check: (ctx) => ctx.fenceKnown !== false && !ctx.inFence && CHAT_REPLY.test(ctx.text.trimStart()),
  },
  {
    id: 'sandbox-path',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    message: 'Link or path into a chat sandbox.',
    appliesTo: (file) => !file.isTest && !file.isFixture,
    // The page text of an HTML file is content, so only its comments are read.
    check: (ctx) => hasSandboxPath(ctx.isMarkup ? ctx.comment ?? '' : ctx.text),
  },
  {
    id: 'disclaimer-comment',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    message: 'If it matters in production, do it now or open an issue.',
    appliesTo: (file) => isCodeFile(file) && !file.isExample,
    check: (ctx) => ctx.comment !== null && (matchesAny(ctx.comment, DISCLAIMERS)
      || (!ctx.file.isTest && matchesAny(ctx.comment, TEST_DISCLAIMERS))),
  },
  {
    id: 'placeholder-value',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    message: 'Placeholder value left in real code.',
    messageFor: (file) => (isMarkdownFile(file) ? 'Template blank left in the docs.' : null),
    appliesTo: (file) => !file.isTest && !file.isExample
      && (isCodeFile(file) || (isMarkdownFile(file) && !isContributingFile(file) && !isTemplateFile(file))),
    check: (ctx) => {
      if (isMarkdownFile(ctx.file)) {
        return isMarkdownPlaceholderValue(ctx.text);
      }
      return !ctx.isCommentLine && (isPlaceholderValue(ctx.text)
        || (['yml', 'yaml'].includes(ctx.file.extension) && YAML_PLACEHOLDER_VALUE.test(ctx.text)));
    },
  },
  {
    id: 'secret-fallback',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'line',
    message: 'Secret with a public fallback. Stop when the variable is missing.',
    appliesTo: (file) => SECRET_FALLBACK_EXTENSIONS.includes(file.extension) && !file.isTest && !file.isExample,
    check: (ctx) => {
      if (['vue', 'svelte', 'astro'].includes(ctx.file.extension)
        && (ctx.isMarkup || !JAVASCRIPT_EXTENSIONS.includes(ctx.blockExtension))) {
        return false;
      }
      return !ctx.isCommentLine && hasSecretFallback(ctx) && !isPlaceholderValue(ctx.text);
    },
  },
  {
    id: 'restating-comment',
    weight: LOW,
    defaultOn: true,
    scope: 'line',
    message: 'Comment repeats the next line. Say why, or delete it.',
    appliesTo: (file) => isCodeFile(file) && file.extension !== 'proto',
    check: isRestatingComment,
  },
  {
    id: 'commented-out-code',
    weight: LOW,
    defaultOn: true,
    scope: 'line',
    message: 'Commented-out code. Delete it, Git keeps the old version.',
    appliesTo: (file) => STATEMENT_EXTENSIONS.includes(file.extension) && !file.isExample,
    check: isCommentedOutCode,
  },
  {
    id: 'emoji-in-code',
    weight: LOW,
    defaultOn: true,
    scope: 'line',
    message: 'Emoji in code or logs.',
    appliesTo: (file) => isCodeFile(file) && !file.isTest && !CONFIG_EXTENSIONS.includes(file.extension),
    check: (ctx) => {
      if (ctx.comment !== null && EMOJI_AT_START.test(ctx.comment)) {
        return true;
      }
      const isLogCall = LOG_CALL.test(ctx.text) || LOG_STATEMENT_BY_EXTENSION[ctx.file.extension]?.test(ctx.text);
      return !ctx.isCommentLine && isLogCall && EMOJI.test(ctx.text);
    },
  },
  {
    id: 'em-dash',
    weight: LOW,
    defaultOn: false,
    scope: 'line',
    message: 'The em dash is the best-known sign of unedited AI text.',
    appliesTo: () => true,
    check: (ctx) => ctx.text.includes(EM_DASH),
  },
  {
    id: 'buzzword',
    weight: LOW,
    defaultOn: true,
    scope: 'line',
    message: 'Marketing words where plain words would do.',
    appliesTo: () => true,
    check: (ctx) => {
      const text = ctx.file.style === 'text' ? ctx.text : ctx.comment;
      return text !== null && matchesAny(text, BUZZWORDS);
    },
  },
  {
    id: 'chat-reply-commit',
    weight: MEDIUM,
    defaultOn: true,
    scope: 'commit',
    message: 'Remove the pasted chat reply from the commit message.',
    appliesTo: () => false,
    check: (ctx) => {
      const line = ctx.text.trimStart();
      return CHAT_REPLY.test(line) || COMMIT_MESSAGE_INTRO.test(line);
    },
  },
  {
    id: 'ai-attribution',
    weight: HIGH,
    defaultOn: false,
    scope: 'commit',
    message: 'Tool credit in the commit message.',
    appliesTo: () => false,
    check: (ctx) => matchesAny(ctx.text.trim(), AI_ATTRIBUTION),
  },
];
