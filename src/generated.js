// Files a toolchain wrote, which no rule should read (#40, #152).

// Go marks a generated file with a comment line rather than a name, so stringer, mockgen,
// sqlc and protoc-gen-go are all covered by one check (go.dev/s/generatedcode).
const GO_MARKER = /^\/\/ Code generated .* DO NOT EDIT\.$/;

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
