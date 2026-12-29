import assert from 'node:assert/strict';
import test from 'node:test';
import { checkFile } from '../src/check.js';
import { getLanguage } from '../src/languages.js';
import { RULES } from '../src/rules.js';

const ALL_ENABLED = new Set(RULES.filter((rule) => rule.defaultOn !== false).map((rule) => rule.id));

function makeFile(path, text) {
  return {
    path,
    lines: text.split('\n').map((line, i) => ({ number: i + 1, text: line })),
  };
}

test('recognizes Vue, Svelte, Astro, HTML, CSS, SCSS, and Less files', () => {
  assert.deepEqual(getLanguage('src/App.vue'), { style: 'sfc' });
  assert.deepEqual(getLanguage('src/Card.svelte'), { style: 'sfc' });
  assert.deepEqual(getLanguage('src/Card.astro'), { style: 'sfc' });
  assert.deepEqual(getLanguage('public/index.html'), { style: 'html' });
  assert.deepEqual(getLanguage('public/page.htm'), { style: 'html' });
  assert.deepEqual(getLanguage('src/app.css'), { style: 'css' });
  assert.deepEqual(getLanguage('src/theme.scss'), { style: 'slash' });
  assert.deepEqual(getLanguage('src/theme.less'), { style: 'slash' });
});

test('flags AI leftovers in Vue, Svelte, HTML, and CSS files', () => {
  const vue = checkFile(
    makeFile(
      'src/App.vue',
      [
        '<template>',
        '  <!-- ... existing code ... -->',
        '  <div>Hello</div>',
        '</template>',
        '<script setup>',
        '// TODO: implement',
        'console.log("debug", user);',
        '</script>',
      ].join('\n'),
    ),
    ALL_ENABLED,
  );
  const svelte = checkFile(
    makeFile(
      'src/Card.svelte',
      [
        '<script>',
        'console.log("debug", props);',
        '</script>',
        '<!-- TODO: implement -->',
        '<div>{props.title}</div>',
      ].join('\n'),
    ),
    ALL_ENABLED,
  );
  const html = checkFile(
    makeFile(
      'index.html',
      [
        '<!doctype html>',
        '<html>',
        '  <!-- ... rest of file ... -->',
        '  <body><h1>Hi</h1></body>',
        '</html>',
      ].join('\n'),
    ),
    ALL_ENABLED,
  );
  const css = checkFile(
    makeFile(
      'src/app.css',
      [
        '/* ... existing styles ... */',
        '.btn { color: red; }',
      ].join('\n'),
    ),
    ALL_ENABLED,
  );

  const rulesOf = (findings) => findings.map((f) => f.rule);
  assert.equal(rulesOf(vue).filter((r) => r === 'placeholder-code').length, 2);
  assert.ok(rulesOf(vue).includes('debug-leftover'));
  assert.ok(rulesOf(svelte).includes('debug-leftover'));
  assert.ok(rulesOf(svelte).includes('placeholder-code'));
  assert.ok(rulesOf(html).includes('placeholder-code'));
  assert.ok(rulesOf(css).includes('placeholder-code'));
});

test('does not false-positive on clean CSS URLs or normal HTML/Vue markup', () => {
  const css = checkFile(
    makeFile(
      'src/app.css',
      [
        '.hero {',
        '  background-image: url("https://example.com/hero.png");',
        '  color: #333;',
        '}',
      ].join('\n'),
    ),
    ALL_ENABLED,
  );
  const vue = checkFile(
    makeFile(
      'src/Clean.vue',
      [
        '<template>',
        '  <a href="https://example.com">Docs</a>',
        '</template>',
        '<script setup>',
        'const label = "https://example.com";',
        '</script>',
      ].join('\n'),
    ),
    ALL_ENABLED,
  );

  assert.equal(css.length, 0);
  assert.equal(vue.length, 0);
});

test('does not read text on an HTML, Vue or Svelte page as code (#48)', () => {
  const page = [
    '<p>Replace YOUR_API_KEY with your key.</p>',
    '<pre><code>api_key = "YOUR_API_KEY"</code></pre>',
    '<li><b>console.debug():</b> prints a message</li>',
  ];
  for (const [path, lines] of [
    ['docs/setup.html', page],
    ['src/Setup.vue', ['<template>', ...page, '</template>']],
    ['src/Setup.svelte', page],
  ]) {
    assert.deepEqual(checkFile(makeFile(path, lines.join('\n')), ALL_ENABLED), [], path);
  }
  // HTML also ends a comment at `--!>`, so the page text below it is not read as a comment.
  const bangEnd = checkFile(makeFile('a.html', ['<!--', '  TODO: implement', '--!>', 'TODO: implement'].join('\n')), ALL_ENABLED);
  assert.deepEqual(bangEnd.map((f) => `${f.line}:${f.rule}`), ['2:placeholder-code']);
  const mixed = checkFile(makeFile('a.html', '<div>Replace YOUR_API_KEY</div> <!-- TODO: implement -->'), ALL_ENABLED);
  assert.deepEqual(mixed.map((f) => f.rule), ['placeholder-code']);
});

test('reads script and style blocks in their own syntax (#48)', () => {
  const html = checkFile(makeFile('index.html', [
    '<body>',
    '<script>',
    '  console.log("debug", user);',
    '  // TODO: implement',
    '</script>',
    '<style>',
    '  /* ... existing styles ... */',
    '</style>',
    '</body>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(html.map((f) => `${f.line}:${f.rule}`), ['3:debug-leftover', '4:placeholder-code', '7:placeholder-code']);
  const scss = checkFile(makeFile('src/App.vue', [
    '<style lang="scss" scoped>',
    '  // ... existing styles ...',
    '  .a { color: red; }',
    '</style>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(scss.map((f) => `${f.line}:${f.rule}`), ['2:placeholder-code']);
  const typed = checkFile(makeFile('index.html', [
    '<script type="application/ld+json">',
    '  { "description": "Replace YOUR_API_KEY with your key" }',
    '</script>',
    '<script type="module">',
    '  console.log("debug", user);',
    '</script>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(typed.map((f) => `${f.line}:${f.rule}`), ['5:debug-leftover']);
  const commented = checkFile(makeFile('index.html', [
    '<!--',
    '<script>',
    '  console.log("debug", user);',
    '</script>',
    '-->',
    '<!-- <script> -->',
    '<p>console.log() prints a line</p>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(commented, []);
  const wrapped = checkFile(makeFile('src/App.vue', [
    '<script',
    '  setup',
    '  lang="ts"',
    '>',
    'console.log("debug", user);',
    '</script>',
    '<style-guide>console.log() prints a line</style-guide>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(wrapped.map((f) => `${f.line}:${f.rule}`), ['5:debug-leftover']);
  const chained = checkFile(makeFile('index.html', [
    '<style>',
    '  .a { color: red; }',
    '</style><script src="a.js"></script><script>',
    '  console.log("debug", user);',
    '</script>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(chained.map((f) => `${f.line}:${f.rule}`), ['4:debug-leftover']);
  // A backtick in a template literal still spans lines inside the script.
  const literal = checkFile(makeFile('src/Card.svelte', ['<script>', '  const s = `', '  // TODO: implement', '  `;', '</script>'].join('\n')), ALL_ENABLED);
  assert.deepEqual(literal, []);
});

test('a stray backtick in markup does not hide the script below it (#48)', () => {
  const script = ['<script setup>', '// TODO: implement', 'console.log("debug", user);', '</script>'];
  const vue = checkFile(makeFile('src/App.vue', ['<template>', '  <p>Press ` to open the console</p>', '</template>', ...script].join('\n')), ALL_ENABLED);
  assert.deepEqual(vue.map((f) => `${f.line}:${f.rule}`), ['5:placeholder-code', '6:debug-leftover']);
  const svelte = checkFile(makeFile('src/Card.svelte', ['<p>Press ` to open</p>', ...script].join('\n')), ALL_ENABLED);
  assert.deepEqual(svelte.map((f) => `${f.line}:${f.rule}`), ['3:placeholder-code', '4:debug-leftover']);
});

test('reads a hunk inside a script block as script when the whole file is known (#48)', () => {
  const whole = makeFile('src/App.vue', [
    '<template>',
    '  <div>{{ msg }}</div>',
    '</template>',
    '<script setup lang="ts">',
    'const a = 1;',
    'console.log("debug", a);',
    '</script>',
  ].join('\n')).lines;
  const findings = checkFile({ path: 'src/App.vue', lines: [whole[5]], markerLines: whole }, ALL_ENABLED);
  assert.deepEqual(findings.map((f) => `${f.line}:${f.rule}`), ['6:debug-leftover']);
});

test('type-escape checks TypeScript script blocks in Vue and Svelte, not plain JS (#255)', () => {
  const vueTs = checkFile(makeFile('src/App.vue', [
    '<script setup lang="ts">',
    '// @ts-ignore',
    'const a = load() as any',
    'const b: any = null',
    '</script>',
    '<template><p>{{ a }}</p></template>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(vueTs.map((f) => `${f.line}:${f.rule}`), [
    '2:type-escape',
    '3:type-escape',
    '4:type-escape',
  ]);

  const svelteTs = checkFile(makeFile('src/Page.svelte', [
    '<script lang="ts">',
    '  let b: any = null',
    '</script>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(svelteTs.map((f) => `${f.line}:${f.rule}`), ['2:type-escape']);

  const plainJs = checkFile(makeFile('src/Plain.vue', [
    '<script>',
    'const label = "x: any";',
    'const b = { type: "any" };',
    '// not a ts file: any',
    '</script>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(plainJs.filter((f) => f.rule === 'type-escape'), []);
});

test('reads Astro frontmatter, script, style and page comments (#393)', () => {
  const frontmatter = checkFile(makeFile('src/Card.astro', [
    '---',
    '// ... existing code ...',
    'const user: any = await load();',
    '---',
    '<h1>{user.name}</h1>',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(frontmatter.map((f) => `${f.line}:${f.rule}`), ['2:placeholder-code', '3:type-escape']);

  const blocks = checkFile(makeFile('src/Card.astro', [
    '<script>',
    'const b: any = null;',
    '</script>',
    '<style>',
    '/* ... existing styles ... */',
    '</style>',
    '<!-- ... existing code ... -->',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(blocks.map((f) => `${f.line}:${f.rule}`), ['2:type-escape', '5:placeholder-code', '7:placeholder-code']);

  const later = checkFile(makeFile('src/Card.astro', [
    '---',
    'const user = await load();',
    '---',
    '<h1>{user.name}</h1>',
    '---',
    'const x: any = 1;',
  ].join('\n')), ALL_ENABLED);
  assert.deepEqual(later, []);
});

test('reads every markup comment but not comments inside an attribute (#485)', () => {
  const lines = [
    '<p>a</p><!-- Let me 1 -->',
    '<div><!-- Let me 2 --></div>',
    '<!-- ok --> <!-- Let me 3 -->',
    ' <!-- Let me 4 -->',
    '  <Foo/><!-- Let me 5 -->',
    '<p title=" <!-- Let me not -->">x</p>',
    '<p title=" <!-- Let me not -->">x</p><!-- ordinary -->',
    '<div><!--',
    'Let me 6',
    '--><!-- Let me 7 -->',
  ];
  for (const extension of ['html', 'vue', 'svelte']) {
    const findings = checkFile(makeFile(`test.${extension}`, lines.join('\n')), ALL_ENABLED);
    assert.deepEqual(findings.map((f) => `${f.line}:${f.rule}`), [1, 2, 3, 4, 5, 9, 10].map((n) => `${n}:narration-comment`));
  }
});

test('HTML quote and comment context does not hide later script and style sections', () => {
  const lines = [
    '<p title="<!--">x</p>',
    '<script>',
    'console.log("debug",a)',
    '</script>',
    '<style>',
    '/* TODO: implement */',
    '</style>',
    '<p title="',
    ' <!-- Let me not -->',
    '"><!-- Let me yes --></p>',
    '<!--',
    '',
    'Let me 1',
    '--><!-- Let me 2 -->',
    '<p>1 < 2 and 3 > 2</p><!-- Let me yes -->',
  ];
  const findings = checkFile(makeFile('a.html', lines.join('\n')), ALL_ENABLED);
  assert.deepEqual(findings.map((f) => `${f.line}:${f.rule}`), [
    '3:debug-leftover', '6:placeholder-code', '10:narration-comment',
    '13:narration-comment', '14:narration-comment', '15:narration-comment',
  ]);
});

test('a script tag in an HTML comment opens no section, and a later one on the line does', () => {
  const lines = ['<!-- <script> --><script>', 'console.log("debug", a)', '</script>', '<!-- <script>', '--> <p>', 'console.log("debug", a)'];
  const findings = checkFile(makeFile('a.html', lines.join('\n')), ALL_ENABLED);
  assert.deepEqual(findings.filter((f) => f.rule === 'debug-leftover').map((f) => f.line), [2]);
});

test('a <!-- in a script string or an expression does not hide the comments below it', () => {
  const texts = [
    "<script>const a = '<!--';</script>", "<style>a::after{content:'<!--'}</style>",
    "<p>{{ '<!--' }}</p>", '<b on:click={() => go()} title="<!--">x</b>',
  ];
  for (const text of texts) {
    const lines = [text, '<!-- Let me check -->', '<script>', 'console.log("debug", a)', '</script>'];
    const findings = checkFile(makeFile('a.svelte', lines.join('\n')), ALL_ENABLED);
    assert.deepEqual(findings.map((f) => `${f.line}:${f.rule}`), ['2:narration-comment', '4:debug-leftover'], text);
  }
  assert.deepEqual(checkFile(makeFile('a.svelte', '<b on:click={() => go()} title="<!-- Let me check -->">x</b>'), ALL_ENABLED), []);
});

test('Astro frontmatter is one block, and a self-closing tag opens none (#393)', () => {
  const found = (texts) => checkFile({ path: 'src/A.astro', lines: texts.map((text, index) => ({ number: index + 1, text })) }, ALL_ENABLED)
    .map((finding) => `${finding.line} ${finding.rule}`);
  assert.deepEqual(found(['---', 'const s = `', '// TODO: implement', '`;', '// TODO: implement', '---']), ['5 placeholder-code']);
  assert.deepEqual(found(['<script src="/x.js" />', '<style is:global />', '<p>// TODO: implement</p>']), []);
  assert.deepEqual(found(['---', "const key = process.env.API_KEY || 'dev-secret';", '---']), ['2 secret-fallback']);
});

test('reads a long line of script tags quickly', () => {
  const start = performance.now();
  checkFile(makeFile('a.html', '<script></script><!-- a -->'.repeat(6000)), ALL_ENABLED);
  assert.ok(performance.now() - start < 1500);
});
