// Says why a file is checked or left out, for `--print-config`. The answers come from the same
// functions a real run uses.

import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { ignoredRulesForFile, knownIdsFor, markerContext, ruleRunsOn } from './check.js';
import { allRules, customRulesOf, DEFAULT_IGNORE, findIgnorePattern, ruleSettings } from './config.js';
import { isGeneratedFile } from './generated.js';
import { isGitIgnored, isOverSizeLimit, linguistIgnoredPaths, readSourceLines, SlopCheckError } from './git.js';
import { getExtension, getLanguage, getRuleExtension, isExtensionlessPath } from './languages.js';
import { readNotebook } from './notebooks.js';

// The settings of all config files are merged, the one that wins last.
function ignoreSource(index, config) {
  let place = index - DEFAULT_IGNORE.length;
  if (place < 0) {
    return `"${DEFAULT_IGNORE[index]}" in the built-in ignore list`;
  }
  for (const { name, ignore } of config.parts) {
    if (place < ignore.length) {
      return `"${ignore[place]}" in ignore of ${name}`;
    }
    place -= ignore.length;
  }
  return `"${config.ignore[index - DEFAULT_IGNORE.length]}" given with --ignore`;
}

function ruleSource(id, from, config) {
  if (from === null) {
    return '';
  }
  if (from === 'customRules') {
    const part = config.parts.findLast(({ customRules }) => customRules?.some((rule) => rule.id === id));
    return part ? `customRules of ${part.name}` : 'customRules';
  }
  if (from === 'rules') {
    const part = config.parts.findLast(({ rules }) => Object.hasOwn(rules, id));
    return `rules of ${part.name}`;
  }
  const part = config.parts.find(({ overrides }) => overrides.includes(from));
  return `overrides for ${from.files.map((pattern) => `"${pattern}"`).join(', ')} of ${part.name}`;
}

function statOf(root, path) {
  try {
    return lstatSync(join(root, path), { throwIfNoEntry: false });
  } catch (error) {
    // `a.js/b.js`, where `a.js` is a file.
    if (error.code === 'ENOTDIR') return undefined;
    throw error;
  }
}

function isInOtherRepository(root, path) {
  const folders = path.split('/').slice(0, -1);
  return folders.some((_, index) => statOf(root, [...folders.slice(0, index + 1), '.git'].join('/')) !== undefined);
}

function pathReason(path, config, firstLine = '') {
  const ignoredBy = findIgnorePattern(path, config);
  if (ignoredBy !== -1) {
    return ignoreSource(ignoredBy, config);
  }
  if (getLanguage(path, firstLine) === null && getExtension(path) !== 'ipynb') {
    return 'slop-check does not read this type of file';
  }
  return null;
}

function diskReason(root, path, lines) {
  if (lines) {
    return null;
  }
  if (isOverSizeLimit(root, path)) {
    return 'it is over 1 MiB';
  }
  return lstatSync(join(root, path)).isFile() ? 'it is a binary file' : 'it is not a regular file';
}

function contentReason(root, path, lines) {
  if (isInOtherRepository(root, path)) {
    return 'it belongs to a submodule or to another repository inside this one';
  }
  if (isGitIgnored(root, path)) {
    return 'Git ignores it and does not track it';
  }
  const attribute = linguistIgnoredPaths(root, [path], null).get(path);
  if (attribute) {
    return `${attribute} in the Git attributes`;
  }
  return isGeneratedFile(path, lines) ? 'it has a generated-code header' : null;
}

// `rulePath` names the language of a notebook's cells. The settings match the path of the notebook.
function ruleRows(path, rulePath, config, ignoredByMarker, firstLine = '') {
  const settings = ruleSettings(config, path);
  return allRules(config).map((rule) => {
    const { value, from } = settings.get(rule.id);
    const notes = [ruleSource(rule.id, from, config)];
    if (ignoredByMarker?.has(rule.id)) {
      notes.push('slop-check-ignore-file in the file hides it');
    } else if (value !== 'off' && rule.scope === 'commit') {
      notes.push('reads commit messages only');
    } else if (value !== 'off' && !ruleRunsOn(rule, rulePath, firstLine)) {
      notes.push('does not run on this kind of file');
    }
    return `${value.padEnd(5)}${rule.id.padEnd(24)}${notes.filter(Boolean).join('; ')}`.trimEnd();
  });
}

// `path` is relative to the repository root. The rules do not run.
export function describeFile(root, path, config) {
  const stats = statOf(root, path);
  const exists = stats !== undefined;
  if (stats?.isDirectory()) {
    throw new SlopCheckError(`--print-config "${path}" is a folder. Give it a file.`);
  }
  const notChecked = (reason) => `${path} is not checked: ${reason}\n`;
  const checkShebang = exists && isExtensionlessPath(path);
  let lines = null;
  let firstLine = '';
  if (checkShebang) {
    const ignoredBy = findIgnorePattern(path, config);
    if (ignoredBy !== -1) {
      return notChecked(ignoreSource(ignoredBy, config));
    }
    lines = readSourceLines(root, path);
    const diskErr = diskReason(root, path, lines);
    if (diskErr) {
      return notChecked(diskErr);
    }
    firstLine = lines[0]?.text ?? '';
  }
  let reason = pathReason(path, config, firstLine);
  if (reason) {
    return notChecked(reason);
  }
  if (lines === null) {
    lines = exists ? readSourceLines(root, path) : [];
  }
  reason = diskReason(root, path, lines) || contentReason(root, path, lines);
  if (reason) {
    return notChecked(reason);
  }
  // The code cells of a notebook are checked as files of the notebook's language.
  const isNotebook = getExtension(path) === 'ipynb';
  // A notebook that is not there yet is read as Python, the language of one that names none.
  let cellPath = isNotebook ? `${path}.py` : path;
  let parts = [{ path: cellPath, lines }];
  if (exists && isNotebook) {
    const notebook = readNotebook(path, lines);
    if (notebook.warning) {
      return notChecked(notebook.warning.slice(`${path}: `.length));
    }
    parts = notebook.files;
    cellPath = notebook.path;
  }
  const knownRuleIds = knownIdsFor(customRulesOf(config));
  const ignored = ignoredRulesForFile(parts.flatMap((part) => markerContext(part.path, part.lines, true).lines), knownRuleIds);
  if (ignored === 'all') {
    return notChecked('slop-check-ignore-file in the file');
  }
  if (parts.length === 0) {
    return notChecked('the notebook has no code cells');
  }
  const heading = `${path} is checked as ${getRuleExtension(cellPath, firstLine) || 'dockerfile'}${exists ? '' : ' (there is no such file, so only its path was read)'}`;
  return `${[heading, ...ruleRows(path, cellPath, config, ignored, firstLine)].join('\n')}\n`;
}
