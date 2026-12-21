// Turns `git diff` output into the lines each file added, with their new line numbers.

const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

function readPath(headerLine) {
  let path = headerLine.slice(4).replace(/\t$/, '');
  if (path === '/dev/null') {
    return null;
  }
  if (path.startsWith('"') && path.endsWith('"')) {
    path = path.slice(1, -1).replace(/\\(.)/g, (match, char) => (char === 't' ? '\t' : char));
  }
  return path;
}

function withoutFirstSegment(path) {
  const slash = path.indexOf('/');
  return slash === -1 ? path : path.slice(slash + 1);
}

// The --- and +++ sides may use a/, b/, i/, w/ or no prefix at all.
function repoPath(rawNew, rawOld, header) {
  if (!rawOld || rawOld === '/dev/null') {
    const rest = header ? header.slice('diff --git '.length) : '';
    if (rest.endsWith(` ${rawNew}`)) {
      const oldSide = rest.slice(0, rest.length - rawNew.length).trim();
      return oldSide && oldSide !== rawNew ? withoutFirstSegment(rawNew) : rawNew;
    }
    return rawNew;
  }
  if (rawOld === rawNew) {
    return rawNew;
  }
  if (rawOld.includes('/') && rawNew.includes('/')) {
    const oldPrefix = rawOld.slice(0, rawOld.indexOf('/'));
    const newPrefix = rawNew.slice(0, rawNew.indexOf('/'));
    if (oldPrefix !== newPrefix && (oldPrefix.length === 1 || newPrefix.length === 1)) {
      return withoutFirstSegment(rawNew);
    }
  }
  return rawNew;
}

export function parseDiff(text) {
  const files = [];
  let current = null;
  let skipFile = false;
  let header = '';
  let oldPath = null;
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
      oldPath = null;
    } else if (line === 'new file mode 120000' || line === 'new mode 120000' || /^index \S+ 120000$/.test(line)) {
      skipFile = true;
    } else if (line.startsWith('--- ')) {
      oldPath = readPath(line);
    } else if (line.startsWith('+++ ')) {
      const rawNew = readPath(line);
      const path = skipFile || rawNew === null ? null : repoPath(rawNew, oldPath, header);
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
