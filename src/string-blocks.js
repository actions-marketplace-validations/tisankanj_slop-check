// Blanks the text of multi-line strings in Dart, C++, PHP, Elixir and Zig before the comment and
// code readers see it, so a `//` or `#` line inside one is not a comment. Those readers then work
// as they always did, without state of their own for these languages.

import { PHP_EXTENSIONS, scanSlashBlock } from './comments.js';

const CPP_EXTENSIONS = ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'h'];
const ELIXIR_EXTENSIONS = ['ex', 'exs'];

// The sticky patterns are tried at one position, so a long line is not copied again and again.
const CHAR_LITERAL = /'(?:\\.[^']{0,8}|[^\\'])'/y;
const CPP_RAW = /(?:u8|[uUL])?R"([^\s()\\"]{0,16})\(/y;
const PHP_TAG = /<\?(?:php(?![\w])|=|(?=\s|$))/gi;
// Nothing may follow a PHP opener on its line. The word can be quoted.
const PHP_HEREDOC = /<<<[ \t]*(?:"([\p{L}_][\p{L}\p{N}_]*)"|'([\p{L}_][\p{L}\p{N}_]*)'|([\p{L}_][\p{L}\p{N}_]*))[ \t]*$/uy;
const ELIXIR_SIGIL = /~(?:[a-z]|[A-Z][A-Z0-9]*)([/|"'([{<])/y;
const SIGIL_CLOSERS = { '(': ')', '[': ']', '{': '}', '<': '>' };

function matchAt(pattern, text, index) {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

// The index after the quote that closes the string, or -1. `start` is the first index inside it.
// `hole` opens code inside the string, such as `${`, which has quotes and braces of its own.
function skipString(text, start, quote, { escapes = true, hole = null } = {}) {
  const open = [quote];
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    const inner = open[open.length - 1];
    // A `}` that is not the first of `open` closes a hole. A sigil can end at `}` too.
    if (inner === '}' && open.length > 1) {
      if (char === '"' || char === "'") {
        open.push(char);
      } else if (char === '{') {
        open.push('}');
      } else if (char === '}') {
        open.pop();
      }
    } else if (char === '\\' && escapes) {
      i += 1;
    } else if (char === inner) {
      open.pop();
      if (open.length === 0) {
        return i + 1;
      }
    } else if (hole && text.startsWith(hole, i)) {
      open.push('}');
      i += hole.length - 1;
    }
  }
  return -1;
}

// The index after the quote that closes a Dart string, or -1. `open` holds the strings and braces
// still to close, since the code in `${...}` can have strings of its own, also multi-line ones.
function findDartEnd(text, start, open) {
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    const { quote, raw } = open[open.length - 1];
    if (quote) {
      if (char === '\\' && !raw) {
        i += 1;
      } else if (text.startsWith(quote, i)) {
        open.pop();
        i += quote.length - 1;
        if (open.length === 0) {
          return i + 1;
        }
      } else if (!raw && text.startsWith('${', i)) {
        open.push({});
        i += 1;
      }
    } else if (text.startsWith('//', i)) {
      break;
    } else if (char === '"' || char === "'") {
      const string = openDartString(text, i);
      open.push(string);
      i += string.quote.length - 1;
    } else if (char === '{') {
      open.push({});
    } else if (char === '}') {
      open.pop();
    }
  }
  // Only a triple-quoted string and a `${` go on to the next line.
  while (open[open.length - 1]?.quote?.length === 1) {
    open.pop();
  }
  return -1;
}

function openDartString(text, i) {
  const triple = text[i].repeat(3);
  const quote = text.startsWith(triple, i) ? triple : text[i];
  return { quote, raw: text[i - 1] === 'r' && !/[\w$]/.test(text[i - 2] || '') };
}

// Reads a `/*` comment from `start`, and returns the index after it or the length of the line.
function skipBlockComment(text, start, extension, state, depth = 1) {
  const result = scanSlashBlock(text, start, extension, depth);
  if (result.closeAt === -1) {
    state.depth = result.depth;
    return text.length;
  }
  state.depth = 0;
  return result.closeAt + 2;
}

// Each reader takes the code at `i` and returns the index to read next. A multi-line string that
// opens there is added to `ranges`, and `state.findEnd` is set when it goes on below the line.
function readDart(text, i, state, ranges, extension) {
  const char = text[i];
  if (text.startsWith('//', i)) {
    return text.length;
  }
  if (text.startsWith('/*', i)) {
    return skipBlockComment(text, i + 2, extension, state);
  }
  if (char !== '"' && char !== "'") {
    return i + 1;
  }
  const open = [openDartString(text, i)];
  const { quote } = open[0];
  const end = findDartEnd(text, i + quote.length, open);
  if (quote.length === 3) {
    if (end === -1) {
      state.findEnd = (line) => findDartEnd(line, 0, open);
    }
    ranges.push([i, end === -1 ? text.length : end]);
  }
  return end === -1 ? text.length : end;
}

function readCpp(text, i, state, ranges, extension) {
  const char = text[i];
  if (text.startsWith('//', i)) {
    return text.length;
  }
  if (text.startsWith('/*', i)) {
    return skipBlockComment(text, i + 2, extension, state);
  }
  // A name that only ends in `R`, such as a macro before a string, opens no raw string.
  const raw = /[uULR]/.test(char) && !/\w/.test(text[i - 1] || '') ? matchAt(CPP_RAW, text, i) : null;
  if (raw) {
    const closer = `)${raw[1]}"`;
    const findEnd = (line, start = 0) => {
      const at = line.indexOf(closer, start);
      return at === -1 ? -1 : at + closer.length;
    };
    const end = findEnd(text, i + raw[0].length);
    if (end === -1) {
      state.findEnd = findEnd;
    }
    ranges.push([text.indexOf('"', i), end === -1 ? text.length : end]);
    return end === -1 ? text.length : end;
  }
  if (char === '"') {
    const end = skipString(text, i + 1, char);
    return end === -1 ? text.length : end;
  }
  // `1'000'000` has quotes that open nothing, so only a whole char literal is skipped.
  if (char === "'" && matchAt(CHAR_LITERAL, text, i)) {
    return CHAR_LITERAL.lastIndex;
  }
  return i + 1;
}

function readZig(text, i, state, ranges) {
  const char = text[i];
  if (text.startsWith('//', i)) {
    return text.length;
  }
  if (text.startsWith('\\\\', i)) {
    ranges.push([i, text.length]);
    return text.length;
  }
  if (char === '"') {
    const end = skipString(text, i + 1, char);
    return end === -1 ? text.length : end;
  }
  if (char === "'" && matchAt(CHAR_LITERAL, text, i)) {
    return CHAR_LITERAL.lastIndex;
  }
  return i + 1;
}

// A PHP string can run over lines, and a `<<<` in it opens nothing.
function skipPhpString(text, start, quote, state) {
  const end = skipString(text, start, quote);
  state.quote = end === -1 ? quote : null;
  return end === -1 ? text.length : end;
}

// Only the code between `<?php` and `?>` is read. The page around it is left alone.
function readPhp(text, i, state, ranges, extension) {
  if (!state.inPhp) {
    const tag = matchAt(PHP_TAG, text, i);
    if (!tag) {
      return text.length;
    }
    state.inPhp = true;
    return tag.index + tag[0].length;
  }
  const char = text[i];
  if (text.startsWith('?>', i)) {
    state.inPhp = false;
    return i + 2;
  }
  if (text.startsWith('//', i) || (char === '#' && text[i + 1] !== '[')) {
    const close = text.indexOf('?>', i);
    return close === -1 ? text.length : close;
  }
  if (text.startsWith('/*', i)) {
    return skipBlockComment(text, i + 2, extension, state);
  }
  // `<<<<<<<` is a merge conflict marker.
  const heredoc = char === '<' && text[i - 1] !== '<' ? matchAt(PHP_HEREDOC, text, i) : null;
  if (heredoc) {
    const word = heredoc[1] || heredoc[2] || heredoc[3];
    // The closing word can be indented, and code can follow it.
    const closing = new RegExp(`^[ \\t]*${word}(?![\\p{L}\\p{N}_])`, 'u');
    state.findEnd = (line) => closing.exec(line)?.[0].length ?? -1;
    ranges.push([i, text.length]);
    return text.length;
  }
  if (char === '"' || char === "'" || char === '`') {
    return skipPhpString(text, i + 1, char, state);
  }
  return i + 1;
}

function readElixir(text, i, state, ranges) {
  const char = text[i];
  if (char === '#') {
    return text.length;
  }
  // `?"` is the code of a character, while the `?` of `valid?` is part of a name.
  if (char === '?' && !/\w/.test(text[i - 1] || '')) {
    return i + (text[i + 1] === '\\' ? 3 : 2);
  }
  const sigil = char === '~' ? matchAt(ELIXIR_SIGIL, text, i) : null;
  if (sigil && !text.startsWith(sigil[1].repeat(3), i + sigil[0].length - 1)) {
    const closer = SIGIL_CLOSERS[sigil[1]] || sigil[1];
    const end = skipString(text, i + sigil[0].length, closer);
    return end === -1 ? text.length : end;
  }
  if (char !== '"' && char !== "'") {
    return i + 1;
  }
  const triple = char.repeat(3);
  // A heredoc starts at the end of a line and ends at the start of one.
  if (text.startsWith(triple, i) && text.slice(i + 3).trim() === '') {
    state.findEnd = (line) => (line.trimStart().startsWith(triple) ? line.indexOf(triple) + 3 : -1);
    ranges.push([i, text.length]);
    return text.length;
  }
  // A plain string is not carried to the next line. Sigils that run over lines are not followed, so
  // a `'` in one would be carried, and a closing `"""` would then read as an opening one.
  const end = skipString(text, i + 1, char, { hole: '#{' });
  return end === -1 ? text.length : end;
}

function getReader(extension) {
  if (extension === 'dart') {
    return readDart;
  }
  if (extension === 'zig') {
    return readZig;
  }
  if (PHP_EXTENSIONS.has(extension)) {
    return readPhp;
  }
  if (ELIXIR_EXTENSIONS.includes(extension)) {
    return readElixir;
  }
  return CPP_EXTENSIONS.includes(extension) ? readCpp : null;
}

export function hasStringBlocks(extension) {
  return getReader(extension) !== null;
}

// The parts of one line that belong to a multi-line string, as [start, end] pairs.
function findRanges(text, read, extension, state) {
  const ranges = [];
  let i = 0;
  if (state.findEnd) {
    const end = state.findEnd(text);
    ranges.push([0, end === -1 ? text.length : end]);
    if (end === -1) {
      return ranges;
    }
    state.findEnd = null;
    i = end;
  } else if (state.depth) {
    i = skipBlockComment(text, 0, extension, state, state.depth);
  } else if (state.quote) {
    i = skipPhpString(text, 0, state.quote, state);
  }
  while (i < text.length) {
    i = read(text, i, state, ranges, extension);
  }
  return ranges;
}

// Keeps every column in place. A string that opens here leaves `""` behind, and the rest of one
// from above leaves only spaces.
function blank(text, ranges, startsInString) {
  let result = '';
  let done = 0;
  ranges.forEach(([start, end], index) => {
    const stub = startsInString && index === 0 ? '' : '""';
    result += text.slice(done, start) + stub.padEnd(end - start);
    done = end;
  });
  return result + text.slice(done);
}

// The lines with their multi-line strings blanked, which of them start inside one, and which are
// string text from end to end.
export function readStringBlocks(lines, extension) {
  const read = getReader(extension);
  if (!read) {
    return { lines, startsInString: [], stringLines: [] };
  }
  const startsInString = [];
  const stringLines = [];
  let state;
  const blanked = lines.map((line, index) => {
    if (line.number !== lines[index - 1]?.number + 1) {
      // A hunk that starts below the first line of a PHP file is most likely PHP code.
      state = { findEnd: null, depth: 0, quote: null, inPhp: line.number > 1 && extension !== 'blade.php' };
    }
    // A Zig string line holds its own opener, and the line is string text from its start.
    const inString = Boolean(state.findEnd) || (extension === 'zig' && line.text.trimStart().startsWith('\\\\'));
    startsInString.push(inString);
    const ranges = findRanges(line.text, read, extension, state);
    const text = ranges.length ? blank(line.text, ranges, inString) : line.text;
    // A Zig string line may be indented, and only the indent is left of it.
    stringLines.push(inString && /^\s*(?:"")?\s*$/.test(text));
    return ranges.length ? { ...line, text } : line;
  });
  return { lines: blanked, startsInString, stringLines };
}
