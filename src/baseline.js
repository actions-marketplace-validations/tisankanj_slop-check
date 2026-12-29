import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, normalize, relative, resolve, sep } from 'node:path';
import { SlopCheckError } from './git.js';

export function isBaselinePath(file) {
  if (typeof file !== 'string' || !file.trim() || isAbsolute(file)) return false;
  const path = normalize(file);
  return path !== '..' && !path.startsWith(`..${sep}`);
}

// A checked-in config can name a symlink. Keep repository settings inside the
// checkout without changing where an explicit CLI flag can point.
export function openRepoBaseline(root, file) {
  if (!isBaselinePath(file)) {
    throw new SlopCheckError('baseline must be a relative path inside the repository');
  }
  let path;
  try {
    path = realpathSync(resolve(root, file));
    if (!isBaselinePath(relative(realpathSync(root), path)) || !statSync(path).isFile()) {
      throw new SlopCheckError('baseline must be a file inside the repository');
    }
  } catch (error) {
    throw new SlopCheckError(`Cannot read baseline ${file}: ${error.message}`);
  }
  return openBaseline({ cwd: root, mode: 'all', baseline: path });
}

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
    // Recorded findings that this run did not see. A line that comes back would be hidden again.
    countStale() {
      let count = 0;
      for (const left of remaining.values()) count += left;
      return count;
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
