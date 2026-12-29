// Checks that each new entry in CHANGELOG.md links its pull request and names its author.

const LINKED = /^\(\[#(\d+)\]\(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\1\)(?:(?:,| and) \[[#@][^\]]+\]\([^)]+\))*(?:,| and) \[@([\w-]+)\]\(https:\/\/github\.com\/\2\)\)\.$/;
const ONLY_LINKS = /^\(\[[#@][^\]]+\]\([^)]+\)(?:(?:,| and) \[[#@][^\]]+\]\([^)]+\))*\)\.?$/;

// The entries under Unreleased. An entry runs on until the next bullet or heading, or until text
// at the margin that follows an empty line.
export function readEntries(changelog) {
  const entries = [];
  let current = null;
  let inUnreleased = false;
  let afterEmpty = false;
  for (const [index, line] of changelog.split(/\r?\n/).entries()) {
    if (line.startsWith('#')) {
      if (line.startsWith('## ')) inUnreleased = /^## \[?Unreleased\b/i.test(line);
      current = null;
    } else if (inUnreleased && /^ ?[-*+]\s/.test(line)) {
      current = { line: index + 1, text: line };
      entries.push(current);
    } else if (current && line.trim() !== '') {
      if (afterEmpty && !/^\s/.test(line)) {
        current = null;
      } else {
        current.text += `${afterEmpty ? '\n' : ''}\n${line}`;
      }
    }
    afterEmpty = line.trim() === '';
  }
  return entries.map(({ line, text }) => ({ line, text: text.trimEnd() }));
}

// Takes an entry apart: its words, the links in brackets at its end, and any comment after them.
function splitEntry(entry) {
  let end = entry;
  while (end.endsWith('-->') && end.includes('<!--')) {
    end = end.slice(0, end.lastIndexOf('<!--')).trimEnd();
  }
  const comment = entry.slice(end.length);
  const start = end.lastIndexOf('([');
  const links = start === -1 ? '' : end.slice(start).replace(/\s+/g, ' ');
  return ONLY_LINKS.test(links)
    ? { words: end.slice(0, start).trimEnd(), links, comment }
    : { words: end, links: '', comment };
}

// Returns the new entries without a link, each with the text it should have.
export function findUnlinked(before, after, { repo, number, login }) {
  const known = new Set(readEntries(before).map((entry) => entry.text));
  const link = `([#${number}](https://github.com/${repo}/pull/${number}), [@${login}](https://github.com/${login})).`;
  const unlinked = [];
  for (const { line, text } of readEntries(after)) {
    const { words, links, comment } = splitEntry(text);
    if (!known.has(text) && !LINKED.test(links)) {
      unlinked.push({ line, expected: `${words.replace(/\.$/, '')}\n  ${link}${comment}` });
    }
  }
  return unlinked;
}

// The entry comes from the pull request, so it must not start a workflow command of its own.
export function formatError({ line, expected }) {
  const message = `Link the pull request and name its author in this entry:\n\n${expected}`;
  const escaped = message.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  return `::error file=CHANGELOG.md,line=${line},title=Changelog entry without a link::${escaped}`;
}
