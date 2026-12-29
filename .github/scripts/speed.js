// Compares the time of a full scan with another commit: node .github/scripts/speed.js <before> [after]
// It only warns, because a shared CI machine is never quiet enough to fail a pull request on time.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SAMPLES } from '../../test/language-samples.js';

const ROUNDS = 7;
const LIMIT = 1.2;
const COPIES = 4;

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function unpack(commit, dir) {
  mkdirSync(dir);
  const tar = execFileSync('git', ['archive', commit, 'bin', 'src', 'package.json'], { maxBuffer: 256 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
}

// The source and tests of this repository, and the samples of every language made longer.
function writeFiles(dir) {
  mkdirSync(dir);
  for (const folder of ['src', 'test']) {
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.js'))) {
      const text = readFileSync(join(folder, name), 'utf8');
      for (let copy = 0; copy < COPIES; copy += 1) {
        writeFileSync(join(dir, `${folder}-${copy}-${name.replace('.test.', '.checks.')}`), text);
      }
    }
  }
  for (const [index, { extensions, lines }] of SAMPLES.entries()) {
    writeFileSync(join(dir, `sample-${index}.${extensions[0]}`), `${lines.join('\n')}\n`.repeat(100));
  }
  git(dir, 'init', '-q');
  git(dir, 'add', '.');
}

function timeScan(tool, files) {
  const start = process.hrtime.bigint();
  execFileSync(process.execPath, [join(tool, 'bin', 'slop-check.js'), '--all', '--json'], {
    cwd: files, stdio: ['ignore', 'ignore', 'inherit'],
  });
  return Number(process.hrtime.bigint() - start) / 1e6;
}

const [commit, newCommit = 'HEAD'] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'slop-check-speed-'));
try {
  const [before, after, files] = ['before', 'after', 'files'].map((name) => join(dir, name));
  unpack(commit, before);
  unpack(newCommit, after);
  writeFiles(files);

  // The fastest of several rounds is the one that other work on the machine disturbed least.
  let beforeMs = Infinity;
  let afterMs = Infinity;
  for (let round = 0; round < ROUNDS; round += 1) {
    beforeMs = Math.min(beforeMs, timeScan(before, files));
    afterMs = Math.min(afterMs, timeScan(after, files));
  }

  const change = Math.round((afterMs / beforeMs - 1) * 100);
  const result = `Full scan: ${Math.round(beforeMs)} ms before, ${Math.round(afterMs)} ms after (${change > 0 ? '+' : ''}${change}%).`;
  console.log(result);
  if (afterMs > beforeMs * LIMIT) {
    console.log(`::warning title=Slower scan::${result.replaceAll('%', '%25')} Look for work that now runs on every line.`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${result}\n`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
