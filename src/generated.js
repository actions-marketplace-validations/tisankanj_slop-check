// Files a toolchain wrote, which no rule should read (#40, #152).

// Go marks a generated file with a comment line rather than a name, so stringer, mockgen,
// sqlc and protoc-gen-go are all covered by one check (go.dev/s/generatedcode).
const GO_MARKER = /^\/\/ Code generated .* DO NOT EDIT\.$/;

// True when the Go generated-code marker comes before the first line that is not a comment
// or blank. A licence block or a `//go:build` line may come first, and the line only counts
// there: the same text inside code, or below the package line, is not a marker.
// Matches a generated-code marker inside a leading `//`, `/* */`, or `#` comment.
// Kept strict so ordinary comments like "Do not edit without benchmarking" stay checked.
const GENERATED_MARKER = /^(?:Code generated .* DO NOT EDIT\.?|@generated\b.*)$/;

function stripCommentWrapper(trimmed) {
  if (trimmed.startsWith('//')) {
    return trimmed.slice(2).trim();
  }
  if (trimmed.startsWith('#')) {
    return trimmed.slice(1).trim();
  }
  if (trimmed.startsWith('/*')) {
    return trimmed.slice(2).replace(/\*\/$/, '').trim();
  }
  if (trimmed.startsWith('*')) {
    return trimmed.slice(1).replace(/\*\/$/, '').trim();
  }
  return trimmed;
}

export function hasGeneratedHeader(lines) {
  let inBlock = false;
  for (const line of lines) {
    const text = (typeof line === 'string' ? line : line.text).replace(/\r$/, '');
    const trimmed = text.trim();
    if (inBlock) {
      const inner = stripCommentWrapper(trimmed);
      if (GENERATED_MARKER.test(inner)) {
        return true;
      }
      inBlock = !trimmed.includes('*/');
      continue;
    }
    if (trimmed === '') {
      continue;
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
      if (GENERATED_MARKER.test(stripCommentWrapper(trimmed))) {
        return true;
      }
      continue;
    }
    if (trimmed.startsWith('/*')) {
      if (GENERATED_MARKER.test(stripCommentWrapper(trimmed))) {
        return true;
      }
      inBlock = !trimmed.includes('*/');
      continue;
    }
    return false;
  }
  return false;
}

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
