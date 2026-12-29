import { getLanguage } from './languages.js';

const aliases = {
  'c#': 'cs',
  'c++': 'cpp',
  'c++11': 'cpp',
  'c++14': 'cpp',
  'c++17': 'cpp',
  'c++20': 'cpp',
  'f#': 'fs',
  javascript: 'js',
  julia: 'jl',
  kotlin: 'kt',
  powershell: 'ps1',
  python: 'py',
  python3: 'py',
  ruby: 'rb',
  rust: 'rs',
  typescript: 'ts',
};

// Cell magics that name another language, and those that run the cell in the kernel language.
const magicExtensions = {
  bash: 'sh', javascript: 'js', js: 'js', perl: 'pl', python: 'py', python3: 'py', ruby: 'rb', sh: 'sh', sql: 'sql',
};
const kernelMagics = ['capture', 'prun', 'time', 'timeit'];

// Keep the notebook's test markers when choosing a language for the cell.
// An unknown magic skips the cell.
function cellLanguagePath(path, kernelPath, firstLine) {
  if (!firstLine.startsWith('%%')) return kernelPath;
  const words = firstLine.slice(2).trim().split(/\s+/);
  const magic = words[0].toLowerCase();
  if (kernelMagics.includes(magic)) return kernelPath;
  if (magic === 'writefile' && words.length > 1) {
    return `${path}/${words.at(-1).replace(/["']/g, '')}`;
  }
  return Object.hasOwn(magicExtensions, magic) ? `${path}.${magicExtensions[magic]}` : null;
}

// The code cells of `cells` that are not in `baseCells`. Only the source is compared: outputs and
// execution counts change on every run. A copy of a cell counts as new.
export function changedCells(cells, baseCells) {
  const source = (cell) => cell.lines.map((line) => line.text).join('\n');
  const known = baseCells.map(source);
  return cells.filter((cell) => {
    const index = known.indexOf(source(cell));
    if (index !== -1) known.splice(index, 1);
    return index === -1;
  });
}

export function readNotebook(path, lines) {
  let notebook;
  try {
    notebook = JSON.parse(lines.map((line) => line.text).join('\n'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { warning: `${path}: not valid notebook JSON` };
  }
  if (!Array.isArray(notebook?.cells)) {
    return { warning: `${path}: not valid notebook JSON` };
  }

  const kernel = notebook.metadata?.kernelspec?.language ?? notebook.metadata?.language_info?.name ?? 'python';
  const name = typeof kernel === 'string' ? kernel.trim().toLowerCase() : '';
  const extension = Object.hasOwn(aliases, name) ? aliases[name] : name;
  // Keep markers like .test. without letting Dockerfile.ipynb override the kernel language.
  const nameStart = path.lastIndexOf('/') + 1;
  const cellBase = getLanguage(path) ? `${path.slice(0, nameStart)}cell-${path.slice(nameStart)}` : path;
  const cellPath = `${cellBase}.${extension}`;
  if (!/^[a-z][a-z0-9]*$/.test(extension) || !getLanguage(cellPath)) {
    return { warning: `${path}: notebook language is not supported` };
  }

  const files = [];
  for (const [index, cell] of notebook.cells.entries()) {
    if (cell?.cell_type !== 'code') continue;
    let source = cell.source;
    if (Array.isArray(source) && source.every((line) => typeof line === 'string')) {
      source = source.join('');
    }
    if (typeof source !== 'string') continue;
    const languagePath = cellLanguagePath(cellBase, cellPath, source.split(/\r?\n/, 1)[0]);
    if (!languagePath || !getLanguage(languagePath)) continue;
    const lines = source.split(/\r?\n/).map((text, index) => ({ text, number: index + 1 }));
    files.push({ path: languagePath, lines, cell: index + 1 });
  }
  return { files, path: cellPath };
}
