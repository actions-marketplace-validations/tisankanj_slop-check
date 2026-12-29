// Reads the optional .slopcheckrc.json and decides which files and rules are used.

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createContext, Script } from 'node:vm';
import { isBaselinePath } from './baseline.js';
import { findRepoRoot, SlopCheckError } from './git.js';
import { codeWithoutComments, RULES } from './rules.js';

export const CONFIG_FILE = '.slopcheckrc.json';

export const KNOWN_KEYS = ['extends', 'rules', 'customRules', 'ignore', 'overrides', 'maxScore', 'failOn', 'baseline', 'base'];
// Allowed so a config can point at schema/slopcheckrc.schema.json for editor completion.
export const ALLOWED_KEYS = ['$schema'];
const OVERRIDE_KEYS = ['files', 'rules'];
const CUSTOM_RULE_KEYS = ['id', 'pattern', 'message', 'weight', 'files', 'in'];
const WEIGHT_VALUES = { high: 5, medium: 3, low: 1 };
const CUSTOM_RULE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CUSTOM_RULE_IN = new Set(['code', 'comment', 'commit']);
const MAX_BASE_FILES = 100;
// The native version gives the name on disk, so `A.json` and `a.json` are one file on a disk
// that ignores letter case.
const realPathOf = realpathSync.native;

export const DEFAULT_IGNORE = [
  '**/node_modules/**',
  '**/vendor/**',
  '**/dist/**',
  '**/build/**',
  '**/out/**',
  '**/coverage/**',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  '*.lock',
  '*.min.js',
  '*.map',
  '*.snap',
  '*.gen.*',
  '*.generated.*',
  // Generated and committed by the toolchain, so their lines are not a change anyone wrote (#40).
  '*.pb.go',
  '*_pb2.py',
  '*_pb2.pyi',
  '*_pb2_grpc.py',
  '*_pb2_grpc.pyi',
  '*.g.dart',
  '*.freezed.dart',
  '*.pb.dart',
  '*.pbenum.dart',
  '*.pbgrpc.dart',
  '*.pbjson.dart',
];

// Globs already split into parts. A pattern is checked against every file, so it is
// split once.
const parsedGlobs = new Map();

// Splits a glob into parts: `**/` (any folders, or none), `**` (anything), `*` (anything
// inside one folder name), `?` (one character that is not `/`) and plain characters.
// The plain text at the end is kept apart as `ending`, because most paths can be
// ruled out by checking how they end.
function parseGlob(pattern) {
  const parts = [];
  let i = 0;
  while (i < pattern.length) {
    if (pattern.startsWith('**/', i)) {
      parts.push({ type: 'folders' });
      i += 3;
    } else if (pattern.startsWith('**', i)) {
      parts.push({ type: 'anything' });
      i += 2;
    } else if (pattern[i] === '*') {
      parts.push({ type: 'name' });
      i += 1;
    } else if (pattern[i] === '?') {
      parts.push({ type: 'one' });
      i += 1;
    } else {
      parts.push({ type: 'char', char: pattern[i] });
      i += 1;
    }
  }

  let ending = '';
  while (parts.length > 0 && parts[parts.length - 1].type === 'char') {
    ending = parts.pop().char + ending;
  }
  return { parts, ending };
}

// True when the whole path matches the glob. A regular expression here can take
// exponential time on a pattern such as `**/**/**/x`, and a pull request controls the
// patterns in `.slopcheckrc.json` (#169). So this works from the last part back to the
// first, and checks each part against each path position once.
export function globMatches(pattern, path) {
  let glob = parsedGlobs.get(pattern);
  if (!glob) {
    glob = parseGlob(pattern);
    parsedGlobs.set(pattern, glob);
  }
  if (!path.endsWith(glob.ending)) {
    return false;
  }

  const rest = path.slice(0, path.length - glob.ending.length);
  const size = rest.length;
  // after[j] is 1 when the parts after the current one match rest.slice(j).
  let after = new Uint8Array(size + 1);
  let here = new Uint8Array(size + 1);
  after[size] = 1;

  for (let i = glob.parts.length - 1; i >= 0; i -= 1) {
    const type = glob.parts[i].type;
    const char = glob.parts[i].char;
    // For `**/`: some `/` at or after j ends the folders and the rest matches after it.
    let folderEndAhead = false;

    for (let j = size; j >= 0; j -= 1) {
      const atEnd = j === size;
      if (type === 'char') {
        here[j] = !atEnd && rest[j] === char && after[j + 1] ? 1 : 0;
      } else if (type === 'one') {
        here[j] = !atEnd && rest[j] !== '/' && after[j + 1] ? 1 : 0;
      } else if (type === 'name') {
        here[j] = after[j] || (!atEnd && rest[j] !== '/' && here[j + 1]) ? 1 : 0;
      } else if (type === 'anything') {
        here[j] = after[j] || (!atEnd && here[j + 1]) ? 1 : 0;
      } else {
        if (!atEnd && rest[j] === '/' && after[j + 1]) {
          folderEndAhead = true;
        }
        here[j] = after[j] || folderEndAhead ? 1 : 0;
      }
    }

    const swap = after;
    after = here;
    here = swap;
  }
  return after[0] === 1;
}

export function matchGlob(pattern, path) {
  const normalizedPattern = pattern.replace(/^\.?\//, '');
  const anchored = normalizedPattern !== pattern;

  // A trailing slash names a folder: `tests/` at any depth, `/tests/` and `./tests/` only at the root.
  if (normalizedPattern.endsWith('/')) {
    const folder = normalizedPattern.slice(0, -1);
    const anyDepth = !folder.includes('/') && !anchored;
    return globMatches(anyDepth ? `**/${folder}/**` : `${folder}/**`, path);
  }

  // A plain name should match both files and folders at any depth, unless anchored with `/` or `./`.
  if (!normalizedPattern.includes('/') && !anchored) {
    const filePattern = `**/${normalizedPattern}`;
    const matchesFile = globMatches(filePattern, path);

    const isPlainName = !/[*?]/.test(normalizedPattern);
    const matchesFolder = isPlainName
      && globMatches(`${filePattern}/**`, path);

    return matchesFile || matchesFolder;
  }

  // A folder path such as `src/legacy` or `src/*`, or a root-anchored name, also matches every file under it.
  return globMatches(normalizedPattern, path) || globMatches(`${normalizedPattern}/**`, path);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Number of single-character edits between two short strings.
function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
}

// The known key a mistyped key most likely meant, or null if none is close.
function suggestKey(key, knownKeys = KNOWN_KEYS) {
  const lower = key.toLowerCase();
  let best = null;
  let bestDistance = 3;
  for (const known of knownKeys) {
    const distance = editDistance(lower, known.toLowerCase());
    if (distance < bestDistance) {
      best = known;
      bestDistance = distance;
    }
  }
  return best;
}

function readRules(rawRules, knownIds, warnings, location, deferUnknown = false) {
  const rules = {};
  for (const [id, value] of Object.entries(rawRules)) {
    const validValue = value === 'on' || value === 'off' || value === 'warn';
    if (!knownIds.includes(id)) {
      if (deferUnknown) {
        if (validValue) {
          rules[id] = value;
          warnings.push({ unknownRule: id, location, target: rules });
        } else {
          warnings.push({ unknownRule: id, location, badValue: value });
        }
      } else {
        warnings.push(`unknown rule "${id}" in ${location}`);
      }
    } else if (!validValue) {
      warnings.push(`rule "${id}" in ${location} must be "on", "off" or "warn"`);
    } else {
      rules[id] = value;
    }
  }
  return rules;
}

// `[` and `]` get no warning: they match themselves, so a route folder such as Next.js
// `app/[slug]/` can be listed as it is, and a warning there could not be acted on.
function warnUnsupportedGlobs(patterns, warnings, location, allowNegation = false) {
  for (const pattern of patterns) {
    const negated = allowNegation && pattern.startsWith('!') && pattern.length > 1 && !pattern.startsWith('!!');
    if ((pattern.startsWith('!') && !negated) || /[{}]/.test(pattern)) {
      warnings.push(`pattern "${pattern}" in ${location} uses unsupported glob syntax; use **, * or ?`);
    }
  }
}

function readQuantifier(pattern, index) {
  const ch = pattern[index];
  if (ch === '*' || ch === '+' || ch === '?') {
    const next = pattern[index + 1];
    const end = index + (next === '?' || next === '+' ? 2 : 1);
    return { repeats: ch !== '?', end };
  }
  if (ch === '{') {
    const match = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(index));
    if (!match) {
      return null;
    }
    const min = Number(match[1]);
    const max = match[2] === undefined ? min : (match[2] === '' ? Infinity : Number(match[2]));
    let end = index + match[0].length;
    if (pattern[end] === '?' || pattern[end] === '+') {
      end += 1;
    }
    return { repeats: max > 1, end };
  }
  return null;
}

// Rejects patterns with a repeating quantifier inside another repeating group (e.g. `(a+)+$`),
// since an untrusted pull-request config can otherwise stall a run on a long line.
export function hasNestedRepeat(pattern) {
  const groups = [];
  let inClass = false;
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    if (inClass) {
      if (ch === '\\' && i + 1 < pattern.length) {
        i += 2;
        continue;
      }
      if (ch === ']') {
        inClass = false;
        i += 1;
        const q = readQuantifier(pattern, i);
        if (q) {
          if (q.repeats && groups.length > 0) {
            groups[groups.length - 1].hasRepeat = true;
          }
          i = q.end;
        }
        continue;
      }
      i += 1;
      continue;
    }

    if (ch === '\\') {
      if (i + 1 >= pattern.length) {
        break;
      }
      const esc = pattern[i + 1];
      i += 2;
      if ((esc === 'u' || esc === 'p' || esc === 'P') && pattern[i] === '{') {
        const close = pattern.indexOf('}', i + 1);
        if (close !== -1) {
          i = close + 1;
        }
      }
      const q = readQuantifier(pattern, i);
      if (q) {
        if (q.repeats && groups.length > 0) {
          groups[groups.length - 1].hasRepeat = true;
        }
        i = q.end;
      }
      continue;
    }

    if (ch === '[') {
      inClass = true;
      i += 1;
      continue;
    }

    if (ch === '(') {
      groups.push({ hasRepeat: false });
      i += 1;
      if (pattern[i] === '?') {
        if (pattern[i + 1] === '<' && pattern[i + 2] !== '=' && pattern[i + 2] !== '!') {
          const close = pattern.indexOf('>', i + 2);
          i = close === -1 ? i + 2 : close + 1;
        } else if (pattern.startsWith('?<=', i) || pattern.startsWith('?<!', i)) {
          i += 3;
        } else if (pattern[i + 1] === ':' || pattern[i + 1] === '=' || pattern[i + 1] === '!') {
          i += 2;
        } else {
          i += 1;
        }
      }
      continue;
    }

    if (ch === ')') {
      const group = groups.pop();
      if (!group) {
        return false;
      }
      i += 1;
      const q = readQuantifier(pattern, i);
      if (q) {
        if (q.repeats && group.hasRepeat) {
          return true;
        }
        if (groups.length > 0 && (group.hasRepeat || q.repeats)) {
          groups[groups.length - 1].hasRepeat = true;
        }
        i = q.end;
      } else if (groups.length > 0 && group.hasRepeat) {
        groups[groups.length - 1].hasRepeat = true;
      }
      continue;
    }

    if (ch === '|' || ch === '^' || ch === '$') {
      i += 1;
      continue;
    }

    i += 1;
    const q = readQuantifier(pattern, i);
    if (q) {
      if (q.repeats && groups.length > 0) {
        groups[groups.length - 1].hasRepeat = true;
      }
      i = q.end;
    }
  }
  return false;
}

function readCustomRules(rawCustomRules, builtInIds, warnings, errors, name) {
  if (rawCustomRules === undefined) {
    return [];
  }
  if (!Array.isArray(rawCustomRules)) {
    errors.push(`"customRules" in ${name} must be a list of custom rule entries`);
    return [];
  }

  const customRules = [];
  const seenIds = new Set();
  for (let i = 0; i < rawCustomRules.length; i += 1) {
    const entry = rawCustomRules[i];
    const location = `customRules[${i}] of ${name}`;
    if (!isPlainObject(entry)) {
      errors.push(`${location} must be an object`);
      continue;
    }

    for (const key of Object.keys(entry)) {
      if (!CUSTOM_RULE_KEYS.includes(key)) {
        const suggestion = suggestKey(key, CUSTOM_RULE_KEYS);
        const hint = suggestion ? `. Did you mean "${suggestion}"?` : '';
        warnings.push(`unknown key "${key}" in ${location}${hint}`);
      }
    }

    let valid = true;
    if (typeof entry.id !== 'string' || entry.id === '') {
      errors.push(`"id" in ${location} must be a non-empty string`);
      valid = false;
    } else if (!CUSTOM_RULE_ID.test(entry.id) || entry.id === 'all') {
      errors.push(`"id" "${entry.id}" in ${location} must use lowercase letters, digits and hyphens`);
      valid = false;
    } else if (builtInIds.includes(entry.id)) {
      errors.push(`custom rule id "${entry.id}" in ${location} conflicts with a built-in rule`);
      valid = false;
    } else if (seenIds.has(entry.id)) {
      errors.push(`duplicate custom rule id "${entry.id}" in ${location}`);
      valid = false;
    } else {
      seenIds.add(entry.id);
    }

    if (typeof entry.pattern !== 'string' || entry.pattern === '') {
      errors.push(`"pattern" in ${location} must be a non-empty string`);
      valid = false;
    } else if (hasNestedRepeat(entry.pattern)) {
      errors.push(`"pattern" in ${location} has nested repeats, which can stall a run`);
      valid = false;
    } else {
      try {
        new RegExp(entry.pattern);
      } catch (error) {
        errors.push(`invalid "pattern" in ${location}: ${error.message}`);
        valid = false;
      }
    }

    // The message is printed in the log, where a line break could start a workflow command.
    if (typeof entry.message !== 'string' || entry.message.trim() === '' || /\p{Cc}/u.test(entry.message)) {
      errors.push(`"message" in ${location} must be a non-empty string on one line`);
      valid = false;
    }

    const weight = entry.weight ?? 'medium';
    if (entry.weight !== undefined && !Object.hasOwn(WEIGHT_VALUES, entry.weight)) {
      errors.push(`"weight" in ${location} must be "high", "medium" or "low"`);
      valid = false;
    }

    if (entry.files !== undefined) {
      const hasFiles = Array.isArray(entry.files)
        && entry.files.length > 0
        && entry.files.every((item) => typeof item === 'string' && item !== '');
      if (!hasFiles) {
        errors.push(`"files" in ${location} must be a non-empty list of patterns`);
        valid = false;
      } else {
        warnUnsupportedGlobs(entry.files, warnings, location);
      }
    }

    if (entry.in !== undefined && !CUSTOM_RULE_IN.has(entry.in)) {
      errors.push(`"in" in ${location} must be "code", "comment" or "commit"`);
      valid = false;
    } else if (entry.in === 'commit' && entry.files !== undefined) {
      warnings.push(`"files" in ${location} has no effect when "in" is "commit"`);
    }

    if (valid) {
      customRules.push({
        id: entry.id,
        pattern: entry.pattern,
        message: entry.message,
        weight,
        ...(entry.files !== undefined && { files: [...entry.files] }),
        ...(entry.in !== undefined && { in: entry.in }),
      });
    }
  }
  return customRules;
}

function readOverrides(rawOverrides, knownIds, warnings, name, deferUnknown = false) {
  if (rawOverrides === undefined) {
    return [];
  }
  if (!Array.isArray(rawOverrides)) {
    warnings.push(`"overrides" in ${name} must be a list of override entries`);
    return [];
  }

  const overrides = [];
  for (let i = 0; i < rawOverrides.length; i += 1) {
    const entry = rawOverrides[i];
    const location = `overrides[${i}] of ${name}`;
    if (!isPlainObject(entry)) {
      warnings.push(`overrides[${i}] in ${name} must be an object`);
      continue;
    }

    for (const key of Object.keys(entry)) {
      if (!OVERRIDE_KEYS.includes(key)) {
        const suggestion = suggestKey(key, OVERRIDE_KEYS);
        const hint = suggestion ? `. Did you mean "${suggestion}"?` : '';
        warnings.push(`unknown key "${key}" in ${location}${hint}`);
      }
    }

    const hasFiles = Array.isArray(entry.files)
      && entry.files.length > 0
      && entry.files.every((item) => typeof item === 'string' && item !== '');
    if (!hasFiles) {
      warnings.push(`"files" in ${location} must be a non-empty list of patterns`);
    }

    if (hasFiles) {
      warnUnsupportedGlobs(entry.files, warnings, location);
    }

    let rules = {};
    if (!isPlainObject(entry.rules)) {
      warnings.push(`"rules" in ${location} must be an object such as { "em-dash": "off" }`);
    } else {
      rules = readRules(entry.rules, knownIds, warnings, location, deferUnknown);
    }

    if (hasFiles && Object.keys(rules).length > 0) {
      overrides.push({ files: [...entry.files], rules });
    }
  }
  return overrides;
}

function defaultConfig() {
  return { rules: {}, ignore: [], overrides: [], maxScore: null, failOn: null, warnings: [], errors: [], files: [], parts: [] };
}

function isWithinRoot(rootPath, targetPath) {
  const rel = relative(rootPath, targetPath);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function readExtendsList(rawExtends, name, errors) {
  if (rawExtends === undefined) {
    return [];
  }
  if (typeof rawExtends === 'string') {
    if (rawExtends.trim() === '') {
      errors.push(`"extends" in ${name} must be a relative path or list of paths inside the repository`);
      return [];
    }
    return [rawExtends];
  }
  if (Array.isArray(rawExtends) && rawExtends.every((item) => typeof item === 'string' && item.trim() !== '')) {
    return rawExtends;
  }
  errors.push(`"extends" in ${name} must be a relative path or list of paths inside the repository`);
  return [];
}

function mergeConfigs(configs) {
  const merged = defaultConfig();
  const customById = new Map();
  for (const part of configs) {
    for (const rule of part.customRules || []) {
      customById.set(rule.id, rule);
    }
  }
  const knownIds = new Set([...RULES.map((rule) => rule.id), ...customById.keys()]);

  for (const part of configs) {
    for (const item of part.warnings) {
      if (typeof item === 'string') {
        merged.warnings.push(item);
      } else if (knownIds.has(item.unknownRule)) {
        if (item.badValue !== undefined) {
          merged.warnings.push(`rule "${item.unknownRule}" in ${item.location} must be "on", "off" or "warn"`);
        }
      } else {
        if (item.target) {
          delete item.target[item.unknownRule];
        }
        merged.warnings.push(`unknown rule "${item.unknownRule}" in ${item.location}`);
      }
    }
    const overrides = part.overrides.filter((override) => Object.keys(override.rules).length > 0);
    merged.rules = { ...merged.rules, ...part.rules };
    merged.ignore = merged.ignore.concat(part.ignore);
    merged.overrides = merged.overrides.concat(overrides);
    if (part.maxScore !== null) {
      merged.maxScore = part.maxScore;
    }
    if (part.failOn !== null) {
      merged.failOn = part.failOn;
    }
    if (part.base !== undefined) {
      merged.base = part.base;
    }
    if (part.baseline !== undefined) {
      merged.baseline = part.baseline;
    }
    merged.errors = merged.errors.concat(part.errors);
    merged.files = merged.files.concat(part.files);
    // Which file a setting came from, for `--print-config`.
    merged.parts.push({
      name: part.files[0],
      rules: part.rules,
      ignore: part.ignore,
      overrides,
      ...(part.customRules?.length && { customRules: part.customRules }),
    });
  }
  if (customById.size > 0) {
    merged.customRules = [...customById.values()];
  }
  return merged;
}

export function loadConfig(rootDir) {
  const path = join(rootDir, CONFIG_FILE);
  return existsSync(path) ? loadConfigFile(path, CONFIG_FILE, rootDir) : defaultConfig();
}

// Outside a repository there is no config file at a root, but a diff or `--list-rules` still works.
export function loadConfigIfInRepo(cwd) {
  try {
    return loadConfig(findRepoRoot(cwd));
  } catch {
    return loadConfig(cwd);
  }
}

// Reads one config file and the base files it extends. A missing file is an error here, since
// the caller asked for it by name. `name` is what errors and warnings call the file.
export function loadConfigFile(path, name, rootDir) {
  const parts = [];
  addConfigFile(resolve(path), name, { rootDir, open: new Map(), seen: new Set(), stopped: false, parts });
  return mergeConfigs(parts.reverse());
}

// Adds a config file to `parts`, then the files it extends, the last one first. In this order
// the first visit to a file is the one that wins, so a file that many others extend is read
// once. A pull request controls these files, and one read per path to a file can take
// exponential time. For the same reason loading stops at the first loop and at too many files.
function addConfigFile(path, name, state) {
  const { config, extendPaths } = readConfigFile(path, name);
  state.parts.push(config);
  if (extendPaths.length === 0) {
    return;
  }

  const folder = realPathOf(dirname(path));
  state.root ??= baseFileRoot(folder, state.rootDir);
  const realPath = realPathOf(path);
  state.open.set(realPath, name);
  for (const entry of [...extendPaths].reverse()) {
    if (state.stopped) {
      break;
    }
    const base = findBaseFile(entry, folder, name, state.root, config.errors);
    if (!base) {
      continue;
    }
    if (state.open.has(base.path)) {
      const files = [...state.open.keys()];
      const chain = [...state.open.values()].slice(files.indexOf(base.path));
      config.errors.push(`config extends loop: ${[...chain, base.name].join(' -> ')}`);
      state.stopped = true;
    } else if (state.seen.size === MAX_BASE_FILES && !state.seen.has(base.path)) {
      config.errors.push(`"extends" in ${name} brings in more than ${MAX_BASE_FILES} base files`);
      state.stopped = true;
    } else if (!state.seen.has(base.path)) {
      state.seen.add(base.path);
      addConfigFile(base.path, base.name, state);
    }
  }
  state.open.delete(realPath);
}

// Base files must stay inside the repository. A --config file kept outside it can only
// extend files in its own folder.
function baseFileRoot(folder, rootDir) {
  const root = rootDir ? realPathOf(rootDir) : folder;
  return isWithinRoot(root, folder) ? root : folder;
}

// The real path and the display name of one `extends` entry, or null after adding an error.
function findBaseFile(entry, folder, name, root, errors) {
  const outside = `"extends" path "${entry}" in ${name} must stay inside the repository`;
  const candidate = resolve(folder, entry);
  if (isAbsolute(entry) || /^[a-zA-Z]:/.test(entry) || !isWithinRoot(root, candidate)) {
    errors.push(outside);
    return null;
  }
  const baseName = relative(root, candidate).split(sep).join('/') || entry;
  let path;
  try {
    path = realPathOf(candidate);
  } catch (error) {
    errors.push(`could not read ${baseName}: ${error.message}`);
    return null;
  }
  if (!isWithinRoot(root, path)) {
    errors.push(outside);
    return null;
  }
  if (!statSync(path).isFile()) {
    errors.push(`could not read ${baseName}: not a file`);
    return null;
  }
  return { path, name: baseName };
}

// Reads and checks one file. The paths in its `extends` are returned, not followed.
function readConfigFile(path, name) {
  const config = defaultConfig();
  config.files = [name];
  let raw;
  try {
    const content = readFileSync(path, 'utf8');
    raw = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch (error) {
    config.errors.push(`could not read ${name}: ${error.message}`);
    return { config, extendPaths: [] };
  }

  if (!isPlainObject(raw)) {
    config.errors.push(`${name} must hold a JSON object`);
    return { config, extendPaths: [] };
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN_KEYS.includes(key) && !ALLOWED_KEYS.includes(key)) {
      const suggestion = suggestKey(key);
      const hint = suggestion ? `. Did you mean "${suggestion}"?` : '';
      config.warnings.push(`unknown key "${key}" in ${name}${hint}`);
    }
  }

  const builtInIds = RULES.map((rule) => rule.id);
  const customRules = readCustomRules(raw.customRules, builtInIds, config.warnings, config.errors, name);
  if (customRules.length > 0) {
    config.customRules = customRules;
  }
  const knownIds = [...builtInIds, ...customRules.map((rule) => rule.id)];
  const deferUnknown = raw.extends !== undefined;
  if (raw.rules !== undefined) {
    if (!isPlainObject(raw.rules)) {
      config.warnings.push(`"rules" in ${name} must be an object such as { "em-dash": "on" }`);
    } else {
      config.rules = readRules(raw.rules, knownIds, config.warnings, name, deferUnknown);
    }
  }

  if (raw.ignore !== undefined) {
    const isList = Array.isArray(raw.ignore) && raw.ignore.every((item) => typeof item === 'string');
    if (isList) {
      config.ignore = raw.ignore;
      warnUnsupportedGlobs(raw.ignore, config.warnings, name, true);
    } else {
      config.warnings.push(`"ignore" in ${name} must be a list of patterns`);
    }
  }

  config.overrides = readOverrides(raw.overrides, knownIds, config.warnings, name, deferUnknown);

  if (raw.failOn !== undefined) {
    if (typeof raw.failOn === 'string' && ['high', 'medium', 'low'].includes(raw.failOn)) {
      config.failOn = raw.failOn;
    } else {
      config.errors.push(`"failOn" in ${name} must be "high", "medium" or "low"`);
    }
  }

  if (raw.baseline !== undefined) {
    if (isBaselinePath(raw.baseline)) {
      config.baseline = raw.baseline;
    } else {
      config.errors.push(`"baseline" in ${name} must be a relative path inside the repository`);
    }
  }

  if (raw.base !== undefined) {
    if (typeof raw.base === 'string' && raw.base.trim() !== '' && !raw.base.trim().startsWith('-')) {
      config.base = raw.base.trim();
    } else {
      config.errors.push(`"base" in ${name} must be a non-empty git ref name`);
    }
  }

  if (raw.maxScore !== undefined) {
    if (Number.isInteger(raw.maxScore) && raw.maxScore >= 0 && raw.maxScore <= 100) {
      config.maxScore = raw.maxScore;
    } else {
      config.errors.push(`"maxScore" in ${name} must be a whole number from 0 to 100`);
    }
  }

  return { config, extendPaths: readExtendsList(raw.extends, name, config.errors) };
}

const compiledCustomRules = new WeakMap();
// A line this long is almost always generated. `checkFile()` skips it in files too.
const MAX_CUSTOM_RULE_TEXT = 1000;
const CUSTOM_RULE_TIMEOUT_MS = 1000;
const RUN_PATTERN = new Script('regex.test(text)');
let patternContext = null;

// Without `|` and with at most one repeat, a pattern cannot take long on a line of this length.
function isFastPattern(pattern) {
  const withoutLiterals = pattern.replace(/\\.|\[(?:\\.|[^\]\\])*\]/g, '');
  return !withoutLiterals.includes('|') && (withoutLiterals.match(/[*+?{]/g) || []).length <= 1;
}

// Patterns such as `(a|a)+$` or `a*a*a*a*$` have no nested repeat and can still run for hours. Only
// a script with a timeout can stop a regular expression that has started.
function testWithTimeLimit(regex, text, ruleId, place) {
  patternContext ??= createContext({});
  Object.assign(patternContext, { regex, text });
  try {
    return RUN_PATTERN.runInContext(patternContext, { timeout: CUSTOM_RULE_TIMEOUT_MS });
  } catch (error) {
    if (error.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      throw error;
    }
    throw new SlopCheckError(`custom rule "${ruleId}" is too slow on a line of ${place}. Use a simpler "pattern".`);
  }
}

function compileCustomRule(entry) {
  let compiled = compiledCustomRules.get(entry);
  if (compiled) {
    return compiled;
  }
  const regex = new RegExp(entry.pattern);
  const isFast = isFastPattern(entry.pattern);
  const matches = (text, file) => text.length <= MAX_CUSTOM_RULE_TEXT
    && (isFast ? regex.test(text) : testWithTimeLimit(regex, text, entry.id, file.path || 'a commit message or pull request text'));
  const scope = entry.in === 'commit' ? 'commit' : 'line';
  compiled = {
    id: entry.id,
    weight: WEIGHT_VALUES[entry.weight],
    defaultOn: true,
    custom: true,
    scope,
    message: entry.message,
    appliesTo(file) {
      if (scope === 'commit') return false;
      if (file.path === '') return false;
      if (entry.in === 'code' && file.style === 'text') return false;
      // A notebook cell has the path of the notebook plus the extension of its language.
      const path = file.path.replace(/(\.ipynb)\.[^/.]+$/i, '$1');
      return !entry.files || entry.files.some((pattern) => matchGlob(pattern, path));
    },
    check(ctx) {
      if (entry.in === 'comment') {
        return ctx.comment !== null && matches(ctx.comment, ctx.file);
      }
      if (entry.in === 'code') {
        if (ctx.isCommentLine || ctx.isDoc || ctx.isMarkup) {
          return false;
        }
        const code = ctx.comment === null
          ? ctx.text
          : codeWithoutComments(ctx.text, ctx.file.style, ctx.startsInString);
        return matches(code, ctx.file);
      }
      return matches(ctx.text, ctx.file);
    },
  };
  compiledCustomRules.set(entry, compiled);
  return compiled;
}

export function customRulesOf(config) {
  return (config?.customRules || []).map(compileCustomRule);
}

export function allRules(config) {
  const custom = customRulesOf(config);
  return custom.length > 0 ? [...RULES, ...custom] : RULES;
}

// What each rule is set to for a path, and the part of the config that says so. `from` is null for
// a rule that keeps its default.
export function ruleSettings(config, path) {
  const settings = new Map();
  for (const rule of allRules(config)) {
    if (config.onlyRules?.length) {
      settings.set(rule.id, { value: config.onlyRules.includes(rule.id) ? 'on' : 'off', from: null });
      continue;
    }
    const value = Object.hasOwn(config.rules, rule.id) ? config.rules[rule.id] : undefined;
    settings.set(rule.id, value === undefined
      ? { value: rule.defaultOn ? 'on' : 'off', from: rule.custom ? 'customRules' : null }
      : { value, from: 'rules' });
  }
  if (!path || config.onlyRules?.length) {
    return settings;
  }
  for (const override of config.overrides || []) {
    if (!override.files.some((pattern) => matchGlob(pattern, path))) {
      continue;
    }
    for (const [id, value] of Object.entries(override.rules)) {
      settings.set(id, { value, from: override });
    }
  }
  return settings;
}

export function enabledRules(config, path) {
  const settings = [...ruleSettings(config, path)];
  return new Set(settings.filter(([, { value }]) => value !== 'off').map(([id]) => id));
}

export function warnRules(config, path) {
  const settings = [...ruleSettings(config, path)];
  return new Set(settings.filter(([, { value }]) => value === 'warn').map(([id]) => id));
}

// The place in the built-in list plus `ignore` of the pattern that leaves a path out, or -1. A later
// `!pattern` takes the path back in.
export function findIgnorePattern(path, config) {
  let found = -1;
  [...DEFAULT_IGNORE, ...config.ignore].forEach((pattern, index) => {
    if (pattern.startsWith('!') && pattern.length > 1 && !pattern.startsWith('!!')) {
      if (matchGlob(pattern.slice(1), path)) {
        found = -1;
      }
    } else if (matchGlob(pattern, path)) {
      found = index;
    }
  });
  return found;
}

export function isIgnored(path, config) {
  return findIgnorePattern(path, config) !== -1;
}
