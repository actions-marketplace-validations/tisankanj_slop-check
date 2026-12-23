// Files a toolchain wrote, which no rule should read (#40, #152).

// Go marks a generated file with a comment line rather than a name, so stringer, mockgen,
// sqlc and protoc-gen-go are all covered by one check (go.dev/s/generatedcode).
const GO_MARKER = /^\/\/ Code generated .* DO NOT EDIT\.$/;

// Other languages carry the same line, or the `@generated` tag, in a `//`, `/* */` or `#` comment.
// Strict, so that "Do not edit without benchmarking" and a sentence about @generated files do
// not take a file out of the check.
const GENERATED_MARKER = /^(?:Code generated .* DO NOT EDIT\.?|@generated(?:\.|:.*|\s+(?:by|from|with|using)\b.*|\s+\S*<<.*)?)$/;

function commentText(trimmed) {
  return trimmed.replace(/^(?:\/\/[/!]?|\/\*+|\*|#)/, '').replace(/\*\/$/, '').trim();
}

// The same check for every other language. A `#` line opens a comment only in the languages that
// use it, so `#include` ends the header. `<?php` and a `#!` line may come before the comment.
export function hasGeneratedHeader(lines, style = 'hash') {
  const opener = style === 'hash' ? /^(?:\/\/|\/\*|#)/ : /^(?:\/\/|\/\*)/;
  let inBlock = false;
  for (const line of lines) {
    const trimmed = (typeof line === 'string' ? line : line.text).trim();
    if (!inBlock && (trimmed === '' || trimmed === '<?php' || trimmed.startsWith('#!'))) {
      continue;
    }
    if (!inBlock && !opener.test(trimmed)) {
      return false;
    }
    if (GENERATED_MARKER.test(commentText(trimmed))) {
      return true;
    }
    if (inBlock || trimmed.startsWith('/*')) {
      const end = trimmed.indexOf('*/');
      if (end !== -1 && trimmed.slice(end + 2).trim() !== '') {
        return false;
      }
      inBlock = end === -1;
    }
  }
  return false;
}

// True when the Go generated-code marker comes before the first line that is not a comment
// or blank. A licence block or a `//go:build` line may come first, and the line only counts
// there: the same text inside code, or below the package line, is not a marker.
export function hasGoGeneratedHeader(lines) {
  let inBlock = false;
  for (const line of lines) {
    const text = (typeof line === 'string' ? line : line.text).replace(/\r$/, '');
    if (GO_MARKER.test(text)) {
      return true;
    }
    const trimmed = text.trim();
    if (inBlock) {
      inBlock = !trimmed.includes('*/');
      continue;
    }
    if (trimmed === '' || trimmed.startsWith('//')) {
      continue;
    }
    if (trimmed.startsWith('/*')) {
      inBlock = !trimmed.includes('*/');
      continue;
    }
    return false;
  }
  return false;
}
