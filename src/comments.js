// Finds the comment part of a line, optionally carrying multiline string state.
// A marker counts only outside quotes and at the line start or after whitespace,
// so "https://x.io" and color: "#fff" are not comments.

const MARKERS = { slash: '//', hash: '#', dash: '--' };
// A marker right after one of these closes code, so it starts a comment even without a space
// (`load();// note`). A `:` is left out so that `http://` stays a URL.
const CODE_END = /[;)\]{},]/;
// The languages where a `#` right after code is always a comment. Ruby and Elixir write `#{x}`
// in regexes and `%w[]` lists, Perl writes `qq{#...}`, and YAML needs a space before the `#`.
const HASH_AFTER_CODE_EXTENSIONS = new Set(['py', 'toml', 'r']);

// A line inside a /* ... */ block starts with `*` and then a space, another `*`, the `/`
// that closes it, or nothing. A `*` glued to a name or a paren is code: a pointer write
// such as `*out = 0` (#34).
export const BLOCK_LINE_STAR = /^\*(?:[\s*/]|$)/;
const SHELL_EXTENSIONS = new Set(['sh', 'bash', 'zsh']);
const POWERSHELL_EXTENSIONS = new Set(['ps1', 'psm1']);
const POWERSHELL_BLOCK = { open: '<#', close: '#>', nest: false };
const NIM_BLOCK = { open: '#[', close: ']#', nest: true };
const JULIA_BLOCK = { open: '#=', close: '=#', nest: true };
const SQL_BLOCK = { open: '/*', close: '*/', nest: false };
const TERRAFORM_BLOCK = { open: '/*', close: '*/', nest: false };
const PERL_EXTENSIONS = new Set(['pl', 'pm']);
const TERRAFORM_EXTENSIONS = new Set(['tf', 'tfvars', 'hcl']);
const FSHARP_EXTENSIONS = ['fs', 'fsx', 'fsi'];
const HEREDOC_EXTENSIONS = new Set(['rb', 'cr', ...SHELL_EXTENSIONS, ...PERL_EXTENSIONS]);
// Ruby heredocs take no space after `<<`, since `a << b` is a shift. Shell allows one,
// and a backslash before the word, as in `cat << EOF` and `cat <<\EOF`.
const RUBY_HEREDOC = /^<<([-~]?)(?:'(\w+)'|"(\w+)"|([A-Za-z_]\w*))/;
const SHELL_HEREDOC = /^<<(-?)[ \t]*(?:'(\w+)'|"(\w+)"|\\?([A-Za-z_]\w*))/;
// Perl allows a space only before a quoted word, and a quoted word can hold spaces.
const PERL_HEREDOC = /^<<(~?)(?:[ \t]*'([^']+)'|[ \t]*"([^"]+)"|([A-Za-z_]\w*))/;
// Crystal heredocs always have the `-`.
const CRYSTAL_HEREDOC = /^<<(-)(?:'(\w+)'|"(\w+)"|([A-Za-z_]\w*))/;
// Terraform has no `<<` operator, and nothing may follow the word on its line.
const TERRAFORM_HEREDOC = /^<<(-?)([\p{ID_Start}_][\p{ID_Continue}-]*)\s*$/u;
// Kotlin, Scala, C# and F# have raw strings between triple quotes, which run over many lines.
const RAW_TRIPLE_QUOTE_EXTENSIONS = new Set(['kt', 'kts', 'scala', 'cs', ...FSHARP_EXTENSIONS]);
// `@"..."` runs over many lines, and a backslash in it is plain text.
const VERBATIM_STRING_EXTENSIONS = new Set(['cs', ...FSHARP_EXTENSIONS]);
const GROOVY_EXTENSIONS = new Set(['groovy', 'gradle']);
const APOSTROPHE_EXTENSIONS = new Set(['yml', 'yaml', 'mk']);
const NESTED_COMMENT_EXTENSIONS = new Set(['rs', 'kt', 'kts', 'scala', 'swift', 'dart']);
export const PHP_EXTENSIONS = new Set(['php', 'phtml', 'blade.php']);
const BACKTICK_EXTENSIONS = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'go']);

function getHeredocSyntax(extension) {
  if (extension === 'rb') {
    return RUBY_HEREDOC;
  }
  if (extension === 'cr') {
    return CRYSTAL_HEREDOC;
  }
  return PERL_EXTENSIONS.has(extension) ? PERL_HEREDOC : SHELL_HEREDOC;
}

export function getBlockCommentSyntax(extension) {
  if (POWERSHELL_EXTENSIONS.has(extension)) {
    return POWERSHELL_BLOCK;
  }
  if (extension === 'jl') {
    return JULIA_BLOCK;
  }
  if (extension === 'nim') {
    return NIM_BLOCK;
  }
  if (extension === 'sql') {
    return SQL_BLOCK;
  }
  if (TERRAFORM_EXTENSIONS.has(extension)) {
    return TERRAFORM_BLOCK;
  }
  return null;
}

// Tracks block nesting where supported so inner close markers do not end an outer comment early.
function scanBlockComment(text, start, block, initialDepth = 1) {
  let depth = initialDepth;
  for (let i = start; i < text.length; i += 1) {
    if (block.nest && text.startsWith(block.open, i)) {
      depth += 1;
      i += block.open.length - 1;
    } else if (text.startsWith(block.close, i)) {
      depth -= 1;
      if (depth === 0) {
        return { closeAt: i, depth: 0 };
      }
      i += block.close.length - 1;
    }
  }
  return { closeAt: -1, depth };
}

// Reads on from inside a `/*` comment. Rust, Kotlin and Scala nest them, so an inner close does not
// end the outer one.
export function scanSlashBlock(text, start, extension, depth = 1) {
  return scanBlockComment(text, start, { open: '/*', close: '*/', nest: NESTED_COMMENT_EXTENSIONS.has(extension) }, depth);
}

// Languages where a string or block can start on one line and end on a later one.
const TRACKED_EXTENSIONS = new Set([
  'py', 'gd', 'star', 'nim', 'fish', 'cmake', 'lua', 'bicep', 'graphql', 'gql', 'toml', 'jl', 'sql', 'java', 'swift', 'rs',
  ...RAW_TRIPLE_QUOTE_EXTENSIONS, ...GROOVY_EXTENSIONS, ...POWERSHELL_EXTENSIONS, ...BACKTICK_EXTENSIONS,
  ...HEREDOC_EXTENSIONS, ...TERRAFORM_EXTENSIONS,
]);

export function tracksMultilineStrings(extension) {
  return TRACKED_EXTENSIONS.has(extension);
}

const QUOTES = ['"', "'", '`'];
// CMake closes `[==[` with `]==]`.
const LONG_BRACKET = /^\[(=*)\[/;
const GRAPHQL_EXTENSIONS = new Set(['graphql', 'gql']);
// A plain string in these languages can run over several lines.
const MULTILINE_STRING_EXTENSIONS = new Set([...SHELL_EXTENSIONS, 'fish', ...FSHARP_EXTENSIONS, 'cmake']);
const ESCAPE_OUTSIDE_STRINGS = new Set(['fish', 'cmake']);
const CHAR_LITERAL = /^'(?:\\[^']+|[^\\'])'/u;

// F#, Haskell and Nim write `'` in names and numbers too, as in `x'`, `'T` and `10'i32`.
function isQuoteInName(text, index) {
  return /\w/.test(text[index - 1] || '') || !CHAR_LITERAL.test(text.slice(index, index + 12));
}
const JSX_EXTENSIONS = new Set(['jsx', 'tsx']);
const REGEX_PREFIX_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'typeof',
  'void',
  'delete',
  'yield',
  'await',
  'instanceof',
  'in',
  'of',
]);

function isDocBlock(text, start = 0) {
  return text.startsWith('/**', start) || text.startsWith('/*!', start);
}

function cleanBlockComment(text, info) {
  info.isDocComment = isDocBlock(text);
  info.opensDocBlock = info.isDocComment && !text.includes('*/', 2);
  return text.replace(/^\/\*+/, '').replace(/^\*+/, '').replace(/\*\/\s*$/, '').trim();
}

// HTML ends a comment at `-->`, and also at `--!>`.
const HTML_COMMENT_END = /--!?>/;

// Returns the index just past the end of an HTML comment, searching from `from`, or -1 when
// the comment runs on past this text.
export function findHtmlCommentEnd(text, from = 0) {
  const match = HTML_COMMENT_END.exec(text.slice(from));
  return match === null ? -1 : from + match.index + match[0].length;
}

function cleanHtmlComment(text) {
  return text.replace(/^<!--/, '').replace(/--!?>\s*$/, '').trim();
}

const HTML_COMMENT_OR_TAG = /<!--|<[A-Za-z/!?]/g;
// A quote opens a value only after `=`, so the apostrophe in `<b don't` is text.
// A Svelte value such as `{() => save()}` is one piece, so its `>` does not end the tag.
const HTML_INSIDE_TAG = /<!--|>|=\s*["']|=\s*\{(?:[^{}]|\{[^{}]*\})*\}/g;

// Reads the comments on one line of markup. `state` carries an open comment, tag or quoted
// value to the next line. `markupText` is the line with everything but its comments blanked.
export function readHtmlComments(text, state = {}) {
  const comments = [];
  let markupText = '';
  let i = 0;
  while (i < text.length) {
    if (state.quote) {
      const close = text.indexOf(state.quote, i);
      if (close === -1) {
        break;
      }
      state.quote = null;
      i = close + 1;
      continue;
    }

    let start = i;
    if (!state.inComment) {
      const pattern = state.inTag ? HTML_INSIDE_TAG : HTML_COMMENT_OR_TAG;
      pattern.lastIndex = i;
      const match = pattern.exec(text);
      if (match === null) {
        break;
      }
      if (match[0] !== '<!--') {
        const last = match[0].at(-1);
        if (match[0][0] !== '=') {
          state.inTag = last !== '>';
        } else if (last !== '}') {
          state.quote = last;
        }
        i = match.index + match[0].length;
        continue;
      }
      start = match.index;
    }

    const end = findHtmlCommentEnd(text, state.inComment ? start : start + 4);
    const stop = end === -1 ? text.length : end;
    const raw = text.slice(start, stop);
    comments.push(state.inComment ? raw.replace(/--!?>\s*$/, '').trim() : cleanHtmlComment(raw));
    markupText += ' '.repeat(start - markupText.length) + raw;
    state.inComment = end === -1;
    i = stop;
  }
  return { comments, markupText: markupText + ' '.repeat(text.length - markupText.length) };
}

function isRegexStart(text, index) {
  let previous = index - 1;

  while (previous >= 0 && /\s/.test(text[previous])) {
    previous -= 1;
  }

  if (previous < 0) {
    return true;
  }

  const previousTwo = text.slice(
    Math.max(0, previous - 1),
    previous + 1
  );

  if (['&&', '||', '=>'].includes(previousTwo)) {
    return true;
  }

  if (['=', '(', ',', ':', '[', '!', '?', ';', '{'].includes(text[previous])) {
    return true;
  }

  let wordStart = previous + 1;
  while (wordStart > 0 && /[\w$]/.test(text[wordStart - 1])) {
    wordStart -= 1;
  }
  const previousWord = text.slice(wordStart, previous + 1);

  if (!REGEX_PREFIX_KEYWORDS.has(previousWord)) {
    return false;
  }

  return text[wordStart - 1] !== '.';
}

// One line with what its readers already found out. A tag or a regex can start at many
// places, and each try would read the rest of the line again, which made one long line take
// seconds.
export function newLineMemory(text) {
  return {
    text,
    lastTagEnd: text.lastIndexOf('>'),
    braceEnds: new Map(),
    closings: new Map(),
    operators: new Map(),
    tagStops: new Map(),
    regexEnds: null,
  };
}

// The index of the `/` that closes the regex opened at `start`, or -1.
function skipRegexLiteral(line, start) {
  line.regexEnds ??= readRegexEnds(line.text);
  return line.regexEnds[start + 1];
}

// For each index, where a regex that is open there ends. A `/` inside `[...]` closes no regex.
// Reading from the end needs one pass, because each answer follows from the next character's.
function readRegexEnds(text) {
  const ends = new Int32Array(text.length + 2).fill(-1);
  const endsInClass = new Int32Array(text.length + 2).fill(-1);
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const char = text[i];
    const next = char === '\\' ? i + 2 : i + 1;
    ends[i] = char === '[' ? endsInClass[next] : ends[next];
    endsInClass[i] = char === ']' ? ends[next] : endsInClass[next];
    if (char === '/') {
      ends[i] = i;
    }
  }
  return ends;
}

// A Rust lifetime such as 'a or 'static has no closing quote, so it is not
// the start of a character literal. A character literal such as 'a' or '/'
// does close, and still hides any marker inside it.
function isRustLifetime(text, index) {
  const match = /^'[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(index));
  return match !== null && text[index + match[0].length] !== "'";
}

// A `<<` that shifts bits instead of opening a heredoc: `a<<b` in Ruby and Perl, and anything
// inside `((...))` arithmetic in shell, such as `$((1<<n))`.
function isShift(text, index, extension) {
  if (extension === 'rb' || extension === 'cr' || PERL_EXTENSIONS.has(extension)) {
    return /[\w)\]}]/.test(text[index - 1] || '');
  }
  const before = text.slice(0, index);
  return before.lastIndexOf('((') > before.lastIndexOf('))');
}

// Between the `>` that closes a tag and the next `<` is JSX text, where quotes and
// backticks are shown, not parsed (#181). A `>` that belongs to an operator (`=>`,
// `>=`, `>>`, `->`) closes no tag, and a `<` starts one only before a name, `/` or
// `>`, so `a < b` is a comparison (codex P2 on #184).
const JSX_TAG_START = /[\p{ID_Start}$_/>]/u;
const NOT_A_TAG_CLOSER = new Set(['=', '-', '!', '<', '>']);
// An identifier, `)` or `]` right before `<` makes it a TypeScript type argument
// (`Array.of<string>(...)`, `styled(Button)<Props>`), not an element.
const IDENTIFIER_CHAR = /[\w$)\]]/;

// Characters that cannot appear in a tag's attribute list outside braces or a
// string. Their presence in a tag body makes it a comparison or a ternary
// (`a <b && b > 0`), not an element (codex P2 on #184).
const NOT_IN_A_TAG_BODY = new Set(['&', '|', '?', ';', '%']);

// Whether a `<T>` header starts in TypeScript type position: after `type X =`,
// inside a type literal/interface on the same line, or after a `:` annotation.
// Generic function types and call signatures need no comma or constraint.
function isTypeHeaderContext(text, open) {
  const line = text.slice(0, open);
  const trimmed = line.trimEnd();
  if (/\btype\s+[\w$]+\s*=\s*$/.test(trimmed) || trimmed.endsWith(':')) {
    return true;
  }
  const decl = /\b(?:type\s+[\w$]+\s*=\s*\{|interface\s+[\w$]+[^{]*\{)/.exec(line);
  if (!decl) {
    return false;
  }
  let depth = 1;
  for (const char of line.slice(decl.index + decl[0].length)) {
    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    }
  }
  return depth > 0;
}

// A TSX generic arrow header such as `<T,>(x: T) => ...` follows an expression
// start and ends in an arrow after its parenthesized parameters, so it is not a tag.
// A generic function type (`type F = <T>(x: T) => T`) or call signature
// (`type F = { <T>(x: T): T }`) in type position is also not a tag (codex P2 on #184).
function isGenericArrowHeader(line, open) {
  const { text } = line;
  if (!/[A-Za-z_$]/.test(text[open + 1])) {
    return false;
  }
  const close = findClosing(line, open, '>');
  if (close === -1) {
    return false;
  }
  let i = close + 1;
  while (text[i] === ' ') {
    i += 1;
  }
  const paramsEnd = text[i] === '(' ? findClosing(line, i, ')') : -1;
  if (paramsEnd === -1) {
    return false;
  }
  i = paramsEnd + 1;
  while (text[i] === ' ') {
    i += 1;
  }
  const hasArrow = text.startsWith('=>', i);
  if (!hasArrow && text[i] !== ':') {
    return false;
  }
  // What stands before the header is read last, because that is the slow part on a long line.
  if (isTypeHeaderContext(text, open)) {
    return true;
  }
  const before = text.slice(0, open).trimEnd();
  const startsExpression = before === '' || /[=(,:;!?&|[{]$/.test(before) || /\b(?:return|async|default)$/.test(before);
  return hasArrow && startsExpression && /[=,]|\bextends\b/.test(text.slice(open + 1, close));
}

// The index of the `closer` that matches the bracket at `open`, or -1. Brackets in quotes do
// not count. The brackets inside it are remembered too.
function findClosing(line, open, closer) {
  const { text, closings } = line;
  if (closings.has(open)) {
    return closings.get(open);
  }
  const waiting = [];
  let quote = null;
  for (let i = open; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === '\\') {
        i += 1;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (QUOTES.includes(char)) {
      quote = char;
    } else if (closings.has(i) && char === text[open]) {
      if (closings.get(i) === -1) {
        break;
      }
      i = closings.get(i);
    } else if (char === text[open]) {
      waiting.push(i);
    } else if (char === closer) {
      closings.set(waiting.pop(), i);
      if (waiting.length === 0) {
        return i;
      }
    }
  }
  waiting.forEach((bracket) => closings.set(bracket, -1));
  return -1;
}

// Reads a tag that starts at `open`, such as `<p>`, `<br />` or `</p>`. A `>` of an
// operator, a comparison, or a type argument closes no tag, so that case is null.
function readJsxTag(line, open, insideText) {
  const { text } = line;
  if (open > line.lastTagEnd) {
    return null;
  }
  const next = text[open + 1] ?? '';
  // Only an opening tag can be a type argument (`Array.of<string>`); a closing one
  // always ends an element, even right after a word. Inside JSX text a word before `<`
  // is text (`Hello<b>world</b>`), so no type argument is possible there.
  const afterIdentifier = !insideText && next !== '/' && open > 0 && IDENTIFIER_CHAR.test(text[open - 1]);
  if (!JSX_TAG_START.test(next) || afterIdentifier || isGenericArrowHeader(line, open)) {
    return null;
  }
  const close = text.indexOf('>', open + 1);
  // The `>` of a fragment `<>` is right after the `<`, so the `<` before it is not a `<<`.
  const closerIsOperator = close > open + 1 && NOT_A_TAG_CLOSER.has(text[close - 1]);
  // An operator before the `>` makes it a comparison or a ternary, not a tag.
  if (closerIsOperator || findStop(line, open, NOT_IN_A_TAG_BODY, line.operators) < close) {
    return null;
  }
  return {
    end: close,
    closing: next === '/',
    selfClosing: text[close - 1] === '/',
  };
}

// The index of the first of `stops` after the `<` at `open`, or the length of the line. A brace
// expression and a quoted attribute value may hold any character, so both are skipped. Every
// tag, brace and quote on the way there leads to the same place, so `known` remembers it.
export function findStop(line, open, stops, known) {
  const { text } = line;
  const passed = [];
  let i = open;
  while (i < text.length && !stops.has(text[i])) {
    const char = text[i];
    if (known.has(i)) {
      i = known.get(i);
      break;
    }
    if (char === '<' || char === '{' || QUOTES.includes(char)) {
      passed.push(i);
    }
    if (char === '{') {
      i = skipJsxExpression(line, i);
    } else if (QUOTES.includes(char)) {
      i = skipQuote(text, i);
    } else {
      i += 1;
    }
  }
  passed.forEach((index) => known.set(index, i));
  return i;
}

// The index after the quote that closes the one at `open`, or the length of the line.
function skipQuote(text, open) {
  for (let i = open + 1; i < text.length; i += 1) {
    if (text[i] === '\\') {
      i += 1;
    } else if (text[i] === text[open]) {
      return i + 1;
    }
  }
  return text.length;
}

// The index after the `}` that closes the expression opened at `open`, where
// braces and quotes nest (codex P2 on #184). The braces inside it are remembered too.
export function skipJsxExpression(line, open) {
  const { text, braceEnds } = line;
  if (braceEnds.has(open)) {
    return braceEnds.get(open);
  }
  const openBraces = [open];
  let quote = null;
  const interpolation = [];
  for (let i = open + 1; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === '\\') {
        i += 1;
      } else if (quote === '`' && text.startsWith('${', i)) {
        interpolation.push(1);
        i += 1;
        quote = null;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (interpolation.length > 0) {
      const last = interpolation.length - 1;
      if (char === '{') {
        interpolation[last] += 1;
        continue;
      }
      if (char === '}') {
        interpolation[last] -= 1;
        if (interpolation[last] === 0) {
          interpolation.pop();
          quote = '`';
        }
        continue;
      }
    }
    if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) {
        break;
      }
      i = end + 1;
      continue;
    }
    if (char === '/' && text[i + 1] === '/') {
      break;
    }
    if (char === '/' && isRegexStart(text, i)) {
      const regexEnd = skipRegexLiteral(line, i);
      if (regexEnd !== -1) {
        i = regexEnd;
        continue;
      }
    }
    if (QUOTES.includes(char)) {
      quote = char;
    } else if (char === '{') {
      if (braceEnds.has(i)) {
        i = braceEnds.get(i) - 1;
      } else {
        openBraces.push(i);
      }
    } else if (char === '}') {
      braceEnds.set(openBraces.pop(), i + 1);
      if (openBraces.length === 0) {
        return i + 1;
      }
    }
  }
  openBraces.forEach((brace) => braceEnds.set(brace, text.length));
  return text.length;
}

// Walks the line once from its start and marks every position that is JSX text, so a
// `<` inside a JavaScript string is not read as a tag: `const tag = "<span>"; // Let me
// check` keeps its comment. The walk also tells a text quote from a string opener, so an
// apostrophe in JSX text does not open a string that eats the rest of the line. One walk
// per line, not one per character: a long line would otherwise cost far more than it is
// worth. `openAtEnd` says the line ends inside an element.
function readJsxText(text) {
  const mask = new Uint8Array(text.length);
  // Each open element is one entry, so closing a child returns to its parent's
  // text instead of ending it.
  const open = [];
  const line = newLineMemory(text);
  let quote = null;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (quote) {
      if (char === '\\') {
        i += 1;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }

    // A block comment in JavaScript is a comment, not JSX text: `<p>` inside it must
    // not open an element and hide a real comment later on the line. Inside open JSX
    // text a `/*` is rendered text, not a JavaScript comment.
    if (open.length === 0 && char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) {
        break;
      }
      i = end + 1;
      continue;
    }

    if (open.length > 0) {
      if (char === '{') {
        // `{` switches back to JavaScript: it and its expression are not JSX text.
        i = skipJsxExpression(line, i) - 1;
        continue;
      }
      mask[i] = 1;
      if (char === '<') {
        const tag = readJsxTag(line, i, true);
        if (tag) {
          // A position inside a tag is not text, even for a child element.
          mask[i] = 0;
          i = tag.end;
          if (tag.closing) {
            open.pop();
          } else if (!tag.selfClosing) {
            open.push(true);
          }
        }
      }
      continue;
    }

    if (QUOTES.includes(char)) {
      quote = char;
    } else if (char === '<') {
      const tag = readJsxTag(line, i, false);
      if (tag) {
        i = tag.end;
        if (!tag.closing && !tag.selfClosing) {
          open.push(true);
        }
      }
    }
  }

  return { mask, openAtEnd: open.length > 0 };
}

function findInlineMarker(text, marker, extension, state, code) {
  let quote = state?.quote ?? null;
  let rustRaw = state?.rustRaw ?? false;
  let dartRaw = false;
  let verbatim = state?.verbatim ?? false;
  const line = newLineMemory(text);
  // A line without `<` holds no tag, so it holds no JSX text either.
  const jsx = JSX_EXTENSIONS.has(extension) && text.includes('<') ? readJsxText(text) : null;
  // Each open ${...} expression has its own brace depth; a nested template
  // can start another expression before the outer one ends.
  const interpolation = state?.interpolation;
  let continuedQuote = false;
  // A `[[` inside a Lua `--[==[` comment opens no string.
  let luaCommentEnd = 0;
  if (state?.luaComment) {
    const close = text.indexOf(state.luaComment);
    luaCommentEnd = close === -1 ? text.length : close + state.luaComment.length;
    if (close !== -1) state.luaComment = null;
  }

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (quote) {
      // A backslash is plain text in a Go raw string and in shell single quotes.
      const literal = char === '\\' && ((extension === 'go' && quote === '`') || (quote === "'" && SHELL_EXTENSIONS.has(extension))
        || quote === '*)' || (quote.startsWith('"""') && RAW_TRIPLE_QUOTE_EXTENSIONS.has(extension)) || (quote[0] === "'" && extension === 'toml') || (quote === "'''" && extension === 'bicep') || quote[0] === ']' || rustRaw || dartRaw || verbatim);
      if (char === '\\' && !literal) {
        continuedQuote = i === text.length - 1;
        i += 1;
      } else if (verbatim && text.startsWith('""', i)) {
        // `""` is a quote inside a verbatim string.
        i += 1;
      } else if (text.startsWith(quote, i)) {
        i += quote.length - 1;
        // Extra quotes at the end of a Scala raw string or a TOML string belong to its contents.
        if ((extension === 'scala' || extension === 'toml') && quote.length === 3) {
          while (text[i + 1] === quote[0]) i += 1;
        }
        quote = null;
        rustRaw = false;
        dartRaw = false;
        verbatim = false;
      } else if (interpolation && quote === '`' && BACKTICK_EXTENSIONS.has(extension) && extension !== 'go' && text.startsWith('${', i)) {
        interpolation.push(1);
        i += 1;
        quote = null;
      }
      continue;
    }

    if (interpolation?.length) {
      const last = interpolation.length - 1;
      if (char === '{') {
        interpolation[last] += 1;
      } else if (char === '}') {
        interpolation[last] -= 1;
        if (interpolation[last] === 0) {
          interpolation.pop();
          quote = '`';
        }
      }
    }

    if (state && HEREDOC_EXTENSIONS.has(extension)) {
      if (char === '\\') {
        i += 1;
        continue;
      }
      if (text.startsWith('<<', i) && text[i - 1] !== '<' && text[i + 2] !== '<' && !isShift(text, i, extension)) {
        const match = getHeredocSyntax(extension).exec(text.slice(i));
        if (match) {
          state.heredocs.push({ word: match[2] || match[3] || match[4], indent: match[1] });
          i += match[0].length - 1;
          continue;
        }
      }
    }

    // Recognized JSX text is shown to the user, not executed, so it is not code
    // either. Skip it before the quote and code paths, so a backtick in text opens
    // no template and a call-looking string in text never reaches the rules (#181,
    // codex P2 on #184). A text node that spills onto the next line has no tag on
    // that line to prove it, so the skipped backtick is remembered until its
    // partner is skipped too.
    if (jsx?.mask[i]) {
      if (state && char === '`') {
        state.jsxBacktick = !state.jsxBacktick;
      }
      continue;
    }

    if (extension === 'rs' && /[rbc]/.test(char) && !/\w/.test(text[i - 1] || '')) {
      const raw = /^(?:[bc]?r)(#{0,255})"/.exec(text.slice(i));
      if (raw) {
        quote = '"' + raw[1];
        rustRaw = true;
        i += raw[0].length - 1;
        continue;
      }
    }

    const hasBrackets = extension === 'cmake' || (extension === 'lua' && i >= luaCommentEnd);
    const bracket = state && hasBrackets && char === '[' ? LONG_BRACKET.exec(text.slice(i)) : null;
    if (bracket) {
      quote = `]${bracket[1]}]`;
      i += bracket[0].length - 1;
      continue;
    }

    // CMake has only `"` strings.
    if (QUOTES.includes(char) && (extension !== 'cmake' || char === '"')) {
      code?.push('""');
      if (char === "'" && extension === 'rs' && isRustLifetime(text, i)) {
        continue;
      }
      if (char === "'" && (extension === 'hs' || FSHARP_EXTENSIONS.includes(extension)) && isQuoteInName(text, i)) {
        continue;
      }
      // A shell option such as `cut -d'#'` in a `run: |` block or `$(shell ...)` still opens a string.
      if (char === "'" && APOSTROPHE_EXTENSIONS.has(extension) && /[\p{L}\p{N}]/u.test(text[i - 1] || '')
        && !/(?:^|\s)-[A-Za-z]$/.test(text.slice(Math.max(0, i - 3), i))) {
        continue;
      }
      if (char === '`' && state?.jsxBacktick) {
        state.jsxBacktick = false;
        continue;
      }
      const triple = char.repeat(3);
      const multilineText = (extension === 'java' || extension === 'swift') && char === '"' && /^[ \t\f]*$/.test(text.slice(i + 3));
      const tripleQuoted = extension === 'py' || extension === 'gd' || extension === 'star' || extension === 'toml' || GROOVY_EXTENSIONS.has(extension) ? char !== '`'
        : extension === 'bicep' ? char === "'"
        : GRAPHQL_EXTENSIONS.has(extension) ? char === '"'
        : multilineText || (RAW_TRIPLE_QUOTE_EXTENSIONS.has(extension) && char === '"');
      const opensVerbatim = char === '"' && VERBATIM_STRING_EXTENSIONS.has(extension) && /@\$?$/.test(text.slice(Math.max(0, i - 2), i));
      if (state && tripleQuoted && !opensVerbatim && text.startsWith(triple, i)) {
        // C# takes three or more quotes, and the string ends at the same number.
        quote = extension === 'cs' ? /^"+/.exec(text.slice(i))[0] : triple;
        i += quote.length - 1;
      } else {
        quote = char;
        dartRaw = extension === 'dart' && (char === "'" || char === '"') && text[i - 1] === 'r' && !/\w/.test(text[i - 2] || '');
        verbatim = opensVerbatim;
        if (state) {
          state.jsxBacktick = false;
        }
      }
      continue;
    }

    // `\"` outside a string is a plain character here, as in shell.
    if (char === '\\' && ESCAPE_OUTSIDE_STRINGS.has(extension)) {
      code?.push('  ');
      i += 1;
      continue;
    }

    // F# has `(* *)` comments, and `(*)` is the multiply operator.
    if (state && FSHARP_EXTENSIONS.includes(extension) && text.startsWith('(*', i) && text[i + 2] !== ')') {
      quote = '*)';
      i += 1;
      continue;
    }

    const afterSpace = i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t'
      || (CODE_END.test(text[i - 1]) && (marker !== '#' || HASH_AFTER_CODE_EXTENSIONS.has(extension)));
    // PHP takes `#` as well as `//`. A `#` with no space before it is an HTML entity, a colour or
    // a link in the page around the code, and `#[` opens an attribute.
    const phpHash = marker === '//' && PHP_EXTENSIONS.has(extension) && char === '#' && text[i + 1] !== '['
      && (i === 0 || /[ \t]/.test(text[i - 1]));
    const startsHere = text.startsWith(marker, i) || phpHash;

    // In shell, # inside a word (including $#) is not a comment marker.
    const shellWord = SHELL_EXTENSIONS.has(extension)
      && !afterSpace && !/[;|&()<>]/.test(text[i - 1]);
    // A comment the rules do not read can still contain a delimiter we must ignore.
    // Perl uses # inside code too, as in $#list, and a real comment can still follow it. After `;` it is a comment.
    const hashInPerlCode = PERL_EXTENSIONS.has(extension) && text[i - 1] !== ';';
    if (startsHere && !shellWord && (afterSpace || (state && !hashInPerlCode))) {
      if (state) {
        state.quote = null;
        if (extension === 'rs') state.rustRaw = false;
        state.verbatim = false;
        // `#[[` in CMake and `--[[` in Lua open a comment that ends at `]]`, also some lines below.
        // In Lua, a `--` line inside it is still read.
        const block = extension === 'cmake' || (extension === 'lua' && i >= luaCommentEnd)
          ? LONG_BRACKET.exec(text.slice(i + marker.length)) : null;
        const close = block && `]${block[1]}]`;
        if (block && !text.includes(close, i)) {
          if (extension === 'lua') state.luaComment = close;
          else state.quote = close;
        }
        if (jsx && !jsx.openAtEnd) {
          state.jsxBacktick = false;
        }
      }
      return afterSpace ? i : -1;
    }

    if (state && marker === '//' && text.startsWith('/*', i)) {
      code?.push(' ');
      const { closeAt, depth } = scanSlashBlock(text, i + 2, extension);
      if (closeAt === -1) {
        state.inBlock = depth;
        state.inDocBlock = isDocBlock(text, i);
        break;
      }
      i = closeAt + 1;
      continue;
    }

    if ((marker === '//' || marker === '/*') && extension !== 'go' && extension !== 'rs' && char === '/' && isRegexStart(text, i)) {
      const regexEnd = skipRegexLiteral(line, i);

      if (regexEnd !== -1) {
        code?.push('""');
        i = regexEnd;
        continue;
      }
    }
    code?.push(char);
  }

  if (state) {
    // Ruby quotes stay on one line: a quote in a regex such as /["']/ would otherwise
    // hide every comment below it. Shell strings have no such literal, so they carry.
    const multiline = (quote && MULTILINE_STRING_EXTENSIONS.has(extension))
      || (quote === '`' && BACKTICK_EXTENSIONS.has(extension)) || quote?.length >= 3
      || (extension === 'rs' && (quote === '"' || rustRaw))
      || quote?.[0] === ']' || verbatim;
    state.quote = multiline || (code && continuedQuote) ? quote : null;
    if (extension === 'rs') state.rustRaw = rustRaw;
    state.verbatim = verbatim;
    // A backtick skipped in JSX text waits for its partner on a later line only while
    // the text is still open. A line whose elements all closed has seen the whole text
    // node, so a leftover backtick must not swallow the next real template opener.
    if (jsx && !jsx.openAtEnd) {
      state.jsxBacktick = false;
    }
  }
  return -1;
}

function lastNonEmpty(items) {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i] !== '') {
      return items[i];
    }
  }
  return '';
}

// The plain PowerShell string that is open after `code`, or null. `open` is the one that was open
// before it. A plain string can run over several lines.
function openPowerShellQuote(code, open) {
  let quote = open ?? null;
  for (let i = 0; i < code.length; i += 1) {
    const char = code[i];
    if (char === '`' && quote !== "'") {
      i += 1;
    } else if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '#' && /[\s;(){}|]/.test(code[i - 1] || ' ')) {
      return null;
    }
  }
  return quote;
}

// A here-string read by mistake never closes and hides every comment below it. So `@"` opens nothing
// inside a word, a comment such as `;# like @"`, or a string that began on a line above.
function opensHereString(before, openQuote) {
  return !/\w$/.test(before) && !/[;(){}|]#/.test(before) && openPowerShellQuote(before, openQuote) === null;
}

// Reads one character of a Terraform string and returns the index of the last character it used, or
// -1 in code. `${...}` and `%{...}` hold code with strings of its own, and `$${` is plain text.
// `open` lists the quotes and braces still to close.
function readTerraformString(text, i, open) {
  const char = text[i];
  const inString = open[open.length - 1] === '"';
  if (char === '"') {
    if (inString) {
      open.pop();
    } else {
      open.push('"');
    }
    return i;
  }
  if (!inString) {
    if (char === '{' && open.length > 0) {
      open.push('}');
    } else if (char === '}') {
      open.pop();
    }
    return -1;
  }
  if (char === '\\') {
    return i + 1;
  }
  if (text.startsWith('$${', i) || text.startsWith('%%{', i)) {
    return i + 2;
  }
  if (text.startsWith('${', i) || text.startsWith('%{', i)) {
    open.push('}');
    return i + 1;
  }
  return i;
}

function scanBlockLine(line, extension, state) {
  const block = getBlockCommentSyntax(extension);
  const isPowerShell = POWERSHELL_EXTENSIONS.has(extension);
  const isSql = extension === 'sql';
  const isTerraform = TERRAFORM_EXTENSIONS.has(extension);
  const lineMarkers = isTerraform ? [MARKERS.hash, MARKERS.slash] : [isSql ? MARKERS.dash : MARKERS.hash];
  // A commented-out `--`, `#` or `//` line inside a block is still read as a comment.
  const blockText = (text) => {
    if (isTerraform) {
      return text.trim().replace(/^\*+\s*/, '').replace(/^(?:#+|\/{2,})/, '').trimStart();
    }
    return isSql ? text.trim().replace(/^(?:\*+|-{2,})/, '').trimStart() : text.trim();
  };
  let quote = state?.quote ?? null;
  const openStrings = state?.interpolation ?? [];
  const text = line.trimStart();
  let i = 0;
  let terminatorLength = 0;
  if (isPowerShell && quote?.endsWith('@')) {
    // A here-string terminator must start in column one. Code can follow it.
    if (!line.startsWith(quote)) {
      return { comment: null, comments: [], codeText: line, isCommentLine: false, sawBlock: false };
    }
    terminatorLength = quote.length;
    i = terminatorLength;
    quote = null;
  }
  let blockDepth = state?.blockDepth ?? 0;
  const comments = [];
  const codeParts = [];
  let codeStart = 0;
  let sawBlock = false;
  // Where a Terraform comment ends, also one that is not read because it touches a value.
  let noteEnd = 0;

  if (blockDepth > 0) {
    const { closeAt, depth } = scanBlockComment(text, 0, block, blockDepth);
    if (closeAt === -1) {
      if (state) {
        state.blockDepth = depth;
      }
      const comment = blockText(text);
      return { comment, comments: [comment], codeText: '', isCommentLine: true, sawBlock: true };
    }
    const before = blockText(text.slice(0, closeAt));
    if (before !== '') {
      comments.push(before);
    }
    sawBlock = true;
    blockDepth = 0;
    i = closeAt + block.close.length;
    codeStart = i;
  }

  for (; i < text.length; i += 1) {
    const char = text[i];

    if (quote) {
      // Backslash is plain text in PowerShell strings; double-quoted strings escape with backtick.
      // An optimizer hint has no escapes, but MySQL strings do.
      const literal = quote === '*/' || (quote === "'" && isPowerShell) || (quote === '"""' && extension === 'nim');
      const escapeChar = isPowerShell && quote === '"' ? '`' : '\\';
      if (char === escapeChar && !literal) {
        i += 1;
      } else if (text.startsWith(quote, i)) {
        i += quote.length - 1;
        quote = null;
      }
      continue;
    }

    // PowerShell uses backtick as its escape character rather than a quote delimiter.
    if (isPowerShell && char === '`') {
      i += 1;
      continue;
    }

    if (state && isPowerShell && char === '@' && /^@["'][ \t]*$/.test(text.slice(i))
        && opensHereString([...codeParts, text.slice(codeStart, i)].join(' ').slice(terminatorLength), state.openQuote)) {
      quote = text[i + 1] + '@';
      break;
    }

    if (isTerraform) {
      const readTo = readTerraformString(text, i, openStrings);
      if (readTo !== -1) {
        i = readTo;
        continue;
      }
    }
    if (state && isTerraform && i >= noteEnd) {
      if (char === '#' || text.startsWith('//', i)) {
        noteEnd = text.length;
      } else if (text.startsWith('/*', i)) {
        const close = text.indexOf('*/', i + 2);
        noteEnd = close === -1 ? text.length : close + 2;
      }
    }
    if (state && isTerraform && i >= noteEnd && text.startsWith('<<', i)) {
      const heredoc = TERRAFORM_HEREDOC.exec(text.slice(i));
      if (heredoc) {
        state.heredocs.push({ word: heredoc[2], indent: heredoc[1] });
        break;
      }
    }

    // Only `"` opens a string in Terraform.
    if (!isTerraform && QUOTES.includes(char)) {
      // In Julia, ' right after a value, bracket, or transpose is transpose rather than a char literal.
      if (char === "'" && extension === 'jl' && /[\w)\]}']/.test(text[i - 1] || '')) {
        continue;
      }
      if (char === "'" && extension === 'nim' && isQuoteInName(text, i)) {
        continue;
      }
      const triple = char.repeat(3);
      if (state && ((extension === 'jl' && char !== "'") || (extension === 'nim' && char === '"')) && text.startsWith(triple, i)) {
        quote = triple;
        i += 2;
      } else {
        quote = char;
      }
      continue;
    }

    // A T-SQL name such as `[a/*b]` is not a comment. One with a quote in it is read as before.
    const bracketName = isSql && char === '[' ? /^\[[^[\]'"]*\]/.exec(text.slice(i)) : null;
    if (bracketName) {
      i += bracketName[0].length - 1;
      continue;
    }

    // SQL optimizer hints are directives. Like a quoted value, their contents are opaque.
    if (isSql && text.startsWith('/*+', i)) {
      quote = '*/';
      i += 2;
      continue;
    }

    const afterSpace = i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t';
    // In a heredoc that opened above the diff, `https://` and `/tmp/*` look like comments, so a
    // Terraform comment needs a space, the end of code or another comment before it. A block hides
    // the lines below it, so it does not open after `}` or `)`, as in `${path.module}/*`.
    const opensComment = isTerraform ? afterSpace || i === codeStart || CODE_END.test(text[i - 1]) : isSql || afterSpace;

    if (text.startsWith(block.open, i) && (!isTerraform || (opensComment && (i === codeStart || !/[)}]/.test(text[i - 1]))))) {
      codeParts.push(text.slice(codeStart, i));
      const { closeAt, depth } = scanBlockComment(text, i + block.open.length, block, 1);
      sawBlock = true;
      if (closeAt === -1) {
        const inner = blockText(text.slice(i + block.open.length));
        if (inner !== '') {
          comments.push(inner);
        }
        blockDepth = depth;
        codeStart = text.length;
        break;
      }
      const inner = blockText(text.slice(i + block.open.length, closeAt));
      if (inner !== '') {
        comments.push(inner);
      }
      i = closeAt + block.close.length - 1;
      codeStart = i + 1;
      continue;
    }

    const marker = opensComment && lineMarkers.find((candidate) => text.startsWith(candidate, i));
    if (marker) {
      codeParts.push(text.slice(codeStart, i));
      const inlineText = text.slice(i + marker.length).replace(/^[/#-]+/, '').trim();
      comments.push(inlineText);
      codeStart = text.length;
      quote = null;
      break;
    }
  }

  if (codeStart < text.length) {
    codeParts.push(text.slice(codeStart));
  }
  if (state) {
    // A one-character quote ends with its line, so an apostrophe hides no comment below it.
    state.quote = quote?.length > 1 ? quote : null;
    state.blockDepth = blockDepth;
    // Only the code in `${...}` can go on below. Text that no quote closes ends with its line.
    if (openStrings[openStrings.length - 1] === '"') {
      state.interpolation = [];
    }
  }

  const codeText = codeParts.join(' ').trim();
  if (state && isPowerShell) {
    state.openQuote = state.quote ? null : openPowerShellQuote(codeText.slice(terminatorLength), state.openQuote);
  }
  const hasCode = codeText !== '';
  const comment = comments.length > 0 ? lastNonEmpty(comments) : (sawBlock && !hasCode ? '' : null);
  const isCommentLine = !hasCode && (comments.length > 0 || sawBlock);
  return { comment, comments, codeText, isCommentLine, sawBlock };
}

export function readBlockLine(text, extension, state) {
  const trimmed = text.trimStart();
  if (extension !== 'sql' && !state.quote && !state.blockDepth && trimmed.startsWith('#!')) {
    return { comment: null, isCommentLine: false, isDoc: false };
  }
  const inDocBlock = state.blockDepth > 0 && state.inDocBlock;
  const { comment, comments, codeText, isCommentLine, sawBlock } = scanBlockLine(text, extension, state);
  const entry = { comment, comments, isCommentLine, isDoc: false };
  if (TERRAFORM_EXTENSIONS.has(extension)) {
    entry.isDocComment = inDocBlock || isDocBlock(trimmed);
    state.inDocBlock = entry.isDocComment;
  }
  if (sawBlock && !isCommentLine) {
    entry.text = codeText;
  }
  return entry;
}

// A `/* ... */` comment that follows code on the same line, such as `load();/* note */`.
function trailingBlockComment(text, extension, state, info) {
  const start = findInlineMarker(text, '/*', extension, state);
  if (start === -1) {
    return null;
  }
  const end = text.indexOf('*/', start + 2);
  const slice = end === -1 ? text.slice(start) : text.slice(start, end + 2);
  return cleanBlockComment(slice, info);
}

// Every `/* */` comment on a slash or CSS line, and a trailing `//` comment, in order. A marker
// inside a quoted string is text, so it is skipped. `openQuote` is the quote the line starts in.
export function readSlashComments(text, style, extension, openQuote = null) {
  if (openQuote && openQuote.length > 1) {
    return [];
  }
  const found = [];
  let quote = openQuote;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (char === '\\') {
        i += 1;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (text.startsWith('/*', i)) {
      const { closeAt } = scanSlashBlock(text, i + 2, extension);
      const end = closeAt === -1 ? text.length : closeAt;
      found.push(text.slice(i + 2, end).replace(/^\*+/, '').trim());
      if (closeAt === -1) {
        break;
      }
      i = closeAt + 1;
    } else if (style === 'slash' && text.startsWith('//', i)) {
      found.push(text.slice(i + 2).replace(/^[/#-]+/, '').trim());
      break;
    }
  }
  return found;
}

// Code can go on after a block comment closes, and a string or a new block comment that opens
// there can run over the next lines. Only `state` is updated.
export function trackAfterBlock(text, closeAt, extension, state) {
  const rest = text.slice(closeAt + 2);
  // Text follows a JSX comment, `{/* ... */}`, and a backtick in text opens nothing.
  if (rest.startsWith('}') && !state.interpolation.length) return;
  findInlineMarker(rest, '//', extension, state);
}

const BLADE_PHP_OPEN = /<\?(?:php(?![\w])|=|(?=\s|$))/iy;

// Reads Blade `{{-- ... --}}` comments on one line outside `<?php ... ?>` blocks.
// `state` carries an open Blade comment or PHP block/string across lines.
export function readBladeComments(text, state = {}) {
  const comments = [];
  const codeParts = [];
  let sawBlade = false;
  let i = 0;
  let codeStart = 0;

  if (state.inBladeComment) {
    sawBlade = true;
    const closeAt = text.indexOf('--}}');
    if (closeAt === -1) {
      const comment = text.trim();
      return { comment, comments: [comment], codeText: '', isCommentLine: true, sawBlade: true };
    }
    const before = text.slice(0, closeAt).trim();
    if (before !== '') {
      comments.push(before);
    }
    state.inBladeComment = false;
    i = closeAt + 4;
    codeStart = i;
  }

  while (i < text.length) {
    if (state.inPhpBlock) {
      const closeAt = text.indexOf('*/', i);
      if (closeAt === -1) {
        break;
      }
      state.inPhpBlock = false;
      i = closeAt + 2;
      continue;
    }
    if (state.phpQuote) {
      const char = text[i];
      if (char === '\\') {
        i += 2;
      } else if (char === state.phpQuote) {
        state.phpQuote = null;
        i += 1;
      } else {
        i += 1;
      }
      continue;
    }
    if (state.inPhp) {
      const char = text[i];
      if (text.startsWith('?>', i)) {
        state.inPhp = false;
        i += 2;
      } else if (text.startsWith('//', i) || (char === '#' && text[i + 1] !== '[')) {
        const close = text.indexOf('?>', i);
        if (close === -1) {
          break;
        }
        state.inPhp = false;
        i = close + 2;
      } else if (text.startsWith('/*', i)) {
        const close = text.indexOf('*/', i + 2);
        if (close === -1) {
          state.inPhpBlock = true;
          break;
        }
        i = close + 2;
      } else if (char === "'" || char === '"' || char === '`') {
        state.phpQuote = char;
        i += 1;
      } else {
        i += 1;
      }
      continue;
    }

    if (text.startsWith('{{--', i)) {
      sawBlade = true;
      codeParts.push(text.slice(codeStart, i));
      const closeAt = text.indexOf('--}}', i + 4);
      if (closeAt === -1) {
        const inner = text.slice(i + 4).trim();
        if (inner !== '') {
          comments.push(inner);
        }
        state.inBladeComment = true;
        codeStart = text.length;
        break;
      }
      const inner = text.slice(i + 4, closeAt).trim();
      if (inner !== '') {
        comments.push(inner);
      }
      i = closeAt + 4;
      codeStart = i;
      continue;
    }

    if (text[i] === '<' && text[i + 1] === '?') {
      BLADE_PHP_OPEN.lastIndex = i;
      const open = BLADE_PHP_OPEN.exec(text);
      if (open) {
        state.inPhp = true;
        i += open[0].length;
        continue;
      }
    }
    i += 1;
  }

  if (codeStart < text.length) {
    codeParts.push(text.slice(codeStart));
  }
  const codeText = codeParts.join(' ').trim();
  const hasCode = codeText !== '';
  const comment = comments.length > 0 ? lastNonEmpty(comments) : (sawBlade && !hasCode ? '' : null);
  const isCommentLine = sawBlade && !hasCode;
  return { comment, comments, codeText, isCommentLine, sawBlade };
}

export function getComment(text, style, extension = '', state = null, info = {}) {
  // Make passes a tab-prefixed recipe line to the shell instead of parsing it as Make syntax.
  if (style === 'hash' && extension === 'mk' && text.startsWith('\t')) {
    return null;
  }
  const trimmed = text.trimStart();

  if (style === 'html') {
    return readHtmlComments(text, state ?? {}).comments[0] ?? null;
  }

  if (extension === 'blade.php' && !state?.quote) {
    const blade = readBladeComments(text, state ?? {});
    if (blade.sawBlade) {
      if (blade.isCommentLine) {
        return blade.comment;
      }
      return getComment(blade.codeText, style, 'php', state, info) ?? blade.comment;
    }
  }

  if ((style === 'slash' || style === 'css') && !state?.quote) {
    const endTrimmed = trimmed.trimEnd();
    if (endTrimmed.startsWith('{/*') && endTrimmed.endsWith('*/}')) {
      return cleanBlockComment(endTrimmed.slice(1, -1).trim(), info);
    }
    if (trimmed.startsWith('/*') || BLOCK_LINE_STAR.test(trimmed)) {
      if (state && style === 'slash' && trimmed.startsWith('/*')) {
        const { closeAt } = scanSlashBlock(trimmed, 2, extension);
        if (closeAt !== -1) {
          trackAfterBlock(trimmed, closeAt, extension, state);
        }
      }
      return cleanBlockComment(trimmed, info);
    }
    if (style === 'css') {
      const blockStart = trimmed.indexOf('/*');
      if (blockStart !== -1 && (/\s/.test(trimmed[blockStart - 1]) || CODE_END.test(trimmed[blockStart - 1]))) {
        const blockEnd = trimmed.indexOf('*/', blockStart + 2);
        const slice = blockEnd === -1 ? trimmed.slice(blockStart) : trimmed.slice(blockStart, blockEnd + 2);
        return cleanBlockComment(slice, info);
      }
      return null;
    }
  }
  if (style === 'hash' && !state?.quote && !state?.blockDepth && trimmed.startsWith('#!')) {
    return null;
  }
  if (getBlockCommentSyntax(extension)) {
    return scanBlockLine(text, extension, state).comment;
  }

  const marker = MARKERS[style];
  if (!marker) {
    return null;
  }
  // The trailing `/*` scan needs the line's starting state (open quote, `${` depth, JSX text),
  // but the marker scan below mutates state, so the second scan gets its own copy.
  const hasBlock = style === 'slash' && trimmed.includes('/*');
  const blockState = hasBlock && state ? structuredClone(state) : null;
  const index = findInlineMarker(trimmed, marker, extension, state);
  if (index === -1) {
    return hasBlock ? trailingBlockComment(trimmed, extension, blockState, info) : null;
  }
  if (style === 'slash') {
    info.isDocComment = trimmed.startsWith('///', index) || trimmed.startsWith('//!', index);
  }
  // Zig `//!` is a doc comment, so its `!` is dropped. Other languages keep their reading.
  const leading = style === 'slash' && extension === 'zig' ? /^[/!#-]+/ : /^[/#-]+/;
  const markerLen = PHP_EXTENSIONS.has(extension) && trimmed[index] === '#' ? 1 : marker.length;
  return trimmed.slice(index + markerLen).replace(leading, '').trim();
}

export function consumeHeredocLine(text, extension, state) {
  if (!state?.heredocs.length) {
    return false;
  }
  const { word, indent } = state.heredocs[0];
  let terminator = text;
  if (TERRAFORM_EXTENSIONS.has(extension)) {
    // Terraform allows spaces around the word that ends a heredoc, also without the `-`.
    terminator = terminator.trim();
  } else if (indent && !SHELL_EXTENSIONS.has(extension)) {
    terminator = terminator.replace(/^[ \t]*/, '');
  } else if (indent === '-') {
    terminator = terminator.replace(/^\t*/, '');
  }
  if (terminator === word) {
    state.heredocs.shift();
  }
  return true;
}

// Unlike comment text, code can resume on the same line after a block comment.
export function readTestCode(lines, extension) {
  let state;
  return lines.map(({ number, text }, index) => {
    if (number !== lines[index - 1]?.number + 1) {
      state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
    }
    if (extension === 'rb') {
      if (consumeHeredocLine(text, extension, state)) {
        return '';
      }
      if (state.inBlock || /^=begin(?:\s|$)/.test(text)) {
        state.inBlock = !/^=end(?:\s|$)/.test(text);
        return '';
      }
    }
    if (state.inBlock) {
      const end = text.indexOf('*/');
      if (end === -1) {
        return '';
      }
      text = text.slice(end + 2);
      state.inBlock = false;
    }
    const code = state.quote ? ['""'] : [];
    findInlineMarker(text, extension === 'rb' || extension === 'py' ? '#' : '//', extension, state, code);
    return code.join('');
  });
}
