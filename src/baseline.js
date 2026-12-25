import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SlopCheckError } from './git.js';

function readBaseline(path, updating) {
  let data;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (updating && error.code === 'ENOENT') return [];
    if (error instanceof SyntaxError) {
      throw new SlopCheckError(`Invalid JSON in baseline ${path}. Choose a file made with --update-baseline.`);
    }
    throw new SlopCheckError(`Cannot read baseline ${path}: ${error.message}`);
  }
  if (data?.version !== 1 || Object.keys(data).length !== 2 || !Array.isArray(data.findings)
      || !data.findings.every((id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id))) {
    throw new SlopCheckError(`Invalid baseline ${path}. Choose a file made with --update-baseline.`);
  }
  return data.findings;
}

export function openBaseline({ cwd, mode, baseline, updateBaseline }) {
  if (baseline === undefined && updateBaseline === undefined) return null;
  if (baseline !== undefined && updateBaseline !== undefined) {
    throw new SlopCheckError('use --baseline or --update-baseline, not both');
  }
  // A diff shows added lines only, so an old copy of a line cannot be told from a new one.
  if (mode !== 'all') {
    throw new SlopCheckError('--baseline and --update-baseline only work with --all');
  }
  const path = resolve(cwd, baseline ?? updateBaseline);
  const updating = updateBaseline !== undefined;
  const remaining = new Map();
  // Validate an existing destination before replacing it, even on an update.
  const previous = readBaseline(path, updating);
  if (!updating) {
    for (const id of previous) remaining.set(id, (remaining.get(id) || 0) + 1);
  }
  const findings = [];
  return {
    hidden: 0,
    hides(rule, file, text) {
      // Keep source text out of the file and leave line numbers free to change.
      const id = createHash('sha256').update(JSON.stringify([rule, file, text.trim()])).digest('hex');
      if (updating) {
        findings.push(id);
        return false;
      }
      const count = remaining.get(id);
      if (!count) return false;
      remaining.set(id, count - 1);
      this.hidden += 1;
      return true;
    },
    save(fileCount) {
      if (!updating) return;
      // A typo in `--path` would otherwise empty a good baseline.
      if (fileCount === 0) {
        throw new SlopCheckError(`no files were checked, so baseline ${path} was not saved`);
      }
      try {
        writeFileSync(path, JSON.stringify({ version: 1, findings: findings.sort() }, null, 2) + '\n');
      } catch (error) {
        throw new SlopCheckError(`Cannot write baseline ${path}: ${error.message}`);
      }
    },
  };
}
