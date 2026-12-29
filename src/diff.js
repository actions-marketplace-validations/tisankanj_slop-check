// Turns `git diff` output into the lines each file added, with their new line numbers.

const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

const GIT_ESCAPES = {
  a: 0x07,
  b: 0x08,
  f: 0x0c,
  n: 0x0a,
  r: 0x0d,
  t: 0x09,
  v: 0x0b,
  '\\': 0x5c,
  '"': 0x22,
};

function unquoteGitPath(quoted) {
  const bytes = [];
  for (let i = 0; i < quoted.length; i += 1) {
    if (quoted[i] !== '\\' || i + 1 >= quoted.length) {
      // An emoji is two units in a string, and one half alone has no UTF-8 form.
      const char = String.fromCodePoint(quoted.codePointAt(i));
      bytes.push(...Buffer.from(char, 'utf8'));
      i += char.length - 1;
      continue;
    }
    const octal = /^[0-7]{3}/.exec(quoted.slice(i + 1));
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8));
      i += 3;
      continue;
    }
    i += 1;
    const code = GIT_ESCAPES[quoted[i]];
    if (code !== undefined) {
      bytes.push(code);
    } else {
      bytes.push(...Buffer.from(quoted[i], 'utf8'));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

// A path as the diff writes it, still in quotes when git quoted it. A tab ends the name, because
// git quotes a name that has one. `diff -u` writes a date after it.
function readToken(headerLine) {
  const tab = headerLine.indexOf('\t');
  return headerLine.slice(4, tab === -1 ? undefined : tab);
}

function unquote(token) {
  if (token.startsWith('"') && token.endsWith('"')) {
    return unquoteGitPath(token.slice(1, -1));
  }
  return token;
}

function withoutFirstFolder(path) {
  return path.slice(path.indexOf('/') + 1);
}

// Both sides of an edit name the same file. Equal sides have no prefix, and sides that differ
// only in their first folder have one: a/ and b/, or i/ and w/ with diff.mnemonicPrefix.
function repoPath(newToken, oldToken, header) {
  const newPath = unquote(newToken);
  let oldSide = oldToken;
  if (oldSide === '/dev/null') {
    // An added file has no old side, but the `diff --git` line still names it twice.
    oldSide = header.endsWith(` ${newToken}`) ? header.slice('diff --git '.length, -newToken.length - 1) : null;
  }
  if (header && oldSide) {
    const oldPath = unquote(oldSide);
    if (oldPath === newPath) {
      return newPath;
    }
    if (withoutFirstFolder(oldPath) === withoutFirstFolder(newPath)) {
      return withoutFirstFolder(newPath);
    }
  }
  return newPath.startsWith('b/') ? newPath.slice(2) : newPath;
}

export function parseDiff(text) {
  const files = [];
  let current = null;
  let skipFile = false;
  let header = '';
  let oldToken = null;
  let renamedTo = null;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;

  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '');

    // Inside a hunk the header counts tell us how many lines belong to it,
    // so a content line such as "+++x" is never mistaken for a file header.
    if (oldLeft > 0 || newLeft > 0) {
      const marker = line[0];
      if (marker === '+') {
        if (current) {
          current.lines.push({ number: newLine, text: line.slice(1) });
        }
        newLine += 1;
        newLeft -= 1;
      } else if (marker === '-') {
        oldLeft -= 1;
      } else if (marker === ' ' || line === '') {
        newLine += 1;
        newLeft -= 1;
        oldLeft -= 1;
      }
      continue;
    }

    if (line.startsWith('diff --git ')) {
      current = null;
      skipFile = false;
      header = line;
      oldToken = null;
      renamedTo = null;
    } else if (/^(?:new file mode|new mode) (?:120000|160000)$/.test(line) || /^index \S+ (?:120000|160000)$/.test(line)) {
      // A symlink target and a submodule pointer are not source lines, even when the path ends in .js.
      skipFile = true;
    } else if (line.startsWith('--- ')) {
      oldToken = readToken(line);
    } else if (/^(?:rename|copy) to /.test(line)) {
      // Git never puts a prefix on this line.
      renamedTo = unquote(line.replace(/^\w+ to /, ''));
    } else if (line.startsWith('+++ ')) {
      const newToken = readToken(line);
      const path = skipFile || newToken === '/dev/null' ? null : renamedTo ?? repoPath(newToken, oldToken, header);
      current = path ? { path, lines: [] } : null;
      if (current) {
        files.push(current);
      }
    } else {
      const hunk = HUNK_HEADER.exec(line);
      if (hunk) {
        oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
        newLine = Number(hunk[2]);
        newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
      }
    }
  }

  return files.filter((file) => file.lines.length > 0);
}
