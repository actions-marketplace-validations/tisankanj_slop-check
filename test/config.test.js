import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { matchGlob, loadConfig, loadConfigFile, enabledRules, warnRules, isIgnored, KNOWN_KEYS, ALLOWED_KEYS } from '../src/config.js';
import { RULES } from '../src/rules.js';
import { makeTempDir } from './helpers.js';

function dirWithConfig(t, content) {
  const dir = makeTempDir(t, 'slop-check-config-');
  if (content !== undefined) {
    writeFileSync(join(dir, '.slopcheckrc.json'), content);
  }
  return dir;
}

test('matchGlob handles ** * and ?', () => {
  assert.equal(matchGlob('docs/legacy/**', 'docs/legacy/a/b.md'), true);
  assert.equal(matchGlob('**/*.generated.ts', 'src/x.generated.ts'), true);
  assert.equal(matchGlob('src/?.js', 'src/a.js'), true);
  assert.equal(matchGlob('src/?.js', 'src/ab.js'), false);
  assert.equal(matchGlob('dist/**', 'src/dist.js'), false);
});
test('** crosses folders, **/ also matches no folder, and * stays inside one folder', () => {
  assert.equal(matchGlob('src/**/*.js', 'src/c.js'), true);
  assert.equal(matchGlob('src/**/*.js', 'src/a/b/c.js'), true);
  assert.equal(matchGlob('src/**.js', 'src/a/c.js'), true);
  assert.equal(matchGlob('src/*.js', 'src/a/c.js'), false);
  assert.equal(matchGlob('docs/**', 'docs/a\nb.md'), true);
});

test('a pattern with many wildcards is checked quickly (#169)', () => {
  // Sized so a backtracking matcher fails here in about a second instead of hanging the run.
  const cases = [
    ['**/'.repeat(8) + 'zz', 'a/'.repeat(30) + 'b.js'],
    ['**a'.repeat(6) + 'z', 'a'.repeat(60)],
    ['*a'.repeat(6) + 'z', 'a'.repeat(60)],
  ];
  for (const [pattern, path] of cases) {
    const start = performance.now();
    assert.equal(matchGlob(pattern, path), false);
    assert.ok(performance.now() - start < 100, `${pattern} took too long`);
  }
});

test('folder ignore patterns work with common path formats', () => {
  assert.equal(matchGlob('docs', 'docs/x.js'), true);
  assert.equal(matchGlob('docs/', 'docs/x.js'), true);
  assert.equal(matchGlob('./docs/**', 'docs/x.js'), true);
  assert.equal(matchGlob('/docs/**', 'docs/x.js'), true);
  assert.equal(matchGlob('docs', 'docs'), true);
  assert.equal(matchGlob('docs', 'packages/docs'), true);
});
test('folder paths with a slash ignore the folder and its contents (#249)', () => {
  assert.equal(matchGlob('src/legacy', 'src/legacy/old.js'), true);
  assert.equal(matchGlob('src/legacy/', 'src/legacy/old.js'), true);
  assert.equal(matchGlob('src/legacy', 'src/legacy-other/old.js'), false);
  assert.equal(matchGlob('src/*', 'src/legacy/old.js'), true);
  assert.equal(matchGlob('src/*', 'src/a.js'), true);
  assert.equal(matchGlob('src/*', 'lib/a.js'), false);
  assert.equal(matchGlob('tests/', 'packages/a/tests/t.js'), true);
  assert.equal(matchGlob('tests/', 'tests/t.js'), true);
  assert.equal(matchGlob('tests/', 'packages/a/tests-utils/t.js'), false);
  assert.equal(matchGlob('tests/', 'src/tests'), false);
  for (const anchored of ['/tests/', './tests/']) {
    assert.equal(matchGlob(anchored, 'tests/t.js'), true);
    assert.equal(matchGlob(anchored, 'packages/a/tests/t.js'), false);
  }
  for (const anchored of ['/index.js', './index.js']) {
    assert.equal(matchGlob(anchored, 'index.js'), true);
    assert.equal(matchGlob(anchored, 'pkg/index.js'), false);
  }
  assert.equal(matchGlob('index.js', 'index.js'), true);
  assert.equal(matchGlob('index.js', 'pkg/index.js'), true);
  for (const anchored of ['/docs', './docs']) {
    assert.equal(matchGlob(anchored, 'docs/a.js'), true);
    assert.equal(matchGlob(anchored, 'pkg/docs/a.js'), false);
  }
});
test('ignore skips a nested folder path (#249)', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "ignore": ["src/legacy"] }'));
  assert.equal(isIgnored('src/legacy/old.js', config), true);
  assert.equal(isIgnored('src/other/old.js', config), false);
});
test('anchored file names in ignore and overrides match only at the root (#676)', (t) => {
  for (const pattern of ['/index.js', './index.js']) {
    const config = loadConfig(dirWithConfig(t, JSON.stringify({ ignore: [pattern] })));
    assert.equal(isIgnored('index.js', config), true, pattern);
    assert.equal(isIgnored('pkg/index.js', config), false, pattern);

    const overrideConfig = loadConfig(dirWithConfig(t, JSON.stringify({
      overrides: [{ files: [pattern], rules: { 'empty-catch': 'off' } }],
    })));
    assert.equal(enabledRules(overrideConfig, 'index.js').has('empty-catch'), false, pattern);
    assert.equal(enabledRules(overrideConfig, 'pkg/index.js').has('empty-catch'), true, pattern);
  }

  const unanchored = loadConfig(dirWithConfig(t, '{ "ignore": ["index.js"] }'));
  assert.equal(isIgnored('index.js', unanchored), true);
  assert.equal(isIgnored('pkg/index.js', unanchored), true);
});
test('existing ignore patterns continue to work', () => {
  assert.equal(matchGlob('*.generated.ts', 'src/app.generated.ts'), true);
  assert.equal(matchGlob('docs/legacy/**', 'docs/legacy/old.js'), true);
  assert.equal(matchGlob('*.generated.ts', 'src/nested/app.generated.ts'), true);
  assert.equal(matchGlob('*.lock', 'deep/folder.lock/file.js'), false);
});

test('a pattern without a slash matches the file name at any depth', () => {
  assert.equal(matchGlob('*.lock', 'deep/Cargo.lock'), true);
  assert.equal(matchGlob('*.lock', 'lockfile.js'), false);
});

test('dots and other characters are literal', () => {
  assert.equal(matchGlob('a.js', 'abjs'), false);
  assert.equal(matchGlob('a+b.js', 'a+b.js'), true);
});

test('no config file gives defaults', (t) => {
  const config = loadConfig(dirWithConfig(t));
  assert.deepEqual(config, { rules: {}, ignore: [], overrides: [], maxScore: null, failOn: null, warnings: [], errors: [], files: [], parts: [] });
  assert.ok(enabledRules(config).has('empty-catch'));
  assert.ok(!enabledRules(config).has('em-dash'));
  assert.ok(!enabledRules(config).has('ai-attribution'));
});

test('config turns rules on and off and warns about unknown ones', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "rules": { "buzzword": "off", "em-dash": "on", "nope": "off" } }'));
  const enabled = enabledRules(config);
  assert.ok(!enabled.has('buzzword'));
  assert.ok(enabled.has('em-dash'));
  assert.equal(config.warnings.length, 1);
  assert.match(config.warnings[0], /unknown rule "nope"/);
});

test('baseline accepts a non-empty relative path', (t) => {
  const config = loadConfig(dirWithConfig(t, '{"baseline":"ci/known.json"}'));
  assert.equal(config.baseline, 'ci/known.json');
  assert.deepEqual(config.warnings, []);
  for (const baseline of [true, null, 12, '  ', '/outside.json', '../outside.json']) {
    const invalid = loadConfig(dirWithConfig(t, JSON.stringify({ baseline })));
    assert.match(invalid.errors[0], /baseline/);
  }
});

test('config reads ignore and maxScore', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "ignore": ["docs/**"], "maxScore": 30 }'));
  assert.deepEqual(config.ignore, ['docs/**']);
  assert.equal(config.maxScore, 30);
  assert.equal(isIgnored('docs/a.md', config), true);
});

test('config reads a UTF-8 BOM without changing string values', (t) => {
  const pattern = 'docs/\uFEFFnotes.md';
  const content = '\uFEFF' + JSON.stringify({ ignore: [pattern], maxScore: 0 });
  const config = loadConfig(dirWithConfig(t, content));
  assert.equal(config.maxScore, 0);
  assert.deepEqual(config.ignore, [pattern]);
  assert.deepEqual(config.warnings, []);
});

test('invalid JSON is an error', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ nope'));
  assert.equal(config.errors.length, 1);
  assert.match(config.errors[0], /\.slopcheckrc\.json/);
  assert.deepEqual(config.rules, {});
});

test('wrong value types warn, except a bad maxScore is an error', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "rules": { "em-dash": "maybe" }, "ignore": "docs", "maxScore": "high" }'));
  assert.equal(config.warnings.length, 2);
  assert.equal(config.errors.length, 1);
  assert.match(config.errors[0], /maxScore/);
  assert.deepEqual(config.ignore, []);
  assert.equal(config.maxScore, null);
});

test('a leading ! in ignore takes paths back out of the built-in list and earlier entries (#484)', (t) => {
  const config = loadConfig(dirWithConfig(t, JSON.stringify({ ignore: ['!tools/build/**', '!src/keep.js', 'src/keep.js'] })));
  assert.equal(config.warnings.length, 0);
  assert.equal(isIgnored('tools/build/release.js', config), false);
  assert.equal(isIgnored('other/build/release.js', config), true);
  assert.equal(isIgnored('src/keep.js', config), true);
  assert.equal(isIgnored('src/other.js', config), false);
});

test('default ignores cover dependencies, builds and lockfiles', (t) => {
  const config = loadConfig(dirWithConfig(t));
  for (const path of ['node_modules/a.js', 'packages/x/node_modules/a.js', 'dist/a.js', 'package-lock.json', 'a/yarn.lock', 'app.min.js', 'a.js.map', 'vendor/x.go']) {
    assert.equal(isIgnored(path, config), true, path);
  }
  assert.equal(isIgnored('src/distance.js', config), false);
});

test('a config that is not an object is an error', (t) => {
  const config = loadConfig(dirWithConfig(t, 'null'));
  assert.equal(config.errors.length, 1);
  assert.deepEqual(config.rules, {});
});

test('"rules" that is not an object gives one warning', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "rules": "off" }'));
  assert.equal(config.warnings.length, 1);
  assert.match(config.warnings[0], /"rules"/);
});

test('generated files are ignored by default', (t) => {
  const config = loadConfig(dirWithConfig(t));
  assert.equal(isIgnored('src/client.gen.ts', config), true);
  assert.equal(isIgnored('src/api.generated.ts', config), true);
  // Toolchains commit these beside the code, so their lines are not a change anyone wrote (#40).
  const generated = [
    'api/user.pb.go', 'api/user_pb2.py', 'api/user_pb2_grpc.py', 'api/user_pb2.pyi',
    'api/user_pb2_grpc.pyi', 'lib/model.g.dart',
    'lib/model.freezed.dart', 'lib/user.pb.dart', 'lib/user.pbenum.dart', 'lib/user.pbgrpc.dart',
    'lib/user.pbjson.dart',
  ];
  for (const path of generated) {
    assert.equal(isIgnored(path, config), true, path);
  }
  assert.equal(isIgnored('api/user.go', config), false);
  assert.equal(isIgnored('lib/model.dart', config), false);
});

test('a wrong-case top-level key gives a warning that names the right key', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "maxscore": 0 }'));
  assert.deepEqual(config.warnings, ['unknown key "maxscore" in .slopcheckrc.json. Did you mean "maxScore"?']);
  assert.equal(config.maxScore, null);
});

test('a misspelled top-level key gets the closest known key as a suggestion', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "ignores": ["a.js"], "rule": { "em-dash": "on" } }'));
  assert.deepEqual(config.warnings, [
    'unknown key "ignores" in .slopcheckrc.json. Did you mean "ignore"?',
    'unknown key "rule" in .slopcheckrc.json. Did you mean "rules"?',
  ]);
  assert.deepEqual(config.ignore, []);
  assert.deepEqual(config.rules, {});
});

test('a made-up top-level key gives a warning without a suggestion', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "colour": "red" }'));
  assert.deepEqual(config.warnings, ['unknown key "colour" in .slopcheckrc.json']);
});

test('known keys and $schema give no warnings', (t) => {
  const content = '{ "$schema": "https://example.com/schema.json", "rules": { "em-dash": "on" }, "ignore": ["a.js"], "maxScore": 10 }';
  const config = loadConfig(dirWithConfig(t, content));
  assert.deepEqual(config.warnings, []);
  assert.equal(config.maxScore, 10);
});

test('a JSON syntax error is reported as an error', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "rules": { "em-dash": "on" },'));
  assert.equal(config.errors.length, 1);
  assert.match(config.errors[0], /\.slopcheckrc\.json/);
  assert.deepEqual(config.warnings, []);
});

test('a string maxScore is reported as an error', (t) => {
  const config = loadConfig(dirWithConfig(t, '{ "maxScore": "high" }'));
  assert.equal(config.errors.length, 1);
  assert.match(config.errors[0], /maxScore/);
  assert.equal(config.maxScore, null);
});

test('overrides turn rules on and off for matching paths using ignore glob rules', (t) => {
  const content = JSON.stringify({
    rules: { 'em-dash': 'on' },
    overrides: [
      { files: ['docs/**'], rules: { 'em-dash': 'off' } },
      { files: ['tools/dev-server/'], rules: { 'debug-leftover': 'off' } },
      { files: ['scripts/?.js', '*.md'], rules: { buzzword: 'off' } },
      { files: ['notes'], rules: { 'placeholder-value': 'off' } },
    ],
  });
  const config = loadConfig(dirWithConfig(t, content));
  assert.deepEqual(config.warnings, []);
  assert.deepEqual(config.errors, []);

  assert.equal(enabledRules(config).has('em-dash'), true);
  assert.equal(enabledRules(config, 'src/app.js').has('em-dash'), true);
  assert.equal(enabledRules(config, 'src/app.js').has('debug-leftover'), true);

  assert.equal(enabledRules(config, 'docs/guide.md').has('em-dash'), false);
  assert.equal(enabledRules(config, 'docs/guide.md').has('buzzword'), false);
  assert.equal(enabledRules(config, 'docs/sub/page.txt').has('em-dash'), false);
  assert.equal(enabledRules(config, 'docs/sub/page.txt').has('buzzword'), true);

  assert.equal(enabledRules(config, 'tools/dev-server/index.js').has('debug-leftover'), false);
  assert.equal(enabledRules(config, 'tools/dev-server/index.js').has('em-dash'), true);
  assert.equal(enabledRules(config, 'tools/dev-server-2/index.js').has('debug-leftover'), true);

  assert.equal(enabledRules(config, 'scripts/a.js').has('buzzword'), false);
  assert.equal(enabledRules(config, 'scripts/ab.js').has('buzzword'), true);
  assert.equal(enabledRules(config, 'packages/notes/a.js').has('placeholder-value'), false);
});

test('later overrides win over earlier ones and over top-level rules', (t) => {
  const content = JSON.stringify({
    rules: { 'em-dash': 'off', 'debug-leftover': 'off' },
    overrides: [
      { files: ['docs/**'], rules: { 'em-dash': 'on', buzzword: 'off' } },
      { files: ['docs/notes/**'], rules: { 'em-dash': 'off' } },
      { files: ['./src/**'], rules: { 'debug-leftover': 'on' } },
    ],
  });
  const config = loadConfig(dirWithConfig(t, content));
  assert.deepEqual(config.warnings, []);

  assert.equal(enabledRules(config, 'docs/guide.md').has('em-dash'), true);
  assert.equal(enabledRules(config, 'docs/guide.md').has('buzzword'), false);

  assert.equal(enabledRules(config, 'docs/notes/draft.md').has('em-dash'), false);
  assert.equal(enabledRules(config, 'docs/notes/draft.md').has('buzzword'), false);

  assert.equal(enabledRules(config, 'src/main.js').has('debug-leftover'), true);
  assert.equal(enabledRules(config, 'lib/main.js').has('debug-leftover'), false);
});

test('overrides validation warns on malformed entries and keeps valid rules', (t) => {
  const nonArray = loadConfig(dirWithConfig(t, '{ "overrides": {} }'));
  assert.equal(nonArray.errors.length, 0);
  assert.equal(nonArray.warnings.length, 1);
  assert.match(nonArray.warnings[0], /"overrides"/);
  assert.deepEqual(nonArray.overrides, []);

  const content = JSON.stringify({
    overrides: [
      'docs/**',
      { rules: { 'em-dash': 'off' } },
      { files: [], rules: { 'em-dash': 'off' } },
      { files: ['docs/**'] },
      { files: ['docs/**'], rules: { 'em-dash': 'off', nope: 'off', buzzword: 'maybe' } },
      { file: ['src/**'], files: ['src/**'], rules: { 'em-dash': 'on' } },
    ],
  });
  const config = loadConfig(dirWithConfig(t, content));
  assert.equal(config.errors.length, 0);
  assert.ok(config.warnings.some((w) => /overrides\[0\]/.test(w) && /object/.test(w)));
  assert.ok(config.warnings.some((w) => /overrides\[1\]/.test(w) && /"files"/.test(w)));
  assert.ok(config.warnings.some((w) => /overrides\[2\]/.test(w) && /"files"/.test(w)));
  assert.ok(config.warnings.some((w) => /overrides\[3\]/.test(w) && /"rules"/.test(w)));
  assert.ok(config.warnings.some((w) => /unknown rule "nope"/.test(w)));
  assert.ok(config.warnings.some((w) => /rule "buzzword".*"on", "off" or "warn"/.test(w)));
  assert.ok(config.warnings.some((w) => /unknown key "file".*Did you mean "files"\?/.test(w)));

  // Valid rules in partially invalid entries still take effect.
  assert.equal(config.overrides.length, 2);
  assert.equal(enabledRules(config, 'docs/a.md').has('em-dash'), false);
  assert.equal(enabledRules(config, 'src/a.js').has('em-dash'), true);
});

test('misspelled top-level overrides key gets a suggestion and empty overrides give no warnings', (t) => {
  const typo = loadConfig(dirWithConfig(t, '{ "override": [] }'));
  assert.deepEqual(typo.warnings, ['unknown key "override" in .slopcheckrc.json. Did you mean "overrides"?']);

  const empty = loadConfig(dirWithConfig(t, '{ "overrides": [] }'));
  assert.deepEqual(empty.warnings, []);
  assert.deepEqual(empty.overrides, []);
});

test('enabledRules handles a config object without overrides', () => {
  const enabled = enabledRules({ rules: { 'em-dash': 'on' } }, 'src/app.js');
  assert.equal(enabled.has('em-dash'), true);
});

test('config reads failOn and rejects an unknown level', (t) => {
  const ok = loadConfig(dirWithConfig(t, '{ "failOn": "high" }'));
  assert.equal(ok.failOn, 'high');

  const bad = loadConfig(dirWithConfig(t, '{ "failOn": "severe" }'));
  assert.equal(bad.failOn, null);
  assert.match(bad.errors.join(' '), /failOn/);
});

test('config warns about unsupported ignore and override globs', (t) => {
  const dir = dirWithConfig(t, JSON.stringify({
    ignore: ['{src,lib}/**', '!!keep/**', 'src/*.js', 'app/[slug]/**'],
    overrides: [{ files: ['src/{a,b}.js'], rules: { 'em-dash': 'off' } }],
  }));
  const { warnings } = loadConfig(dir, ['em-dash']);
  assert.equal(warnings.length, 3);
  assert.ok(warnings[0].includes('{src,lib}/**'));
  assert.ok(warnings[1].includes('!!keep/**'));
  assert.ok(warnings[2].includes('src/{a,b}.js'));
});

test('loadConfigFile reads any file and names it in every problem', (t) => {
  const path = join(dirWithConfig(t), 'strict.json');
  writeFileSync(path, JSON.stringify({
    rules: { nope: 'off' },
    ignore: ['{a,b}.js'],
    overrides: [1, { files: [], rules: { 'em-dash': 'maybe' } }],
    maxScore: 101,
    failOn: 'severe',
    baseline: '../known.json',
    colour: 'red',
  }));
  const { warnings, errors } = loadConfigFile(path, 'ci/strict.json');
  assert.equal(warnings.length, 6);
  assert.equal(errors.length, 3);
  for (const problem of [...warnings, ...errors]) {
    assert.match(problem, / (?:in|of) ci\/strict\.json/);
  }

  writeFileSync(path, '[]');
  assert.deepEqual(loadConfigFile(path, 'ci/strict.json').errors, ['ci/strict.json must hold a JSON object']);
});

test('loadConfigFile reports a missing file as an error', (t) => {
  const { errors } = loadConfigFile(join(dirWithConfig(t), 'missing.json'), 'missing.json');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^could not read missing\.json: ENOENT/);
});

test('config does not warn about [ and ], which match themselves', (t) => {
  const dir = dirWithConfig(t, JSON.stringify({
    ignore: ['app/[slug]/**'],
    overrides: [{ files: ['pages/[id].tsx'], rules: { 'em-dash': 'off' } }],
  }));
  const { warnings } = loadConfig(dir);
  assert.deepEqual(warnings, []);
});

test('JSON Schema stays in sync with KNOWN_KEYS, ALLOWED_KEYS and RULES (#280)', () => {
  const schema = JSON.parse(readFileSync(new URL('../schema/slopcheckrc.schema.json', import.meta.url), 'utf8'));
  const schemaKeys = Object.keys(schema.properties).sort();
  const expectedKeys = [...KNOWN_KEYS, ...ALLOWED_KEYS].sort();
  assert.deepEqual(schemaKeys, expectedKeys);

  const schemaRuleIds = Object.keys(schema.$defs.rules.properties).sort();
  const expectedRuleIds = RULES.map((rule) => rule.id).sort();
  assert.deepEqual(schemaRuleIds, expectedRuleIds);

  for (const id of expectedRuleIds) {
    assert.deepEqual(schema.$defs.rules.properties[id].enum, ['on', 'off', 'warn']);
  }

  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.files.includes('schema'));
});

test('the GitLab recipe in the README compares with the merge request target branch (#482)', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const recipe = readme.slice(readme.indexOf('## GitLab Code Quality report'), readme.indexOf('## GitHub code scanning'));
  assert.ok(recipe.includes('CI_MERGE_REQUEST_TARGET_BRANCH_NAME'), 'the GitLab recipe does not compare with the merge request target branch');
  assert.ok(recipe.includes('merge_request_event'), 'the GitLab recipe does not run in merge request pipelines');
  assert.ok(recipe.includes('CI_COMMIT_REF_PROTECTED'), 'a release branch gets no report to compare with');
});

test('the code scanning recipe in the README checks out full history (#643)', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const start = readme.indexOf('## GitHub code scanning');
  const section = readme.slice(start, readme.indexOf('## JUnit XML report'));
  assert.ok(start > 0, 'the code scanning section is missing');
  const yamlStart = section.indexOf('```yaml');
  const recipe = section.slice(yamlStart, section.indexOf('```', yamlStart + 3));
  assert.match(recipe, /uses: actions\/checkout@v\d+\n\s+with:\n\s+fetch-depth: 0/);
  assert.match(recipe, /scope: all/);
  assert.match(section, /base history/, 'the section does not explain why scope: all needs full history');
});

test('the README and the schema name one schema URL, for this version or the next', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const { $id } = JSON.parse(read('../schema/slopcheckrc.schema.json'));
  assert.ok(read('../README.md').includes(`"$schema": "${$id}"`));
  // A tag before the schema existed answers 404, and an old one misses newer rules.
  const pinned = $id.match(/\/v(\d+\.\d+\.\d+)\/schema\//)[1];
  const { version } = JSON.parse(read('../package.json'));
  assert.ok(pinned.localeCompare(version, 'en', { numeric: true }) >= 0, `${pinned} is older than ${version}`);
});

test('extends loads a base config and local keys win key by key (#286)', (t) => {
  const dir = dirWithConfig(t);
  writeFileSync(join(dir, 'base.json'), JSON.stringify({
    maxScore: 10,
    failOn: 'medium',
    baseline: '.base-baseline.json',
    rules: { 'em-dash': 'on', buzzword: 'on', 'debug-leftover': 'off' },
    ignore: ['generated/**'],
    overrides: [{ files: ['docs/**'], rules: { 'em-dash': 'off', buzzword: 'off' } }],
  }));
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    extends: './base.json',
    maxScore: 0,
    rules: { 'em-dash': 'off' },
    ignore: ['legacy/**'],
    overrides: [{ files: ['docs/**'], rules: { 'em-dash': 'on' } }],
  }));

  const config = loadConfig(dir);
  assert.deepEqual(config.errors, []);
  assert.deepEqual(config.warnings, []);
  assert.equal(config.maxScore, 0);
  assert.equal(config.failOn, 'medium');
  assert.equal(config.baseline, '.base-baseline.json');
  assert.deepEqual(config.rules, { 'em-dash': 'off', buzzword: 'on', 'debug-leftover': 'off' });
  assert.deepEqual(config.ignore, ['generated/**', 'legacy/**']);
  assert.equal(config.overrides.length, 2);
  assert.equal(enabledRules(config, 'docs/guide.md').has('em-dash'), true);
  assert.equal(enabledRules(config, 'docs/guide.md').has('buzzword'), false);
});

test('extends accepts a list of base files in order, nested paths, and diamond graphs (#286)', (t) => {
  const dir = dirWithConfig(t);
  mkdirSync(join(dir, 'configs', 'shared'), { recursive: true });
  writeFileSync(join(dir, 'configs', 'shared', 'common.json'), JSON.stringify({
    baseline: '.shared-baseline.json',
    rules: { 'em-dash': 'on', buzzword: 'on' },
    ignore: ['common/**'],
    unknownShared: true,
  }));
  writeFileSync(join(dir, 'configs', 'a.json'), JSON.stringify({
    extends: './shared/common.json',
    maxScore: 20,
    failOn: 'low',
    ignore: ['a/**'],
  }));
  writeFileSync(join(dir, 'configs', 'b.json'), JSON.stringify({
    extends: './shared/common.json',
    failOn: 'high',
    rules: { buzzword: 'off' },
    ignore: ['b/**'],
  }));
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    extends: ['./configs/a.json', './configs/b.json'],
    ignore: ['local/**'],
  }));

  const config = loadConfig(dir);
  assert.deepEqual(config.errors, []);
  assert.equal(config.baseline, '.shared-baseline.json');
  assert.equal(config.maxScore, 20);
  assert.equal(config.failOn, 'high');
  assert.deepEqual(config.rules, { 'em-dash': 'on', buzzword: 'off' });
  assert.deepEqual(config.ignore, ['a/**', 'common/**', 'b/**', 'local/**']);
  assert.deepEqual(config.warnings, ['unknown key "unknownShared" in configs/shared/common.json']);
});

test('extends keeps warnings from base files and names the file each warning comes from (#286)', (t) => {
  const dir = dirWithConfig(t);
  writeFileSync(join(dir, 'base.json'), JSON.stringify({
    maxScore: 10,
    bogus: 1,
    rules: { 'no-such-rule': 'on' },
  }));
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    extends: './base.json',
    localBogus: 2,
  }));

  const config = loadConfig(dir);
  assert.deepEqual(config.errors, []);
  assert.equal(config.maxScore, 10);
  assert.ok(config.warnings.some((w) => w.includes('unknown key "bogus" in base.json')));
  assert.ok(config.warnings.some((w) => w.includes('unknown rule "no-such-rule" in base.json')));
  assert.ok(config.warnings.some((w) => w.includes('unknown key "localBogus" in .slopcheckrc.json')));
});

test('extends reports missing, broken, invalid, out-of-repo, and looping configs as errors (#286)', (t) => {
  const missingDir = dirWithConfig(t, JSON.stringify({ extends: './nope.json' }));
  const missing = loadConfig(missingDir);
  assert.equal(missing.errors.length, 1);
  assert.match(missing.errors[0], /could not read nope\.json/);

  const brokenDir = dirWithConfig(t, JSON.stringify({ extends: './bad.json' }));
  writeFileSync(join(brokenDir, 'bad.json'), '{not json');
  const broken = loadConfig(brokenDir);
  assert.equal(broken.errors.length, 1);
  assert.match(broken.errors[0], /could not read bad\.json/);

  const invalidTypeDir = dirWithConfig(t, JSON.stringify({ extends: 42 }));
  assert.match(loadConfig(invalidTypeDir).errors[0], /"extends" in \.slopcheckrc\.json/);

  const emptyStringDir = dirWithConfig(t, JSON.stringify({ extends: '' }));
  assert.match(loadConfig(emptyStringDir).errors[0], /"extends" in \.slopcheckrc\.json/);

  const badListDir = dirWithConfig(t, JSON.stringify({ extends: ['./base.json', ''] }));
  assert.match(loadConfig(badListDir).errors[0], /"extends" in \.slopcheckrc\.json/);

  const escapeDir = dirWithConfig(t, JSON.stringify({ extends: '../outside.json' }));
  assert.match(loadConfig(escapeDir).errors[0], /must stay inside the repository/);

  const absDir = dirWithConfig(t, JSON.stringify({ extends: '/etc/passwd' }));
  assert.match(loadConfig(absDir).errors[0], /must stay inside the repository/);

  const selfLoopDir = dirWithConfig(t, JSON.stringify({ extends: './.slopcheckrc.json' }));
  const selfLoop = loadConfig(selfLoopDir);
  assert.equal(selfLoop.errors.length, 1);
  assert.match(selfLoop.errors[0], /loop.*\.slopcheckrc\.json -> \.slopcheckrc\.json/);

  const loopDir = dirWithConfig(t, JSON.stringify({ extends: './a.json' }));
  writeFileSync(join(loopDir, 'a.json'), JSON.stringify({ extends: './b.json' }));
  writeFileSync(join(loopDir, 'b.json'), JSON.stringify({ extends: './a.json' }));
  const loop = loadConfig(loopDir);
  assert.equal(loop.errors.length, 1);
  assert.match(loop.errors[0], /loop.*a\.json -> b\.json -> a\.json/);
});

test('extends rejects a symlink pointing outside the repository (#286)', (t) => {
  const outside = makeTempDir(t, 'slop-check-outside-');
  const outsideFile = join(outside, 'secret.json');
  writeFileSync(outsideFile, JSON.stringify({ maxScore: 5 }));
  const dir = dirWithConfig(t, JSON.stringify({ extends: './link.json' }));
  try {
    symlinkSync(outsideFile, join(dir, 'link.json'));
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip('symlinks require elevated permissions on this host');
      return;
    }
    throw error;
  }
  const config = loadConfig(dir);
  assert.equal(config.errors.length, 1);
  assert.match(config.errors[0], /must stay inside the repository/);
});

test('extends reads a shared base file once, however many files name it (#286)', (t) => {
  const dir = dirWithConfig(t, JSON.stringify({ extends: './c0.json' }));
  for (let i = 0; i < 40; i += 1) {
    const next = `./c${i + 1}.json`;
    writeFileSync(join(dir, `c${i}.json`), JSON.stringify({ extends: [next, next] }));
  }
  writeFileSync(join(dir, 'c40.json'), JSON.stringify({ maxScore: 7, ignore: ['x/**'] }));

  const config = loadConfig(dir);
  assert.deepEqual(config.errors, []);
  assert.equal(config.maxScore, 7);
  assert.deepEqual(config.ignore, ['x/**']);
});

test('a later base file brings back the shared settings an earlier one changed (#286)', (t) => {
  const dir = dirWithConfig(t, JSON.stringify({ extends: ['./a.json', './b.json'] }));
  writeFileSync(join(dir, 'common.json'), JSON.stringify({ maxScore: 30, rules: { 'em-dash': 'on' } }));
  writeFileSync(join(dir, 'a.json'), JSON.stringify({ extends: './common.json', maxScore: 5, rules: { 'em-dash': 'off' } }));
  writeFileSync(join(dir, 'b.json'), JSON.stringify({ extends: './common.json' }));

  const config = loadConfig(dir);
  assert.equal(config.maxScore, 30);
  assert.deepEqual(config.rules, { 'em-dash': 'on' });
});

test('extends joins a very long ignore list (#286)', (t) => {
  const dir = dirWithConfig(t, JSON.stringify({ extends: './base.json' }));
  const ignore = Array.from({ length: 200000 }, (_, i) => `p${i}`);
  writeFileSync(join(dir, 'base.json'), JSON.stringify({ ignore }));
  assert.equal(loadConfig(dir).ignore.length, 200000);
});

test('extends works when the config is named through a linked folder (#286)', (t) => {
  const dir = dirWithConfig(t);
  mkdirSync(join(dir, 'ci'));
  writeFileSync(join(dir, 'base.json'), JSON.stringify({ maxScore: 10 }));
  writeFileSync(join(dir, 'ci', 'strict.json'), JSON.stringify({ extends: '../base.json' }));
  const link = join(makeTempDir(t, 'slop-check-link-'), 'repo');
  symlinkSync(dir, link, 'junction');

  const config = loadConfigFile(join(link, 'ci', 'strict.json'), 'strict.json', dir);
  assert.deepEqual(config.errors, []);
  assert.equal(config.maxScore, 10);
});

test('extends stops at more than 100 base files (#286)', (t) => {
  const dir = dirWithConfig(t, JSON.stringify({ extends: './c1.json' }));
  for (let i = 1; i <= 101; i += 1) {
    writeFileSync(join(dir, `c${i}.json`), JSON.stringify(i === 100 ? {} : { extends: `./c${i + 1}.json` }));
  }
  assert.deepEqual(loadConfig(dir).errors, []);

  writeFileSync(join(dir, 'c100.json'), JSON.stringify({ extends: './c101.json' }));
  writeFileSync(join(dir, 'c101.json'), '{}');
  assert.deepEqual(loadConfig(dir).errors, ['"extends" in c100.json brings in more than 100 base files']);
});

test('extends reports one loop, also when letter case is ignored on disk (#286)', (t) => {
  const dir = dirWithConfig(t, JSON.stringify({ extends: './base.json' }));
  writeFileSync(join(dir, 'base.json'), JSON.stringify({ extends: Array(1000).fill('./base.json') }));
  assert.deepEqual(loadConfig(dir).errors, ['config extends loop: base.json -> base.json']);

  if (existsSync(join(dir, 'BASE.json'))) {
    writeFileSync(join(dir, 'base.json'), JSON.stringify({ extends: ['./BASE.json', './Base.json'] }));
    assert.deepEqual(loadConfig(dir).errors, ['config extends loop: base.json -> Base.json']);
  }
});

test('onlyRules limits enabledRules and ignores defaults, rules config, and overrides (#381)', () => {
  const config = {
    rules: { 'em-dash': 'off', 'empty-catch': 'off' },
    overrides: [
      { files: ['src/**'], rules: { 'em-dash': 'off', 'debug-leftover': 'on' } },
    ],
    onlyRules: ['em-dash'],
  };
  assert.deepEqual([...enabledRules(config)], ['em-dash']);
  assert.deepEqual([...enabledRules(config, 'src/app.js')], ['em-dash']);

  const multiple = { ...config, onlyRules: ['em-dash', 'empty-catch'] };
  assert.deepEqual([...enabledRules(multiple, 'src/app.js')].sort(), ['em-dash', 'empty-catch']);
  assert.deepEqual([...warnRules(multiple, 'src/app.js')], []);
});

test('config accepts "warn" in rules and overrides without warnings (#283)', (t) => {
  const dir = dirWithConfig(t, JSON.stringify({
    rules: { 'empty-catch': 'warn', 'em-dash': 'warn' },
    overrides: [
      { files: ['src/**'], rules: { 'empty-catch': 'on', 'debug-leftover': 'warn' } },
      { files: ['docs/**'], rules: { 'em-dash': 'off' } },
    ],
  }));
  const config = loadConfig(dir);
  assert.deepEqual(config.warnings, []);
  assert.deepEqual(config.errors, []);

  assert.equal(enabledRules(config).has('empty-catch'), true);
  assert.equal(enabledRules(config).has('em-dash'), true);
  assert.deepEqual([...warnRules(config)].sort(), ['em-dash', 'empty-catch']);

  assert.equal(enabledRules(config, 'src/a.js').has('empty-catch'), true);
  assert.equal(enabledRules(config, 'src/a.js').has('debug-leftover'), true);
  assert.deepEqual([...warnRules(config, 'src/a.js')].sort(), ['debug-leftover', 'em-dash']);

  assert.equal(enabledRules(config, 'docs/a.md').has('em-dash'), false);
  assert.deepEqual([...warnRules(config, 'docs/a.md')], ['empty-catch']);
});

test('config accepts "base", merges extends overrides, and rejects invalid values (#758)', (t) => {
  const dir = dirWithConfig(t, JSON.stringify({ base: 'develop' }));
  const config = loadConfig(dir);
  assert.deepEqual(config.warnings, []);
  assert.deepEqual(config.errors, []);
  assert.equal(config.base, 'develop');

  const extended = makeTempDir(t, 'slop-check-base-');
  writeFileSync(join(extended, 'base.json'), JSON.stringify({ base: 'release' }));
  writeFileSync(join(extended, '.slopcheckrc.json'), JSON.stringify({ extends: './base.json', base: 'develop' }));
  assert.equal(loadConfig(extended).base, 'develop');

  for (const bad of ['', '   ', 42, '-flag']) {
    const badDir = dirWithConfig(t, JSON.stringify({ base: bad }));
    assert.ok(loadConfig(badDir).errors.length > 0, `expected error for ${JSON.stringify(bad)}`);
  }
});

test('config loads valid customRules and allows controlling them with rules, overrides and extends (#284)', (t) => {
  const dir = dirWithConfig(t);
  writeFileSync(join(dir, 'base.json'), JSON.stringify({
    customRules: [
      { id: 'no-fixme', pattern: 'FIXME', message: 'FIXME left' },
      {
        id: 'banned-helper',
        pattern: '\\blegacyHelper\\s*\\(',
        message: 'Use newHelper instead.',
        weight: 'high',
        files: ['src/**'],
        in: 'code',
      },
    ],
  }));
  writeFileSync(join(dir, '.slopcheckrc.json'), JSON.stringify({
    extends: './base.json',
    rules: { 'no-fixme': 'warn' },
    overrides: [{ files: ['src/legacy/**'], rules: { 'banned-helper': 'off' } }],
    customRules: [
      { id: 'safe-classes', pattern: '(?:foo|bar)+|[+*]+|(\\+\\+)+|\\p{L}+', message: 'Matched', weight: 'low' },
    ],
  }));

  const config = loadConfig(dir);
  assert.deepEqual(config.errors, []);
  assert.deepEqual(config.warnings, []);
  assert.equal(config.customRules.length, 3);
  assert.equal(config.customRules[0].weight, 'medium');
  assert.deepEqual([...warnRules(config)], ['no-fixme']);
  assert.equal(enabledRules(config, 'src/a.js').has('banned-helper'), true);
  assert.equal(enabledRules(config, 'src/legacy/a.js').has('banned-helper'), false);
});

test('config rejects invalid customRules, clashing ids and bad regexes (#284)', (t) => {
  const cases = [
    [{ customRules: 'nope' }, /"customRules" in \.slopcheckrc\.json must be a list/],
    [{ customRules: ['bad'] }, /customRules\[0\] of \.slopcheckrc\.json must be an object/],
    [{ customRules: [{ id: '', pattern: 'x', message: 'm' }] }, /"id" in customRules\[0\]/],
    [{ customRules: [{ id: 'Bad_Id', pattern: 'x', message: 'm' }] }, /lowercase letters, digits and hyphens/],
    [{ customRules: [{ id: 'all', pattern: 'x', message: 'm' }] }, /lowercase letters, digits and hyphens/],
    [{ customRules: [{ id: 'empty-catch', pattern: 'x', message: 'm' }] }, /conflicts with a built-in rule/],
    [
      {
        customRules: [
          { id: 'dup-rule', pattern: 'x', message: 'm' },
          { id: 'dup-rule', pattern: 'y', message: 'm2' },
        ],
      },
      /duplicate custom rule id "dup-rule"/,
    ],
    [{ customRules: [{ id: 'bad-re', pattern: '[unclosed', message: 'm' }] }, /invalid "pattern"/],
    [{ customRules: [{ id: 'no-msg', pattern: 'x', message: '  ' }] }, /"message" in customRules\[0\]/],
    [{ customRules: [{ id: 'two-lines', pattern: 'x', message: 'one\n::error::two' }] }, /on one line/],
    [{ customRules: [{ id: 'bad-weight', pattern: 'x', message: 'm', weight: 'critical' }] }, /"weight" in customRules\[0\]/],
    [{ customRules: [{ id: 'bad-files', pattern: 'x', message: 'm', files: [] }] }, /"files" in customRules\[0\]/],
    [{ customRules: [{ id: 'bad-in', pattern: 'x', message: 'm', in: 'markdown' }] }, /"in" in customRules\[0\]/],
  ];

  for (const [raw, expected] of cases) {
    const config = loadConfig(dirWithConfig(t, JSON.stringify(raw)));
    assert.ok(config.errors.length > 0, JSON.stringify(raw));
    assert.match(config.errors[0], expected);
  }

  const warnOnly = loadConfig(dirWithConfig(t, JSON.stringify({
    customRules: [{ id: 'commit-only', pattern: 'WIP', message: 'Finish WIP', files: ['src/**'], in: 'commit', extra: 1 }],
  })));
  assert.deepEqual(warnOnly.errors, []);
  assert.equal(warnOnly.warnings.length, 2);
});

test('config rejects customRules patterns with nested repeats so slow patterns fail fast (#284)', (t) => {
  const slowPatterns = ['(a+)+$', '(a*)*$', '(?:a+)+$', '([a-z]+)+', '(a+){2,}', '(a+b?)+'];
  for (const pattern of slowPatterns) {
    const start = performance.now();
    const config = loadConfig(dirWithConfig(t, JSON.stringify({
      customRules: [{ id: 'slow-rule', pattern, message: 'Too slow' }],
    })));
    assert.ok(performance.now() - start < 1000, `${pattern} took too long`);
    assert.equal(config.errors.length, 1, pattern);
    assert.match(config.errors[0], /nested repeats/);
  }
});
