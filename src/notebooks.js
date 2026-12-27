import { getLanguage } from './languages.js';

const aliases = {
  javascript: 'js',
  julia: 'jl',
  kotlin: 'kt',
  python: 'py',
  python3: 'py',
  ruby: 'rb',
  rust: 'rs',
  typescript: 'ts',
};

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
  const cellPath = `${path}.${extension}`;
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
    const lines = source.split(/\r?\n/).map((text, index) => ({ text, number: index + 1 }));
    files.push({ path: cellPath, lines, cell: index + 1 });
  }
  return { files };
}
