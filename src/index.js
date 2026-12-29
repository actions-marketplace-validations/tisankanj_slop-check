// The Node API. Everything else in `src/` is internal and can change in any version.

import { resolve } from 'node:path';
import { loadConfig, loadConfigIfInRepo } from './config.js';
import { findRepoRoot, SlopCheckError } from './git.js';
import { checkLimits } from './limits.js';
import { jsonFields } from './report.js';
import { runCheck } from './run.js';

const MODES = ['branch', 'staged', 'all', 'stdin'];
const OPTIONS = ['cwd', 'mode', 'base', 'paths', 'diffText'];

function validate(options) {
  if (options === null || typeof options !== 'object') {
    throw new SlopCheckError('options must be an object');
  }
  const unknown = Object.keys(options).find((name) => !OPTIONS.includes(name));
  if (unknown !== undefined) {
    throw new SlopCheckError(`unknown option "${unknown}". Use ${OPTIONS.join(', ')}.`);
  }
  const { cwd, mode = 'branch', base, paths, diffText } = options;
  if (cwd !== undefined && typeof cwd !== 'string') {
    throw new SlopCheckError('cwd must be a string');
  }
  if (!MODES.includes(mode)) {
    throw new SlopCheckError(`unknown mode "${mode}". Use ${MODES.join(', ')}.`);
  }
  if (base !== undefined && mode !== 'branch') {
    throw new SlopCheckError('base only works with mode "branch"');
  }
  if (base !== undefined && typeof base !== 'string') {
    throw new SlopCheckError('base must be a string');
  }
  if (paths !== undefined && !(Array.isArray(paths) && paths.every((path) => typeof path === 'string'))) {
    throw new SlopCheckError('paths must be a list of strings');
  }
  if (mode === 'stdin' ? typeof diffText !== 'string' : diffText !== undefined) {
    throw new SlopCheckError('mode "stdin" needs diffText, and no other mode takes it');
  }
}

function runWith(options) {
  const { mode = 'branch', base, paths, diffText } = options;
  const cwd = resolve(options.cwd ?? '.');
  const config = mode === 'stdin' ? loadConfigIfInRepo(cwd) : loadConfig(findRepoRoot(cwd));
  if (config.errors.length > 0) {
    throw new SlopCheckError(config.errors.join('. '));
  }
  const result = runCheck({ cwd, mode, ref: base, config, diffText, paths, untracked: true, notebooks: true });
  const warnings = [...config.warnings, ...(result.notebookWarnings || [])];
  if (result.baseMissing) {
    warnings.push('no base branch found, so only uncommitted changes were checked');
  }
  if (paths?.length > 0 && result.files === 0) {
    warnings.push('paths selected no files to check');
  }
  const { maxScore, failOn } = config;
  const { passed } = checkLimits(result, { maxScore, failOn });
  return { ...jsonFields(result, { maxScore, failOn, passed }), warnings };
}

// Runs a check and returns the fields of `--json`, plus `warnings` with what the command line prints
// on stderr. It prints nothing and sets no exit code.
export function check(options = {}) {
  validate(options);
  try {
    return runWith(options);
  } catch (error) {
    // A file or folder that cannot be read. Anything else is a bug and keeps its own error.
    if (error.syscall) {
      throw new SlopCheckError(error.message, { cause: error });
    }
    throw error;
  }
}

export { SlopCheckError };
