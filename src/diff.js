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
      bytes.push(...Buffer.from(quoted[i], 'utf8'));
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

function readPath(headerLine) {
  let path = headerLine.slice(4).replace(/\t$/, '');
  if (path === '/dev/null') {
    return null;
  }
  if (path.startsWith('"') && path.endsWith('"')) {
    path = unquoteGitPath(path.slice(1, -1));
  }
  return path.startsWith('b/') ? path.slice(2) : path;
}

export function parseDiff(text) {
  const files = [];
  let current = null;
  let skipFile = false;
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
    } else if (line === 'new file mode 120000' || line === 'new mode 120000' || /^index \S+ 120000$/.test(line)) {
      skipFile = true;
    } else if (line.startsWith('+++ ')) {
      const path = skipFile ? null : readPath(line);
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
