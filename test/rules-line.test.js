import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES } from '../src/rules.js';
import { checkFile } from '../src/check.js';

const EM_DASH = String.fromCharCode(0x2014);
const DEFAULT_RULES = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));
const ALL_RULES = new Set(RULES.map((rule) => rule.id));

function ruleIds(path, lines, enabled = ALL_RULES) {
  const file = { path, lines: lines.map((text, index) => ({ number: index + 1, text })) };
  return checkFile(file, enabled).map((finding) => finding.rule);
}

function assertFlags(rule, path, line) {
  assert.ok(ruleIds(path, [line]).includes(rule), `expected ${rule} on: ${line}`);
}

function assertClean(rule, path, line) {
  assert.ok(!ruleIds(path, [line]).includes(rule), `did not expect ${rule} on: ${line}`);
}

describe('placeholder-code', () => {
  test('flags pasted placeholders', () => {
    assertFlags('placeholder-code', 'a.js', '// ... existing code ...');
    assertFlags('placeholder-code', 'a.js', '  // ... rest of the code');
    assertFlags('placeholder-code', 'a.ts', '// TODO: implement');
    assertFlags('placeholder-code', 'a.js', '// your code here');
    assertFlags('placeholder-code', 'a.py', '# implementation goes here');
    // A pointer write starts with *, but it is code, not a block comment line (#34).
    assertFlags('placeholder-code', 'a.go', '*out = 0 // TODO: implement');
    assertFlags('placeholder-code', 'a.c', '\t*out = 0; // TODO: implement');
    for (const path of ['a.proto', 'a.prisma', 'a.bicep']) {
      assertFlags('placeholder-code', path, '// your code here');
    }
    for (const path of ['a.graphql', 'a.gql', 'a.hcl', 'a.cmake', 'CMakeLists.txt']) {
      assertFlags('placeholder-code', path, '# your code here');
    }
    assertFlags('placeholder-code', 'a.hcl', '// your code here');
    for (const path of ['a.fs', 'a.fsx', 'a.fsi', 'a.glsl', 'a.hlsl']) {
      assertFlags('placeholder-code', path, '// your code here');
    }
    for (const path of ['a.nim', 'a.cr', 'a.gd', 'a.fish']) {
      assertFlags('placeholder-code', path, '# your code here');
    }
  });
  test('new hash comment languages keep multiline string contents separate', () => {
    for (const [path, quote, declaration] of [
      ['a.nim', '"""', 'let message = '],
      ['a.gd', '"""', 'var message = '],
      ['a.gd', String.fromCharCode(39).repeat(3), 'var message = '],
    ]) {
      const text = [declaration + quote, '# your code here', quote, '# your code here'];
      const file = { path, lines: text.map((text, i) => ({ number: i + 1, text })) };
      assert.deepEqual(checkFile(file, new Set(['placeholder-code'])).map(f => f.line), [4]);
    }
  });
  test('flags other wordings of the same leftover (#36)', () => {
    assertFlags('placeholder-code', 'a.js', '// ... (rest of the code remains the same)');
    assertFlags('placeholder-code', 'a.js', '// Rest of the code remains unchanged');
    assertFlags('placeholder-code', 'a.js', '// [existing code]');
    assertFlags('placeholder-code', 'a.js', '// ... keep the rest as is');
    assertFlags('placeholder-code', 'a.py', '# rest of the file stays the same');
    assertFlags('placeholder-code', 'a.ts', '// The rest of the component is unchanged.');
    assertFlags('placeholder-code', 'a.js', '// [... existing code ...]');
    assertFlags('placeholder-code', 'a.js', '// (previous code)');
  });
  test('flags omissions and short references to missing code (#404)', () => {
    assertFlags('placeholder-code', 'a.js', '// Error handling omitted for brevity');
    assertFlags('placeholder-code', 'a.js', '// ... (imports omitted for brevity)');
    assertFlags('placeholder-code', 'a.js', '// (code unchanged)');
    assertFlags('placeholder-code', 'a.js', '// ... code unchanged ...');
    assertFlags('placeholder-code', 'a.js', '// ... (code unchanged)');
    assertFlags('placeholder-code', 'a.js', '// implementation same as above');
    assertFlags('placeholder-code', 'a.js', '// ... same as before ...');
    assertFlags('placeholder-code', 'a.py', '# logic remains the same');
    assertFlags('placeholder-code', 'a.ts', '/* validation elided for clarity */');
    assertClean('placeholder-code', 'a.js', '// The order is the same as before the sort');
    assertClean('placeholder-code', 'a.js', '// logic unchanged after renaming this variable');
    assertClean('placeholder-code', 'a.js', '// same as before');
  });
  test('leaves abbreviated sample code in documentation alone', () => {
    assertClean('placeholder-code', 'a.rs', '/// Error handling omitted for brevity');
    assertClean('placeholder-code', 'a.rs', '///- Payload omitted for brevity');
    assertClean('placeholder-code', 'a.rs', '//! Payload omitted for brevity');
    assertClean('placeholder-code', 'a.rs', '/*! Payload omitted for brevity */');
    const inline = ['int x; /**', ' * code unchanged', ' */'];
    assert.deepEqual(ruleIds('a.cpp', inline, new Set(['placeholder-code'])), []);
    const text = ['var q = @"', '  src /** x', '";', '// code unchanged'];
    assert.deepEqual(ruleIds('a.cs', text, new Set(['placeholder-code'])), ['placeholder-code']);
    assertClean('placeholder-code', 'a.ts', '/** (code unchanged) */');
    assertClean('placeholder-code', 'a.ts', 'const a = 1; /** imports omitted for brevity */');
    assertFlags('placeholder-code', 'a.ts', 'const a = "///"; // imports omitted for brevity');
    const lines = ['/**', ' * imports omitted for brevity', ' */', '/*', ' * code unchanged', ' */'];
    const file = { path: 'a.ts', lines: lines.map((text, i) => ({ number: i + 1, text })) };
    assert.deepEqual(checkFile(file, new Set(['placeholder-code'])).map((finding) => finding.line), [5]);
    assertFlags('placeholder-code', 'a.rs', '/// your code here');
  });
  test('leaves normal comments alone', () => {
    assertClean('placeholder-code', 'a.js', '// TODO: cache this');
    assertClean('placeholder-code', 'a.js', '// TODO: implement pagination');
    assertClean('placeholder-code', 'a.js', 'const rest = code.slice(1)');
    assertClean('placeholder-code', 'a.js', '// rest of the list is sorted below');
    assertClean('placeholder-code', 'a.js', '// The rest of the code runs after login.');
    assertClean('placeholder-code', 'a.js', '// ... other props are passed through');
    assertClean('placeholder-code', 'a.js', '// ... existing users are migrated later');
    assertClean('placeholder-code', 'a.js', '// ... previous value is kept');
    assertClean('placeholder-code', 'a.js', '// ... existing code paths are kept for old clients');
    assertFlags('placeholder-code', 'a.js', '// ... other methods');
    for (const stub of ['unchanged ...', '(unchanged)', 'existing code here', 'existing code remains the same', 'existing code, unchanged',
      'other methods remain unchanged', 'existing user code ...', 'other fields and methods ...']) {
      assertFlags('placeholder-code', 'a.js', `// ... ${stub}`);
    }
    assertFlags('placeholder-code', 'a.js', '// ... (rest of the code)');
    assertClean('placeholder-code', 'a.js', '// keep the rest of the queue as is for retries');
    assertClean('placeholder-code', 'a.js', '// [existing users] are migrated in step 2');
    assertClean('placeholder-code', 'a.js', '// Rest of the request stays the same size, see #12');
  });
  test('flags Kotlin TODO() and C# NotImplementedException stubs (#188)', () => {
    assertFlags('placeholder-code', 'src/Cart.kt', 'override fun load(): Cart = TODO("Not yet implemented")');
    assertFlags('placeholder-code', 'src/Cart.kt', '    TODO()');
    assertFlags('placeholder-code', 'build.gradle.kts', 'task("deploy") { TODO("wire up") }');
    assertFlags('placeholder-code', 'src/Cart.cs', '    throw new NotImplementedException();');
    assertFlags('placeholder-code', 'src/Cart.cs', 'public Cart Load() => throw new System.NotImplementedException("later");');
    assertFlags('placeholder-code', 'src/Cart.cs', 'throw new global::System.NotImplementedException();');
  });
  test('leaves comments, strings, other languages and test fakes alone for stubs (#188)', () => {
    assertClean('placeholder-code', 'src/Cart.kt', '// TODO(luan): make this configurable');
    assertClean('placeholder-code', 'src/Cart.kt', 'val msg = "TODO()"');
    assertClean('placeholder-code', 'src/Cart.kt', 'val x = 1 /* TODO() */');
    assertClean('placeholder-code', 'src/Cart.kt', 'val x = 1 // TODO(luan): revisit');
    assertClean('placeholder-code', 'src/Cart.kt', 'fun TODO(): Nothing = error("nope")');
    assertClean('placeholder-code', 'src/Cart.kt', 'helper.TODO()');
    assertClean('placeholder-code', 'src/Cart.cs', '// throw new NotImplementedException();');
    assertClean('placeholder-code', 'src/Cart.cs', 'var msg = "throw new NotImplementedException();";');
    assertClean('placeholder-code', 'src/Cart.java', 'throw new NotImplementedException();');
    assertClean('placeholder-code', 'src/Cart.js', 'TODO()');
    assertClean('placeholder-code', 'test/CartTests.cs', 'throw new NotImplementedException();');
    assertClean('placeholder-code', 'test/CartTest.kt', 'override fun load(): Cart = TODO()');
    assertClean('placeholder-code', 'src/CartTest.kt', 'override fun load(): Cart = TODO()');
    assertClean('placeholder-code', 'src/CartTests.cs', 'throw new NotImplementedException();');
    assertClean('placeholder-code', 'Cart.Tests/Fake.cs', 'throw new NotImplementedException();');
    assertClean('placeholder-code', 'src/commonTest/kotlin/Fake.kt', 'override fun load(): Cart = TODO()');
  });
  test('flags Go panic("implement me") stubs (#652)', () => {
    assertFlags('placeholder-code', 'src/store.go', '\tpanic("implement me")');
    assertFlags('placeholder-code', 'src/store.go', 'panic("TODO: implement")');
    assertFlags('placeholder-code', 'src/store.go', 'panic("Implement Me")');
    assertFlags('placeholder-code', 'src/store.go', 'panic(`implement me`)');
    assertFlags('placeholder-code', 'src/store.go', 'if ready { panic("implement me") }');
  });
  test('leaves deliberate Go panics, comments, strings and tests alone (#652)', () => {
    assertClean('placeholder-code', 'src/store.go', 'panic("unimplemented")');
    assertClean('placeholder-code', 'src/store.go', 'panic("not implemented")');
    assertClean('placeholder-code', 'src/store.go', 'panic("implement me later")');
    assertClean('placeholder-code', 'src/store.go', '// panic("implement me")');
    assertClean('placeholder-code', 'src/store.go', 'ready := true // panic("implement me")');
    assertClean('placeholder-code', 'src/store.go', 'msg := "panic(\\"implement me\\")"');
    assertClean('placeholder-code', 'src/store.go', 'msg := `panic("implement me")`');
    assertClean('placeholder-code', 'src/store.go', 'helper.panic("implement me")');
    assertClean('placeholder-code', 'src/store_test.go', 'panic("implement me")');
  });
  test('leaves Kotlin declarations and annotations named TODO alone (#188)', () => {
    assertClean('placeholder-code', 'src/Marker.kt', 'class TODO(val x: Int)');
    assertClean('placeholder-code', 'src/Marker.kt', 'annotation class TODO(val reason: String)');
    assertClean('placeholder-code', 'src/Marker.kt', '@TODO("x") class Z');
  });
});

describe('edit-marker', () => {
  test('flags edit blocks and conflict markers in code files', () => {
    for (const line of [
      '<<<<<<< SEARCH',
      '>>>>>>> REPLACE',
      '<<<<<<< HEAD',
      '*** Begin Patch',
      '*** End Patch',
      '*** Update File: src/b.py',
      '*** Add File: src/c.py',
      '*** Delete File: src/d.py',
    ]) {
      assertFlags('edit-marker', 'src/a.py', line);
    }
  });

  test('leaves separators, prose, indented markers, tests, fixtures and Markdown alone', () => {
    for (const line of ['=======', 'a <<<<<<< b', '  <<<<<<< SEARCH', '<<<<<<<< SEARCH', '*** Begin Patchwork']) {
      assertClean('edit-marker', 'src/a.py', line);
    }
    assertClean('edit-marker', 'test/a.py', '<<<<<<< SEARCH');
    assertClean('edit-marker', 'test/fixtures/a.py', '<<<<<<< SEARCH');
    assertClean('edit-marker', 'README.md', '<<<<<<< SEARCH');
    assertClean('edit-marker', 'src/a.html', '<<<<<<< SEARCH');
    assertClean('edit-marker', 'src/a.vue', '<<<<<<< SEARCH');
  });
});

describe('chat-citation', () => {
  test('flags chat citation markers in code, Markdown and text files', () => {
    for (const line of [
      'Node 20 is supported :contentReference[oaicite:2]{index=2}.',
      '// Retries are capped at 5 【4†source】',
      '# see turn0search3',
      'see turn1view0 and turn2file1',
      'Node 20 is supported citeturn0search1.',
      'see fileciteturn1view0 and navlistturn2file1',
      'Two sources in one marker citeturn0search1turn0search2.',
      'oaicite',
    ]) {
      assertFlags('chat-citation', 'src/a.js', line);
      assertFlags('chat-citation', 'README.md', line);
      assertFlags('chat-citation', 'notes.txt', line);
    }
  });

  test('leaves ordinary words, tests, fixtures and HTML page text alone', () => {
    for (const line of ['turn2', 'return0', 'return0news1', 'reciteturn0search1', 'turn0search']) {
      assertClean('chat-citation', 'src/a.js', line);
    }
    assertClean('chat-citation', 'test/a.js', ':contentReference[oaicite:2]');
    assertClean('chat-citation', 'test/fixtures/a.js', ':contentReference[oaicite:2]');
    assertClean('chat-citation', 'src/a.html', ':contentReference[oaicite:2]');
    assertClean('chat-citation', 'src/a.vue', ':contentReference[oaicite:2]');
  });
});

describe('sandbox-path', () => {
  test('flags sandbox links and quoted sandbox paths in code, Markdown and text files', () => {
    for (const line of [
      'Download the [report](sandbox:/mnt/data/report.csv).',
      'sandbox:/mnt/user-data/outputs/chart.png',
      'sandbox:///mnt/data/report.csv',
      "df.to_csv('/mnt/data/report.csv')",
      'df.to_csv("/mnt/data/report.csv")',
      'const path = `/mnt/data/${name}.csv`;',
      "f'/mnt/data/{name}.csv'",
      'r"/mnt/data/report.csv"',
      "os.path.join('/mnt/data/', filename)",
      "out = '/mnt/user-data/outputs/summary.pdf'",
      'out = "/mnt/user-data/outputs/"',
      '"""/mnt/data/report.csv"""',
      'See `/mnt/data/report.csv` for details.',
      "# Don't read '/mnt/data/report.csv' in production",
      `exec("cat '/mnt/data/report.csv'")`,
    ]) {
      assertFlags('sandbox-path', 'src/a.py', line);
      assertFlags('sandbox-path', 'README.md', line);
      assertFlags('sandbox-path', 'notes.txt', line);
    }
    assert.deepEqual(ruleIds('README.md', ['Download the [report](sandbox:/mnt/data/report.csv).'], DEFAULT_RULES), ['sandbox-path']);
    assert.deepEqual(ruleIds('a.py', ["df.to_csv('/mnt/data/report.csv')"], DEFAULT_RULES), ['sandbox-path']);
    assert.deepEqual(ruleIds('a.html', ['<!-- sandbox:/mnt/data/report.csv -->'], DEFAULT_RULES), ['sandbox-path']);
    assert.deepEqual(ruleIds('a.vue', ['<script>', "const p = '/mnt/data/report.csv';", '</script>'], DEFAULT_RULES), ['sandbox-path']);
  });

  test('does not flag other /mnt paths, the word sandbox, unquoted paths, tests, fixtures or HTML page text', () => {
    for (const line of [
      "df.to_csv('/mnt/nfs/report.csv')",
      "df.to_csv('/mnt/data_backup/report.csv')",
      "df.to_csv('/mnt/data')",
      "df.to_csv('/mnt/user-data/uploads/report.csv')",
      "df.to_csv('/mnt/user-data/outputs')",
      "const p = '/var/mnt/data/report.csv';",
      "const url = 'https://example.com/mnt/data/report.csv';",
      'A container sandbox: see the docs.',
      'mysandbox:/mnt/data/report.csv',
      'sandbox:/tmp/report.csv',
      'sandbox: /mnt/data/report.csv',
      'Mount the drive at /mnt/data/ on the host.',
      'cp "$ROOT"/mnt/data/report.csv "$DEST"',
      "cp '$ROOT'/mnt/data/report.csv '$DEST'",
      'msg = "See /mnt/data/report.csv for details"',
      '- "/mnt/data/pg:/var/lib/postgresql/data"',
    ]) {
      assertClean('sandbox-path', 'src/a.py', line);
      assertClean('sandbox-path', 'README.md', line);
    }
    assertClean('sandbox-path', 'test/a.py', "df.to_csv('/mnt/data/report.csv')");
    assertClean('sandbox-path', 'src/a.test.js', 'Download the [report](sandbox:/mnt/data/report.csv).');
    assertClean('sandbox-path', 'test/fixtures/a.py', "df.to_csv('/mnt/data/report.csv')");
    assertClean('sandbox-path', 'fixtures/report.md', 'Download the [report](sandbox:/mnt/data/report.csv).');
    assertClean('sandbox-path', 'src/a.html', '<a href="sandbox:/mnt/data/report.csv">report</a>');
    assertClean('sandbox-path', 'src/a.vue', '<a href="sandbox:/mnt/data/report.csv">report</a>');
  });
});

describe('focused-test', () => {
  test('flags the { only: true } option on JS/TS and Deno test calls (#766)', () => {
    for (const [path, line] of [
      ['a.test.js', "test('adds', { only: true }, () => {});"],
      ['a.test.ts', "it('adds', { only: true }, () => {});"],
      ['a.test.ts', "describe('math', { only: true }, () => {});"],
      ['a.test.ts', "suite('math', { only: true }, () => {});"],
      ['cart.test.ts', "Deno.test({ name: 'adds', only: true, fn() {} });"],
      ['a.test.js', "test('adds', { skip: true, only: true }, () => {});"],
      ['cart.test.ts', "Deno.test('adds', { only: true }, () => {});"],
      ['a.test.js', 'test(`adds`, { only: true }, () => {});'],
      ['a.test.js', 'test(name, { only: true }, () => {});'],
    ]) {
      assertFlags('focused-test', path, line);
    }
    for (const line of [
      "test('adds', () => { const opt = { only: true }; });",
      "test('adds', function () { const opt = { only: true }; });",
      "test('adds', { only: false }, () => {});",
      "otherFn({ only: true });",
      "menu.test('adds', { only: true });",
      "test('adds', () => run({ only: true }));",
      "Deno.test({ name: 'adds', fn() { const opt = { only: true }; } });",
    ]) {
      assertClean('focused-test', 'a.test.ts', line);
    }
  });
  test('flags focused RSpec blocks and metadata', () => {
    for (const line of [
      "fit 'adds an item' do", '  fdescribe Cart do', "fcontext('empty') {", 'fspecify do', 'fexample { add }',
      "it 'adds an item', :focus do", "it 'adds an item', focus: true do", 'describe(Cart, :focus) do',
      'RSpec.describe Cart, :focus do', 'RSpec.describe Cart, type: :model, focus: true do', 'RSpec.fdescribe Cart do',
      "it 'adds an item', :focus => true do",
      'context :empty, focus: true, slow: true do', 'specify(:focus) { add }', 'example :focus do',
    ]) {
      assertFlags('focused-test', 'cart_spec.rb', line);
    }
  });

  test('leaves RSpec configuration, strings and unrelated calls alone', () => {
    for (const line of [
      'config.filter_run_when_matching :focus', "it 'sets focus: true' do", "it 'adds', focus: false do", "it 'adds', :focus => false do", 'RSpec.describe Cart do',
      'context = create(:lens, focus: true)', 'example = Camera.new(mode: 1, focus: true)', 'fit = points.map { |point| point.x }',
      'it :focused do', "it 'adds' do # :focus", 'fit = 1', 'fit(data)', 'profit do', 'fit_model do',
      "describe Cart do # focus: true", 'it { expect(button).to have_css("input:focus") }',
    ]) {
      assertClean('focused-test', 'spec/spec_helper.rb', line);
    }
    assert.deepEqual(ruleIds('cart_spec.rb', ['=begin', 'fit do', '=end', 'fit do']), ['focused-test']);
    assertClean('focused-test', 'cart.rb', 'fdescribe Cart do');
    assertClean('focused-test', 'spec/fixtures/cart.rb', 'fdescribe Cart do');
    assert.deepEqual(ruleIds('cart_spec.rb', ['text = <<~DOC', '  fdescribe Cart do', 'DOC']), []);
  });

  test('flags Ginkgo focus calls only in Go test files', () => {
    for (const name of ['FIt', 'FDescribe', 'FContext', 'FWhen', 'FSpecify', 'FEntry', 'FDescribeTable']) {
      assertFlags('focused-test', 'cart_test.go', name + '("adds an item", func() {');
    }
    assertFlags('focused-test', 'cart_test.go', 'var _ = FDescribe("Cart", func() {');
    assertFlags('focused-test', 'cart_test.go', 'ginkgo.FIt("adds", add)');
    assertClean('focused-test', 'test/cart.go', 'FIt("adds", add)');
    assertClean('focused-test', 'testdata/cart_test.go', 'FIt("adds", add)');
  });

  test('skips Go identifiers, declarations, strings and comments', () => {
    for (const line of ['ctx := FContext(t)', 'Fitness()', 'myFIt()', 'func FIt() {}', '// FIt(', 's := "FIt("', '/* FIt( */']) {
      assertClean('focused-test', 'cart_test.go', line);
    }
    assert.deepEqual(ruleIds('cart_test.go', ['s := `', 'FIt(', '`', '/*', 'FIt(', '*/ FIt("adds", add)']), ['focused-test']);
  });

  test('flags each focused JavaScript and TypeScript call once in test files', () => {
    for (const callee of ['describe.only', 'it.only', 'test.only', 'context.only', 'suite.only',
      'test.describe.only', 'fit', 'fdescribe']) {
      const line = `${callee}('cart', checkCart);`;
      for (const path of ['test/cart.js', 'cart.spec.ts']) {
        assert.deepEqual(ruleIds(path, [line], DEFAULT_RULES), ['focused-test']);
      }
      assertClean('focused-test', 'src/cart.js', line);
      assertClean('focused-test', 'test/cart.py', line);
    }
    assertFlags('focused-test', 'cart.test.ts', "test . describe . only ('cart', checkCart);");
    assertFlags('focused-test', 'cart.test.ts', "/* cart */ it.only('cart', checkCart);");
    assert.deepEqual(ruleIds('cart.test.js', ['/*', "*/ fit('cart', checkCart);"]), ['focused-test']);
  });

  test('skips fixture folders for focused-test and placeholder-test (#306)', () => {
    const focused = "it.only('adds', () => { expect(add(1, 2)).toBe(3); });";
    const placeholder = 'expect(true).toBe(true);';
    for (const path of [
      'test/fixtures/focused.js',
      'tests/fixtures/empty.js',
      'testdata/focused.js',
      'test/testdata/focused.js',
      '__fixtures__/focused.js',
      'test/__fixtures__/focused.js',
    ]) {
      assertClean('focused-test', path, focused);
      assertClean('placeholder-test', path, placeholder);
    }
    assertClean('placeholder-test', 'test/fixtures/test_empty.py', 'assert True');
    assertFlags('focused-test', 'test/focused.test.js', focused);
    assertFlags('placeholder-test', 'test/focused.test.js', placeholder);
    assertFlags('focused-test', 'examples/cart.test.js', focused);
    assertFlags('focused-test', 'demo/cart.test.js', focused);
  });

  test('flags focus modifiers such as only.each and concurrent.only', () => {
    for (const line of [
      "it.only.each([[1]])('cart %i', checkCart);",
      "describe.only.each([[1]])('cart %i', checkCart);",
      "test.only.each([[1]])('cart %i', checkCart);",
      "test.concurrent.only('cart', checkCart);",
      "it.concurrent.only.each([[1]])('cart %i', checkCart);",
      "test.describe.serial.only('cart', checkCart);",
    ]) {
      assertFlags('focused-test', 'cart.test.js', line);
    }
    assertClean('focused-test', 'cart.test.js', "it.each([[1]])('cart %i', checkCart);");
  });

  test('leaves a bare fit() under test alone, and keeps Jasmine fit and fdescribe (#185)', () => {
    for (const line of [
      'const scale = fit({ width: 10 }, box);',
      'expect(fit(box)).toEqual(box);',
      'const result = await fit(box);',
      'return fit(box).then(done);',
      'const placed = ready ? fit(a) : fit(b);',
    ]) {
      assertClean('focused-test', 'cart.test.js', line);
    }
    assertFlags('focused-test', 'cart.test.js', "describe('cart', () => { fit('empties', checkCart); });");
    assertFlags('focused-test', 'cart.test.js', 'fit(');
    assertFlags('focused-test', 'cart.test.js', 'fdescribe(`cart`, checkCart);');
  });

  test('ignores text in JavaScript strings continued onto the next line', () => {
    const lines = ['const message = "see \\', 'it.only() in Mocha";'];
    assert.deepEqual(ruleIds('cart.test.js', lines), []);
  });

  test('ignores a focused call shown as JSX text', () => {
    // The backticks and the call are rendered text, not executable code (codex P2 on #184).
    assertClean('focused-test', 'cart.test.tsx', 'render(<p>Use `test.only(name, fn)` to focus a test</p>);');
    assertClean('focused-test', 'cart.test.jsx', 'render(<p>Use `it.only(name, fn)` to focus a test</p>);');
    assertFlags('focused-test', 'cart.test.tsx', 'render(<p>{test.only(name, fn)}</p>);');
    assertFlags('focused-test', 'cart.test.tsx', 'render(<p>{value /* } */ + test.only(name, fn)}</p>);');
    assertFlags('focused-test', 'cart.test.tsx', 'const define = <T,>(x: T) => test.only("name", fn);');
  assertFlags('focused-test', 'cart.test.tsx', 'type Identity = <T>(x: T) => T; test.only("name", fn);');
    assertFlags('focused-test', 'cart.test.jsx', 'const A = <p>{`outer ${`inner } text`} tail` + test.only("name", fn)}</p>;');
    assertFlags('focused-test', 'cart.test.jsx', "render(<p>{fdescribe('suite', fn)}</p>);");
  });

  test('ignores skipped tests, other methods, strings and comments', () => {
    for (const line of [
      "xit('cart', checkCart);",
      "it.skip('cart', checkCart);",
      "it.todo('cart');",
      'fit() {',
      'class Model { fit(x = initial()) { return x; } }',
      'model.fit(x);',
      'model . fit(x);',
      'model?.fit(x);',
      'model.test.describe.only(x);',
      'const message = "use it.only() like Mocha";',
      'const pattern = /test.only(x)/;',
      '// describe.only(x);',
      'cart();/* fit(x); */ release();',
      'cart();// fdescribe(x);',
    ]) {
      assertClean('focused-test', 'cart.test.js', line);
    }
  });
});

describe('debug-leftover', () => {
  test('recognizes Ruby debug calls in task, dependency and Rack files', () => {
    for (const path of ['tasks/build.rake', 'pkg/Rakefile', 'Gemfile', 'pkg.gemspec', 'config.ru']) {
      assertFlags('debug-leftover', path, 'binding.pry # inspect');
      assertClean('debug-leftover', path, 'work # binding.pry');
      assertClean('debug-leftover', path, 'puts "binding.pry"');
    }
  });
  test('recognizes PHP debug calls in phtml templates', () => {
    assertFlags('debug-leftover', 'views/item.phtml', '<?php var_dump($item); ?>');
    assertClean('debug-leftover', 'views/item.phtml', '<?php $name = "var_dump($item)"; ?>');
  });
  test('leaves example files alone, because an example prints to show its output', () => {
    for (const path of ['examples/basic/index.js', 'demo/app.js', 'fixtures/config.js', 'samples/a.js']) {
      assertClean('debug-leftover', path, "console.log('here');");
    }
    assertFlags('debug-leftover', 'src/app.js', "console.log('here');");
    assertFlags('debug-leftover', 'src/examples-list.js', "console.log('here');");
  });
  test('flags debug output', () => {
    assertFlags('debug-leftover', 'a.js', '  debugger;');
    assertFlags('debug-leftover', 'a.py', 'breakpoint()');
    assertFlags('debug-leftover', 'a.py', 'import pdb; pdb.set_trace()');
    assertFlags('debug-leftover', 'a.js', 'console.debug(x)');
    assertFlags('debug-leftover', 'a.js', "console.log('user:', user)");
    assertFlags('debug-leftover', 'a.js', 'console.log("debug", x)');
    assertFlags('debug-leftover', 'a.js', "console.log('here')");
    assertFlags('debug-leftover', 'a.py', 'print(f"{user=}")');
    assertFlags('debug-leftover', 'a.py', 'print("here")');
    assertFlags('debug-leftover', 'a.py', 'print("debug:", user)');
  });
  test('ignores breakpoint and console.debug in strings, comments and method names (#466)', () => {
    assertClean('debug-leftover', 'a.py', 'HELP = "Call breakpoint() to stop here."');
    assertClean('debug-leftover', 'a.py', 'run()  # you can add breakpoint() here');
    assertClean('debug-leftover', 'a.py', 'def breakpoint():');
    assertClean('debug-leftover', 'a.py', 'def breakpoint() -> None:');
    assertClean('debug-leftover', 'a.py', 'obj.breakpoint()');
    assertClean('debug-leftover', 'a.js', 'editor.breakpoint();');
    assertClean('debug-leftover', 'a.js', 'const hint = "use console.debug( for details";');
    assertClean('debug-leftover', 'a.js', 'run(); // console.debug(state) is too noisy');
    assertFlags('debug-leftover', 'a.py', 'breakpoint()');
    assertFlags('debug-leftover', 'a.py', 'if ready: breakpoint()');
    assertFlags('debug-leftover', 'a.py', 'pdb.set_trace()');
    assertFlags('debug-leftover', 'a.js', 'console.debug(x)');
    assertFlags('debug-leftover', 'a.js', 'window.console.debug(x)');
  });
  test('ignores multiline string contents but catches following debug calls', () => {
    for (const [path, text] of [
      ['a.js', ['const tip = `', 'console.debug(state)', '`;', 'console.debug(state)', 'const value = `${console.debug(state)}`;']],
      ['a.py', ['tip = """', 'breakpoint()', '"""', 'breakpoint()', 'value = 1 # breakpoint()']],
    ]) {
      const lines = text.map((text, i) => ({ number: i + 1, text }));
      const expected = path.endsWith('.js') ? [4, 5] : [4];
      assert.deepEqual(checkFile({ path, lines }, new Set(['debug-leftover'])).map(f => f.line), expected);
    }
  });
  test('flags language-specific debugging calls only in their own files', () => {
    const cases = {
      py: ['print(f"{user=}")', 'import ipdb; ipdb.set_trace()', 'import pudb; pudb.set_trace()'],
      rs: ['let item = dbg!(value);'],
      rb: ['binding.pry', 'binding.irb', 'binding.break', 'binding.b', 'byebug'],
      php: ['var_dump($value);', 'dd($value);', 'dump($value);'],
    };
    for (const [extension, lines] of Object.entries(cases)) {
      for (const line of lines) {
        assertFlags('debug-leftover', 'a.' + extension, line);
        for (const other of ['js', 'py', 'rs', 'rb', 'php'].filter((ext) => ext !== extension)) {
          assertClean('debug-leftover', 'a.' + other, line);
        }
      }
    }
    // Ruby and PHP also have print, so only JavaScript and Rust skip these.
    for (const line of ['print("here")', 'print("debug:", user)']) {
      assertFlags('debug-leftover', 'a.py', line);
      assertFlags('debug-leftover', 'a.rb', line);
      assertFlags('debug-leftover', 'a.php', line);
      assertClean('debug-leftover', 'a.js', line);
      assertClean('debug-leftover', 'a.rs', line);
    }
    assertClean('debug-leftover', 'a.php', '$cache->dump($key);');
    assertClean('debug-leftover', 'a.php', 'function dump($value) {');
    assertClean('debug-leftover', 'a.rb', "require 'byebug'");
    assertClean('debug-leftover', 'a.php', 'echo "dd($value)";');
    assertClean('debug-leftover', 'a.rs', 'let size = 1; // dbg!(size)');
    assertClean('debug-leftover', 'a.rb', 'process(item) # binding.irb');
  });
  test('recognizes Python breakpoints in code, including after a quoted hash (#488)', () => {
    assertFlags('debug-leftover', 'a.py', 'label = "#"; ipdb.set_trace() # inspect');
    assertFlags('debug-leftover', 'a.py', 'pudb.set_trace()');
    assertFlags('debug-leftover', 'a.py', 'import ipdb; ipdb.set_trace(context=5)');
    assertFlags('debug-leftover', 'a.py', 'pudb.set_trace(paused=False)');
    for (const call of ['ipdb.set_trace()', 'pudb.set_trace()']) {
      assertClean('debug-leftover', 'a.py', 'run() # ' + call);
      assertClean('debug-leftover', 'a.py', 'label = "' + call + '"');
    }
    assertClean('debug-leftover', 'a.py', 'myipdb.set_trace()');
  });
  test('recognizes Ruby debug gem calls without matching longer names (#488)', () => {
    assertFlags('debug-leftover', 'a.rb', 'binding.break if failed');
    assertFlags('debug-leftover', 'a.rb', 'save; binding.b # inspect');
    assertFlags('debug-leftover', 'a.rb', "binding.break(do: 'info')");
    for (const line of ['binding.bind(x)', 'binding.breakfast', 'work # binding.break', 'puts "binding.b"']) {
      assertClean('debug-leftover', 'a.rb', line);
    }
  });
  test('ignores breakpoint examples in multiline strings (#488)', () => {
    for (const [path, lines] of [
      ['a.py', ['help = """', 'ipdb.set_trace()', '"""', 'pudb.set_trace()']],
      ['a.rb', ['puts <<~HELP', 'binding.break', 'HELP', 'binding.b']],
    ]) {
      const file = { path, lines: lines.map((text, index) => ({ number: index + 1, text })) };
      const findings = checkFile(file, new Set(['debug-leftover']));
      assert.deepEqual(findings.map((finding) => finding.line), [4]);
    }
  });
  test('flags print("here") style calls in Java, Go, C#, Kotlin, Ruby, Rust and PHP', () => {
    const cases = {
      java: ['System.out.println("here");', 'System.out.println("DEBUG: " + user);', 'System.err.print("testing");'],
      go: ['\tfmt.Println("here")', '\tfmt.Printf("debug: %v\\n", user)', '\tlog.Println("testing")', '\tfmt.Println(`here`)', '\tfmt.Println("test 2")'],
      cs: ['Console.WriteLine("here");', 'Console.WriteLine($"debug: {user}");', 'Console.Write("HERE 2");'],
      kt: ['  println("here")', '  println("debug: $user")', '  System.out.println(">>> user")'],
      rb: ['puts "here"', 'puts "debug: #{user}"', "p('testing')", 'puts "here" # remove later'],
      rs: ['    println!("here");', '    eprintln!("debug {}", user);', '    print!("here\\n");'],
      php: ['echo "here";', 'error_log("debug");', "echo 'debug: ' . $user;"],
      swift: ['print("here")', 'debugPrint("debug: \\(user)")', 'NSLog("testing")'],
      dart: ["debugPrint('here');", 'print("debug: $user");'],
      scala: ['println("here")', 'println("debug: " + user)', 'println(s"debug: $user")', 'println(f"debug: $count%.2f")'],
      ps1: ['Write-Host "here"', "Write-Debug 'debug: test'", 'Write-Host "here" # remove later'],
      psm1: ['Write-Host "here"'],
    };
    for (const [extension, lines] of Object.entries(cases)) {
      for (const line of lines) {
        assertFlags('debug-leftover', 'src/a.' + extension, line);
      }
    }
  });
  test('leaves real print calls alone in Java, Go, C#, Kotlin, Ruby, Rust and PHP', () => {
    assertClean('debug-leftover', 'a.go', 'fmt.Println(result)');
    assertClean('debug-leftover', 'a.go', 'fmt.Printf("Test results: %d passed\\n", passed)');
    assertClean('debug-leftover', 'a.go', 'x := 1 // fmt.Println("here")');
    assertClean('debug-leftover', 'a.java', 'System.out.println("Saved " + count);');
    assertClean('debug-leftover', 'a.java', 'System.out.println("Run the test suite here");');
    assertClean('debug-leftover', 'a.java', 'log.println("here");');
    assertClean('debug-leftover', 'a.cs', 'Console.WriteLine("Debug mode is on");');
    assertClean('debug-leftover', 'a.kt', 'println("Testing connection to $host")');
    assertClean('debug-leftover', 'a.rb', 'puts "Here are the results:"');
    assertClean('debug-leftover', 'src/a.swift', 'print("Saved")');
    assertClean('debug-leftover', 'src/a.swift', 'print("Run the test suite here")');
    assertClean('debug-leftover', 'src/a.dart', "debugPrint('Saved');");
    assertClean('debug-leftover', 'src/a.scala', 'println("Saved")');
    assertClean('debug-leftover', 'src/a.scala', 'println(s"Saved $count files")');
    assertClean('debug-leftover', 'src/a.ps1', 'Write-Host "Saved"');
    assertClean('debug-leftover', 'src/a.ps1', '$x = 1 # Write-Host "here"');
    assertClean('debug-leftover', 'a.rb', 'output.puts "here"');
    assertClean('debug-leftover', 'a.rs', 'println!("{}", value);');
    // Test runners print these as real output.
    assertClean('debug-leftover', 'a.rs', 'println!("Testing {}", id);');
    assertClean('debug-leftover', 'a.rs', 'print!("test {} ... ", id);');
    assertClean('debug-leftover', 'a.rs', 'print!("test ");');
    assertClean('debug-leftover', 'a.go', 'fmt.Printf("test=Hello CGI\\r\\n")');
    assertClean('debug-leftover', 'a.php', 'echo $here;');
    assertClean('debug-leftover', 'src/test/java/AppTest.java', 'System.out.println("here");');
    assertClean('debug-leftover', 'scripts/build.go', 'fmt.Println("here")');
    assertClean('debug-leftover', 'a.js', 'System.out.println("here");');
  });
  test('leaves real output and tests alone', () => {
    assertClean('debug-leftover', 'a.js', 'console.log(output)');
    assertClean('debug-leftover', 'a.js', "console.log('Saved 3 files')");
    assertClean('debug-leftover', 'a.py', 'print(result)');
    assertClean('debug-leftover', 'a.py', 'print(f"Saved {count} files")');
    assertClean('debug-leftover', 'src/a.test.js', 'debugger;');
  });
  test('flags only debug-only messages in JavaScript and Python (#252)', () => {
    assertFlags('debug-leftover', 'a.js', "console.log('here')");
    assertFlags('debug-leftover', 'a.js', "console.log('debug:', x)");
    assertFlags('debug-leftover', 'a.js', "console.log('test 2')");
    assertFlags('debug-leftover', 'a.py', 'print("here")');
    assertFlags('debug-leftover', 'a.py', 'print("debug:", user)');
    assertFlags('debug-leftover', 'a.py', 'print("testing")');
    assertClean('debug-leftover', 'a.js', "console.log('Debug mode enabled')");
    assertClean('debug-leftover', 'a.js', "console.log('Run npm test to check the install')");
    assertClean('debug-leftover', 'a.js', "console.log('Click here to open the docs')");
    assertClean('debug-leftover', 'a.py', 'print("Test targets:")');
    assertClean('debug-leftover', 'a.py', 'print("Run the test suite here")');
  });
  test('leaves format strings and doc examples alone (calibration)', () => {
    assertClean('debug-leftover', 'a.js', "verbose && console.log('\\n   %s:', name);");
    assertClean('debug-leftover', 'scripts/report.js', "console.log('Rows found:', rows.length);");
    assertClean('debug-leftover', 'src/server.js', "console.log('Listening on port:', port);");
    assertClean('debug-leftover', 'src/a.js', "console.log('============');");
    assertClean('debug-leftover', 'src/a.js', "console.log('\\n--- summary ---');");
    const docExample = ['/**', '@example', "console.log('Ky error occurred:', error.message);", '*/'];
    assert.ok(!ruleIds('a.ts', docExample).includes('debug-leftover'));
  });
  test('does not flag dd() or dump() inside a same-name wrapper (#31)', () => {
    function phpDebugLines(lines) {
      const file = { path: 'a.php', lines: lines.map((text, index) => ({ number: index + 1, text })) };
      return checkFile(file, ALL_RULES).filter((finding) => finding.rule === 'debug-leftover').map((finding) => finding.line);
    }
    for (const lines of [
      ['function dd($value) {', '    dd($value);', '}'],
      ['public function dd($value): void', '{', '    dd($value);', '}'],
      ['static function dump($value)', '{', '    dump($value);', '}'],
      ['protected static function dump($value): array {', '    if ($value) {', '        dump($value);', '    }', '    return $value;', '}'],
      // Multi-line signature and a brace inside a string in the body.
      ['public static function dump(', '    $value,', '): void {', '    $brace = "}";', '    dump($value);', '}'],
      ['public function dd($value) { dd($value); }'],
    ]) {
      assert.deepEqual(phpDebugLines(lines), [], lines.join('\n'));
    }
  });
  test('keeps flagging dd() and dump() outside a same-name wrapper (#31)', () => {
    function phpDebugLines(lines) {
      const file = { path: 'a.php', lines: lines.map((text, index) => ({ number: index + 1, text })) };
      return checkFile(file, ALL_RULES).filter((finding) => finding.rule === 'debug-leftover').map((finding) => finding.line);
    }
    // Inside unrelated functions.
    assert.deepEqual(
      phpDebugLines(['function foo($user) {', '    dd($user);', '}', 'function bar($user) {', '    dump($user);', '}']),
      [2, 5],
    );
    // After the wrapper closes, while var_dump inside it still counts.
    assert.deepEqual(
      phpDebugLines(['function dd($value) {', '    var_dump($value);', '}', 'dd($user);',
        'function dump($value) {', '    return $value;', '}', 'dump($user);']),
      [2, 4, 8],
    );
    // The other helper is not covered by the wrapper.
    assert.deepEqual(phpDebugLines(['function dd($value) {', '    dump($value);', '}']), [2]);
    assert.deepEqual(phpDebugLines(['function dump($value) {', '    dd($value);', '}']), [2]);
    // A call after the closing brace on the same line.
    assert.deepEqual(phpDebugLines(['function dd($value) { return $value; } dd($user);']), [1]);
    // A body-less declaration does not hide the call below it.
    assert.deepEqual(phpDebugLines(['abstract function dd($value);', 'dd($user);']), [2]);
    // A call whose declaration line is not among the added lines.
    assert.deepEqual(phpDebugLines(['    dd($user);', '    dump($user);']), [1, 2]);
    // A gap in the added lines hides where the wrapper ended, so flag conservatively.
    const gapped = {
      path: 'a.php',
      lines: [
        { number: 10, text: 'function dd($value) {' },
        { number: 11, text: '    dd($value);' },
        { number: 20, text: 'dd($user);' },
      ],
    };
    assert.deepEqual(
      checkFile(gapped, ALL_RULES).filter((finding) => finding.rule === 'debug-leftover').map((finding) => finding.line),
      [20],
    );
  });
  test('reads the whole file for a wrapper whose declaration is unchanged (#31)', () => {
    const whole = ['<?php', 'class Collection', '{', '    public function dd(...$args)', '    {',
      '        dd($this->items, ...$args);', '    }', '}', 'dd($user);'].map((text, index) => ({ number: index + 1, text }));
    const changed = { path: 'a.php', lines: [whole[5], whole[8]], markerLines: whole };
    assert.deepEqual(
      checkFile(changed, ALL_RULES).filter((finding) => finding.rule === 'debug-leftover').map((finding) => finding.line),
      [9],
    );
  });
  test('leaves prefixed PHP helpers alone (out of scope for #31)', () => {
    for (const line of ['dumpRawSql($sql);', 'ddRawSql($sql);', 'dumpSession($session);']) {
      assertClean('debug-leftover', 'a.php', line);
    }
  });
});

describe('type-escape', () => {
  test('flags @ts-nocheck, a double cast and any as a type argument (#39)', () => {
    for (const line of [
      '// @ts-nocheck',
      '/* @ts-nocheck */',
      'const user = value as unknown as User;',
      'let pending: Promise<any>;',
      'const map: Record<string, any> = {};',
      'const list: Array<any> = [];',
      'const groups: Map<string, Array<any>> = new Map();',
      'const [rows, setRows] = useState<any[]>([]);',
      'let value: Foo<any | null>;',
      'const user = <any>value;',
      'const Panel: React.FC<{}, any> = render;',
      'const [state] = useReducer<{ a: string }, any>(reduce);',
      'const [value] = useState<null | any>(null);',
    ]) {
      assertFlags('type-escape', 'a.ts', line);
    }
    for (const line of [
      'let value: unknown;',
      'const value = input as unknown;',
      'const company = getCompany();',
      '// Promise<any> is what the old API returned',
      "const label = 'Promise<any>';",
      'if (count < any) stop();',
      'if (count < any && ready) stop();',
      'if (count < any || ready) stop();',
      'run(first, any, last);',
      'export function parse<T extends Schema<any>>(schema: T): T;',
      'type Item<T> = T extends Array<any> ? 1 : 2;',
      '// @ts-nocheckers',
    ]) {
      assertClean('type-escape', 'a.ts', line);
    }
    assertClean('type-escape', 'a.js', '// @ts-nocheck');
  });


  test('ignores trailing comments while still flagging real any annotations (#639)', () => {
    assertClean('type-escape', 'a.ts', 'setMode(1); // default: any');
    assertClean('type-escape', 'a.ts', 'const m = 2; /* match: any | all */');
    assertFlags('type-escape', 'a.ts', 'const x: any = y; // note');
    assertFlags('type-escape', 'a.ts', 'setMode(1); // @ts-ignore');
  });

  test('flags silenced types', () => {
    assertFlags('type-escape', 'a.ts', 'const x = y as any;');
    assertFlags('type-escape', 'a.ts', 'const f = (a: any) => a;');
    assertFlags('type-escape', 'a.ts', '// @ts-ignore');
    assertFlags('type-escape', 'a.py', 'x = f()  # type: ignore');
  });
  test('leaves typed code alone', () => {
    assertClean('type-escape', 'a.py', 'x = f()  # type: ignore[attr-defined]');
    assertClean('type-escape', 'a.js', 'const x = y as any;');
    assertClean('type-escape', 'a.ts', 'const company = getCompany();');
    assertClean('type-escape', 'a.ts', "const label = 'pick: any';");
    assertClean('type-escape', 'test/hooks.ts', 'parent.extend((options: any) => {');
  });
  test('ignores JSX text and object values named any, while keeping real escapes (#481)', () => {
    assertClean('type-escape', 'a.tsx', 'return <p>Use any value here: any option works</p>;');
    assertClean('type-escape', 'a.tsx', 'return <p>Cast x as any in the docs</p>;');
    assertClean('type-escape', 'a.ts', 'const schema = { data: any() };');
    assertClean('type-escape', 'a.ts', 'const schema = { data: any.required() };');
    assertClean('type-escape', 'a.ts', 'const schema = { data: any () };');

    assertFlags('type-escape', 'a.tsx', 'return <p>{x as any}</p>;');
    assertFlags('type-escape', 'a.ts', 'const user: any = load();');
    assertFlags('type-escape', 'a.ts', 'const f = (value: any) => value;');
    assertFlags('type-escape', 'a.ts', 'const items: any[] = [];');
    assertFlags('type-escape', 'a.ts', 'const t = y as any as T;');
    assertFlags('type-escape', 'a.ts', 'const t = y as any satisfies T;');
    assertFlags('type-escape', 'a.ts', 'const known = key as any in map;');
    assert.deepEqual(ruleIds('a.tsx', ['const a = <p>Hello</p>;', 'const f = <T,>(x: any) => x;', 'const b = x as any;']), ['type-escape', 'type-escape']);

    const source = [
      'export function Note() {',
      '  return (',
      '    <p>',
      '      Value: any item is fine',
      '    </p>',
      '  );',
      '}',
    ];
    const file = {
      path: 'a.tsx',
      lines: source.slice(3, 4).map((text, index) => ({ number: index + 4, text })),
      sourceLines: source.map((text, index) => ({ number: index + 1, text })),
    };
    assert.deepEqual(checkFile(file, DEFAULT_RULES), []);
  });
});

test('checks each Python suppression on a line once per rule (#257)', () => {
  const rules = new Set(['type-escape', 'lint-escape']);
  const findings = (text) => ruleIds('a.py', [text], rules).sort();
  const both = ['lint-escape', 'type-escape'];
  assert.deepEqual(findings('x = f()  # type: ignore  # noqa'), both);
  assert.deepEqual(findings('x = f()  # noqa  # type: ignore'), both);
  assert.deepEqual(findings('x = f()  # type: ignore[attr-defined]  # noqa: E501'), []);
  assert.deepEqual(findings('x = f()  # type: ignore[attr-defined]\t# NOQA'), ['lint-escape']);
  assert.deepEqual(findings('from vendor import helper  # type: ignore [import-untyped]  # noqa'), ['lint-escape']);
  assert.deepEqual(findings('x = f()  # type: ignore [attr-defined]  # noqa: E501'), []);
  assert.deepEqual(findings('x = f()  # noqa: E501  # type: ignore'), ['type-escape']);
  assert.deepEqual(findings('x = f()  # type: ignore  # missing stubs'), ['type-escape']);
  assert.deepEqual(findings('x = f()  # noqa  # noqa'), ['lint-escape']);
  assert.deepEqual(findings('x = "# type: ignore  # noqa"'), []);
  assert.deepEqual(findings('# Avoid a bare # noqa'), []);
  assert.deepEqual(findings('# Noqa-style comments differ from # type: ignore'), []);
  assert.deepEqual(findings('# type: ignore examples include # noqa'), []);
  assert.deepEqual(findings('x = f()  # type: ignore  # prefer a specific code over # noqa'), ['type-escape']);
  assert.deepEqual(findings('"""type: ignore  # noqa"""'), []);
});

describe('lint-escape', () => {
  for (const tool of ['flake8', 'ruff']) {
    test(`flags a bare file-wide ${tool} suppression (#765)`, () => {
      assertFlags('lint-escape', 'a.py', `# ${tool}: noqa`);
      assertFlags('lint-escape', 'a.py', `  # ${tool}: NOQA  `);
    });

    test(`leaves named ${tool} codes, examples and test files alone`, () => {
      const directive = `# ${tool}: noqa`;
      assertClean('lint-escape', 'a.py', `${directive}: F401, E501`);
      assertClean('lint-escape', 'a.py', `import os  ${directive}`);
      assertClean('lint-escape', 'a.py', `# Avoid ${directive}`);
      assertClean('lint-escape', 'a.py', `example = "${directive}"`);
      assert.deepEqual(ruleIds('a.py', ['"""', directive, '"""']), []);
      assertClean('lint-escape', 'test/a.py', directive);
      assertClean('lint-escape', 'a.rb', directive);
    });
  }

  test('flags blanket RuboCop, SwiftLint, mypy and Rust suppressions (#402)', () => {
    for (const [path, text] of [
      ['a.rb', '# rubocop:disable all'],
      ['a.swift', '// swiftlint:disable all'],
      ['a.py', '# mypy: ignore-errors'],
      ['a.rs', '#![allow(warnings)]'],
      ['a.rs', '#[allow(warnings)]'],
      ['a.rs', '#![allow(clippy::all)]'],
      ['a.rs', '  #[allow(clippy::all)] fn run() {}'],
      ['a.rs', '#![allow(unused, clippy::all)]'],
      ['a.rs', '#![allow(clippy::all, warnings)]'],
      ['a.rb', '# rubocop: disable all'],
      ['a.rb', 'load # rubocop:disable all -- legacy file'],
      ['a.swift', '// swiftlint:disable:next all'],
      ['a.py', '# mypy: ignore-errors=True'],
    ]) {
      assert.deepEqual(ruleIds(path, [text]), ['lint-escape'], text);
    }
  });

  test('ignores named rules, examples and test files', () => {
    assertClean('lint-escape', 'a.rb', '# rubocop:disable Metrics/MethodLength');
    assertClean('lint-escape', 'a.swift', '// swiftlint:disable line_length');
    assertClean('lint-escape', 'a.py', '# mypy: disable-error-code="attr-defined"');
    assertClean('lint-escape', 'a.py', '# mypy: ignore-errors=False');
    assertClean('lint-escape', 'a.py', '## mypy: ignore-errors');
    assertClean('lint-escape', 'a.rb', '## rubocop:disable all');
    assertClean('lint-escape', 'a.swift', '/// swiftlint:disable all');
    assert.deepEqual(ruleIds('a.py', ['"""', '# mypy: ignore-errors', '"""']), []);
    assertClean('lint-escape', 'a.rs', '#[allow(clippy::too_many_arguments)]');
    assertClean('lint-escape', 'a.rs', '#[allow(dead_code, clippy::all_lints)]');
    assertClean('lint-escape', 'a.rs', '#[allow(clippy::all, reason = "generated")]');
    assertClean('lint-escape', 'a.rs', '// #![allow(warnings)]');
    assertClean('lint-escape', 'a.rs', 'let example = "#[allow(warnings)]";');
    assertClean('lint-escape', 'test/a.rs', '#![allow(warnings)]');
    assertClean('lint-escape', 'a.py', '# rubocop:disable all');
    assertClean('lint-escape', 'a.js', '// swiftlint:disable all');
    assert.deepEqual(ruleIds('a.rs', ['let text = r#"', '#![allow(warnings)]', '"#;']), []);
  });

  test('flags bare lint suppressions (#189)', () => {
    assertFlags('lint-escape', 'a.js', '// eslint-disable-next-line');
    assertFlags('lint-escape', 'a.ts', '// eslint-disable-line');
    assertFlags('lint-escape', 'a.js', '/* eslint-disable */');
    assertFlags('lint-escape', 'a.tsx', '// eslint-disable-next-line -- legacy');
    assertFlags('lint-escape', 'a.py', 'from cart import *  # noqa');
    assertFlags('lint-escape', 'a.py', 'import os  # NOQA');
    assertFlags('lint-escape', 'a.py', '# pylint: disable=all');
    assertFlags('lint-escape', 'a.go', 'x := run() //nolint');
    assertFlags('lint-escape', 'a.go', 'x := run() // nolint // legacy');
    assertFlags('lint-escape', 'a.go', 'x := run() //nolint:all');
    assertFlags('lint-escape', 'A.java', '@SuppressWarnings("all")');
    assertFlags('lint-escape', 'A.java', '@SuppressWarnings({"all"})');
    assertFlags('lint-escape', 'A.kt', '@SuppressWarnings("ALL")');
    assertFlags('lint-escape', 'A.cs', '#pragma warning disable');
    assertFlags('lint-escape', 'A.cs', '  #pragma warning disable // temporary');
  });
  test('leaves named suppressions, other languages and tests alone (#189)', () => {
    assertClean('lint-escape', 'a.js', '// eslint-disable-next-line no-console');
    assertClean('lint-escape', 'a.ts', '// eslint-disable-line @typescript-eslint/no-explicit-any');
    assertClean('lint-escape', 'a.js', '/* eslint-disable no-undef */');
    assertClean('lint-escape', 'a.js', '/* eslint-enable */');
    assertClean('lint-escape', 'a.py', 'from cart import *  # noqa: F403');
    assertClean('lint-escape', 'a.py', 'x = 1  # noqa: E501');
    assertClean('lint-escape', 'a.py', '# pylint: disable=too-many-arguments');
    assertClean('lint-escape', 'a.go', 'x := run() //nolint:errcheck');
    assertClean('lint-escape', 'A.java', '@SuppressWarnings("unchecked")');
    assertClean('lint-escape', 'A.java', '// @SuppressWarnings("all")');
    assertClean('lint-escape', 'A.cs', '#pragma warning disable CS0168');
    assertClean('lint-escape', 'A.cs', '#pragma warning restore');
    assertClean('lint-escape', 'A.cs', '// #pragma warning disable');
    assertClean('lint-escape', 'test/a.js', '// eslint-disable-next-line');
    assertClean('lint-escape', 'test/a.py', 'from cart import *  # noqa');
    assertClean('lint-escape', 'a.rb', '# noqa');
  });
});

describe('change-history-comment', () => {
  test('flags comments about the edit', () => {
    assertFlags('change-history-comment', 'a.js', '// Updated to use the new API');
    assertFlags('change-history-comment', 'a.js', '// Changed from map to set');
    assertFlags('change-history-comment', 'a.js', '// Added error handling');
    assertFlags('change-history-comment', 'a.js', '// Removed input logging');
    assertFlags('change-history-comment', 'a.py', '# Fixed the bug where');
    assertFlags('change-history-comment', 'a.js', '// New: retry');
    assertFlags('change-history-comment', 'a.js', '// Converted to use the shared clock');
    assertClean('change-history-comment', 'a.js', '// Converted to UTC before we compare');
    assertClean('change-history-comment', 'a.js', '// Moved to the end of the queue');
    assertClean('change-history-comment', 'a.js', '// Switched from polling to events once the socket is open');
  });
  test('leaves comments about the code alone', () => {
    assertClean('change-history-comment', 'a.js', '// Added items stay in the queue until flush');
    assertClean('change-history-comment', 'a.js', '// Fixed / variable rates use the base price');
    assertClean('change-history-comment', 'a.js', '// Fixed string length for the id column');
    assertFlags('change-history-comment', 'a.js', '// Added rate limiting');
    assertFlags('change-history-comment', 'a.js', '// Added unit testing');
    assertClean('change-history-comment', 'a.js', '// Fixed width string');
    assertClean('change-history-comment', 'a.js', '// Fixed value referencing the table');
    assertClean('change-history-comment', 'a.js', '// Modified UTF-8 encoding');
    assertClean('change-history-comment', 'a.js', '// Updated audio mixing rule');
    assertClean('change-history-comment', 'a.js', '// Updated mapping table lives in the cache');
    assertClean('change-history-comment', 'a.js', "// Added to each user's roles; roles already there stay.");
    const continued = ruleIds('a.js', ['// The proxy check runs once the middleware is', '// added to the chain.']);
    assert.ok(!continued.includes('change-history-comment'));
  });
});

describe('narration-comment', () => {
  test('checks build file comments but leaves quoted text alone', () => {
    assertFlags('narration-comment', 'Podfile', '# Let me add this');
    assertFlags('narration-comment', 'Jenkinsfile', '// Let me add this');
    assertFlags('narration-comment', 'Jenkinsfile', '/* Let me add this */');
    assertClean('narration-comment', 'Jenkinsfile', 'echo "// Let me add this"');
  });

  test('reads every comment on a line that holds more than one (#494)', () => {
    assertFlags('narration-comment', 'a.js', '/* a */ f(); // Let me 3');
    assertFlags('narration-comment', 'a.js', '/* a */ // Let me 1');
    assertFlags('narration-comment', 'a.js', 'f(); /* a */ g(); /* Let me 2 */');
    assertFlags('narration-comment', 'a.js', '/* a */ /* Let me 4 */');
    assertFlags('narration-comment', 'a.js', '/* a */ /* Let me 5 */ const s = `');
    assertFlags('change-history-comment', 'a.js', ' * Added error handling for src/**/*.js and lib/**/*.ts');
    assertFlags('narration-comment', 'a.css', 'a { color: red } /* x */ b { } /* Let me 5 */');
    assertClean('narration-comment', 'a.js', 'const s = "/* Let me */";');
  });

  test('flags the AI talking', () => {
    assertFlags('narration-comment', 'a.js', '// Let me check');
    assertFlags('narration-comment', 'cart.jsx', 'const A = <p>" <_Child>child</_Child> "</p>; // Let me check');
    assertFlags('narration-comment', 'cart.test.tsx', 'type Identity = <T>(x: T) => T; // Let me check');
    assertFlags('narration-comment', 'cart.test.tsx', 'type F = { <T>(x: T): T }; // Let me check');
    assertFlags('narration-comment', 'a.js', '// As requested, retry twice');
    assertFlags('narration-comment', 'a.js', "// I've added a guard so this does not crash");
    assertFlags('narration-comment', 'a.js', '// I have updated the cache key');
    assertFlags('narration-comment', 'a.js', "// I'll update the timeout handler next");
    assertFlags('narration-comment', 'a.js', "// I've also added a null check");
    assertFlags('narration-comment', 'a.js', '// I have now renamed the handler');
    assertFlags('narration-comment', 'a.js', "// Here's the updated function");
    assertFlags('narration-comment', 'a.js', '// Sure! Here is the fixed version');
    assertFlags('narration-comment', 'a.js', '// Certainly, this handles the edge case');
    assertFlags('narration-comment', 'a.js', '// Hope this helps');
    assertFlags('narration-comment', 'a.py', '# Here is the corrected code');
    assertFlags('narration-comment', 'a.js', '// Feel free to modify this as needed');
    assertFlags('narration-comment', 'a.js', "// I'll now add the retry");
  });
  test('flags the AI talking after a label such as Note: (#708)', () => {
    assertFlags('narration-comment', 'a.js', "// Note: I've added error handling");
    assertFlags('narration-comment', 'a.js', '// NOTE: As requested, the cache is off');
    assertFlags('narration-comment', 'a.js', "// I've added error handling");
    assertClean('narration-comment', 'a.js', '// Note: I have no idea why this works');
    assertClean('narration-comment', 'a.js', "// Warning: I've added error handling");
  });
  test('leaves normal comments alone', () => {
    assertClean('narration-comment', 'a.js', '// lets the caller retry');
    assertClean('narration-comment', 'a.js', '// I have to parse this by hand because the library drops the sign');
    assertClean('narration-comment', 'a.js', "// I'll keep the old route until v3 ships");
    assertClean('narration-comment', 'a.js', '// I have no idea why this offset is needed, but the tests need it');
    assertClean('narration-comment', 'a.js', "// I've also seen this fail on Windows");
    assertClean('narration-comment', 'Overloads.java', '// Let method M be the most specific overload');
    assertClean('narration-comment', 'Overloads.java', '// Let metadata stay empty until the header is read.');
  });
  test('leaves common human phrasing alone (calibration)', () => {
    assertClean('narration-comment', 'a.go', "// Let's add the --help and --version flag ourselves");
    assertClean('narration-comment', 'a.js', '// here we validate the API key,');
    assertClean('narration-comment', 'a.go', '// Here we are validating the existing type');
    assertClean('narration-comment', 'a.js', '// Now we save');
    assertClean('narration-comment', 'build.sh', '# Step 1: build');
    assertClean('narration-comment', 'a.js', '// Step 1: parse');
    assertClean('narration-comment', 'a.js', "// Here's the thing about timezones");
    // The second line of a wrapped "make sure" / "not sure", and plain documentation (#161).
    assertClean('narration-comment', 'aom_codec.h', '// sure, DO NOT use experimental features.');
    assertClean('narration-comment', 'Bounds.h', '/// sure, this function returns "false".');
    assertClean('narration-comment', 'gstdio.h', '* Sure, it would be nicer to use a struct here');
    assertClean('narration-comment', 'extractdoc.go', '// Here is the complete description of the tool.');
  });
});

describe('disclaimer-comment', () => {
  test('flags disclaimers', () => {
    assertFlags('disclaimer-comment', 'a.js', '// In a real application you would cache this');
    assertFlags('disclaimer-comment', 'a.js', '// For demonstration purposes');
    assertFlags('disclaimer-comment', 'a.js', '// This is a simplified version');
    assertFlags('disclaimer-comment', 'a.js', '// You may want to add logging');
    assertFlags('disclaimer-comment', 'a.js', '// In production you would use a queue');
    assertFlags('disclaimer-comment', 'a.js', '// This is a mock of the payment API');
    assertClean('disclaimer-comment', 'a.js', '// You may want to call close() afterwards');
    assertClean('disclaimer-comment', 'a.js', '// This is a simple wrapper around fetch');
    assertClean('disclaimer-comment', 'a.test.js', '// This is a mock of the payment API');
  });
  test('flags "in a production app" and "in a production environment" disclaimers (#724)', () => {
    assertFlags('disclaimer-comment', 'a.js', '// In a production app, you should hash this');
    assertFlags('disclaimer-comment', 'a.js', '// In a production environment, you would use a database');
    assertFlags('disclaimer-comment', 'a.js', '// In production, you would use a database');
    assertClean('disclaimer-comment', 'a.js', '// Also set in a production environment');
  });
  test('only reads mock and placeholder disclaimers at the start or after a label (#490)', () => {
    assertClean('disclaimer-comment', 'a.js', '// A null token means this is a mock tag');
    assertClean('disclaimer-comment', 'a.js', '/** Returns true if this is a mock location. */');
    assertClean('disclaimer-comment', 'a.js', '// -1 means this is a placeholder row');
    assertFlags('disclaimer-comment', 'a.js', '// This is a placeholder');
    assertFlags('disclaimer-comment', 'a.js', '// Note: this is a mock implementation');
    assertFlags('disclaimer-comment', 'a.js', '// TODO(bob): this is a placeholder');
    assertFlags('disclaimer-comment', 'a.js', '// FIXME - this is a placeholder');
    assertFlags('disclaimer-comment', 'a.js', '// For now, this is a mock');
    assertFlags('disclaimer-comment', 'a.js', '// TODO [bob]: for now this is a mock');
    assertFlags('disclaimer-comment', 'a.js', '// @todo this is a mock');
    assertFlags('disclaimer-comment', 'a.js', '// - (this is a placeholder)');
    assertClean('disclaimer-comment', 'a.js', '// todo list: null means this is a mock tag');
    assertClean('disclaimer-comment', 'a.test.js', '// Note: this is a mock implementation');
  });
  test('recognizes disclaimers after documentation markers', () => {
    assertFlags('disclaimer-comment', 'lib.rs', '//! This is a mock implementation.');
    assertFlags('disclaimer-comment', 'lib.rs', '/*! This is a placeholder implementation. */');
    assertFlags('disclaimer-comment', 'a.cpp', '//! Note: this is a mock implementation');
    assertFlags('disclaimer-comment', 'a.cpp', '/*! This is a placeholder. */');
    assertClean('disclaimer-comment', 'lib.rs', '//! Returns true if this is a mock location.');
    assertClean('disclaimer-comment', 'a.test.cpp', '/*! This is a placeholder. */');
  });
  test('leaves explanations alone (calibration)', () => {
    assertClean('disclaimer-comment', 'a.js', '// Without this you would need to');
    assertClean('disclaimer-comment', 'a.py', "# For simplicity, we're going to assume that the client cert is");
  });
});

describe('placeholder-value', () => {
  test('flags placeholder values in code', () => {
    assertFlags('placeholder-value', 'a.js', 'const key = "your-api-key-here";');
    assertFlags('placeholder-value', 'a.js', "token: 'YOUR_API_KEY',");

    assertFlags('placeholder-value', 'a.js', 'const key = YOUR_API_KEY;');
    assertFlags('placeholder-value', 'a.js', 'const token = PUT_YOUR_TOKEN_HERE;');

    assertFlags('placeholder-value', 'a.js', "const a = 'YOUR-API-KEY';");
    assertFlags('placeholder-value', 'a.js', "const b = 'ENTER_YOUR_API_KEY';");
    assertFlags('placeholder-value', 'a.js', "const c = 'YOUR_KEY_HERE';");
    assertFlags('placeholder-value', 'a.js', "const d = 'INSERT_API_KEY_HERE';");

    assertFlags('placeholder-value', 'a.js', 'const url = "<your-server-url>";');
    assertFlags('placeholder-value', 'a.py', 'password = "changeme"');
    assertFlags('placeholder-value', 'a.js', 'const secret = REPLACE_ME;');

    // A placeholder after a word is still a value, not a sentence.
    assertFlags('placeholder-value', 'a.js', "const headers = { Authorization: 'Bearer YOUR_API_KEY' };");
    assertFlags('placeholder-value', 'a.sh', 'curl -H "Authorization: Bearer YOUR_API_TOKEN" https://api.example.com');
    assertFlags('placeholder-value', 'a.js', "  return 'changeme';");
    assertFlags('placeholder-value', 'a.py', 'PASSWORD = os.environ.get("DB_PASSWORD") or "changeme"');
  });
  test('flags plain YAML mapping placeholders without catching longer values (#735)', () => {
    for (const path of ['deploy.yml', 'deploy.yaml']) {
      assertFlags('placeholder-value', path, 'password: changeme');
      assertFlags('placeholder-value', path, '  token: <your-token> # replace at deployment');
      assertFlags('placeholder-value', path, '    - password: changeme');
      assertFlags('placeholder-value', path, '  "api-key": <your-api-key>');
      assertFlags('placeholder-value', path, '  password : CHANGEme  # deployment');
      assertClean('placeholder-value', path, 'description: changeme is the old default');
      assertClean('placeholder-value', path, 'description: <your-token> is the old default');
      assertClean('placeholder-value', path, 'password: changeme#suffix');
      assertClean('placeholder-value', path, 'password: <your-token>#suffix');
      assertClean('placeholder-value', path, 'password: actual # changeme');
      assertClean('placeholder-value', path, '# password: changeme');
      assertClean('placeholder-value', path, 'description: "password: changeme"');
    }
    assertClean('placeholder-value', 'examples/deploy.yaml', 'password: changeme');
    assertClean('placeholder-value', 'deploy.sample.yml', 'token: <your-token>');
    assertClean('placeholder-value', 'a.js', 'const options = { password: changeme };');
  });
  test('leaves names that only contain YOUR_ in the middle alone (#459)', () => {
    assertClean('placeholder-value', 'a.js', 'const title = t("CHANGE_YOUR_PASSWORD");');
    assertClean('placeholder-value', 'a.js', 'const url = routes.RESET_YOUR_PASSWORD;');
    assertClean('placeholder-value', 'a.ts', 'export const label = t("account.CONFIRM_YOUR_ID");');
    assertFlags('placeholder-value', 'control.js', 'const key = "YOUR_API_KEY";');
    assertFlags('placeholder-value', 'a.js', 'const key = "sk_YOUR_SECRET_KEY";');
    assertFlags('placeholder-value', 'a.js', 'const key = "INSERT_YOUR_KEY_HERE";');
    assertFlags('placeholder-value', 'a.js', 'const key = "REPLACE_WITH_YOUR_KEY";');
    for (const value of ['sk_live_YOUR_SECRET_KEY', 'pk_test_YOUR_KEY', 'ghp_YOUR_TOKEN', 'PASTE_YOUR_TOKEN_HERE', 'USE_YOUR_API_KEY']) {
      assertFlags('placeholder-value', 'a.js', `const key = "${value}";`);
    }
  });
  test('leaves docs, examples and tests alone', () => {
    assertClean('placeholder-value', 'README.md', 'export TOKEN=YOUR_API_KEY');
    assertClean('placeholder-value', '.env.example', 'TOKEN=YOUR_API_KEY');
    assertClean('placeholder-value', 'test/a.js', "token: 'YOUR_API_KEY',");
    // A file inside an examples, demo or fixtures folder is example code too (#73).
    for (const path of ['examples/basic/index.js', 'demo/app.js', 'fixtures/config.js']) {
      assertClean('placeholder-value', path, "const apiKey = 'YOUR_API_KEY';");
    }
    assertFlags('placeholder-value', 'src/examples-list.js', "const apiKey = 'YOUR_API_KEY';");
    assertFlags('placeholder-value', 'src/main/java/com/example/demo/DemoApplication.java', 'String apiKey = "YOUR_API_KEY";');

    assertClean('placeholder-value', 'a.js', 'const API_KEY_HERE_ENV = process.env.API_KEY;');
    assertClean('placeholder-value', 'a.js', "const hint = 'Add your key in settings';");

    assertClean('placeholder-value', 'a.js', 'const ENTER_KEY = 13;');
    assertClean('placeholder-value', 'a.js', 'const input_key = readKey();');
    assertClean('placeholder-value', 'a.js', "export const ADD_TOKEN = 'auth/addToken';");

    // The same words inside a sentence are copy the user reads, not a value
    // left behind (openslop's provider form and its feature mock-ups).
    assertClean('placeholder-value', 'a.jsx', 'placeholder="Paste in your API key here"');
    assertClean('placeholder-value', 'a.py', 'c.text(x, y, "Paste in your API key here", 9, t["muted"])');
  });
  test('flags template placeholders in Markdown (#187)', () => {
    assertFlags('placeholder-value', 'README.md', 'git clone https://github.com/yourusername/cart.git');
    assertFlags('placeholder-value', 'README.md', 'git clone https://github.com/your-username/cart.git');
    assertFlags('placeholder-value', 'README.md', 'git clone git@github.com:yourusername/cart.git');
    assertFlags('placeholder-value', 'README.md', 'git clone https://gitlab.com/yourusername/cart.git');
    assertFlags('placeholder-value', 'README.mdx', 'git clone https://gitlab.com/your-username/cart.git');
    assertFlags('placeholder-value', 'README.md', 'Maintained by [Your Name] (your-email@example.com).');
    assertFlags('placeholder-value', 'README.md', 'Contact: [Your Email] at [Your Company]');
    assertFlags('placeholder-value', 'README.md', '# [Project Name]');
    assertFlags('placeholder-value', 'README.md', '[Insert screenshot here]');
    assertFlags('placeholder-value', 'README.md', 'Email youremail@example.com for support.');
    assertFlags('placeholder-value', 'README.md', 'git clone <repository-url>');
    assertFlags('placeholder-value', 'README.md', 'git clone <your-repo-url>');
  });
  test('leaves CONTRIBUTING, replacement instructions, code placeholders and plain text alone in Markdown (#187)', () => {
    assertClean('placeholder-value', 'README.md', 'export API_KEY=YOUR_API_KEY');
    assertClean('placeholder-value', 'README.md', 'API_KEY=your-api-key-here');
    assertClean('placeholder-value', 'README.md', 'password = "changeme"');
    assertClean('placeholder-value', 'CONTRIBUTING.md', 'git clone https://github.com/your-username/pastey.git');
    assertClean('placeholder-value', 'docs/CONTRIBUTING.md', 'Maintained by [Your Name] (your-email@example.com).');
    assertClean('placeholder-value', '.github/contributing.mdx', 'git clone https://github.com/yourusername/app.git');
    assertClean('placeholder-value', 'README.md', 'Replace `github.com/yourusername/` with your GitHub name.');
    assertClean('placeholder-value', 'README.md', 'Replace `[Your Name]` with your name before publishing.');
    assertClean('placeholder-value', 'README.md', 'Use your own address instead of `your-email@example.com`.');
    assertClean('placeholder-value', 'README.md', 'Note: `<repository-url>` should be replaced with your fork URL.');
    assertClean('placeholder-value', 'README.md', 'Press [Insert] to toggle overwrite mode.');
    assertClean('placeholder-value', 'notes.txt', 'git clone https://github.com/yourusername/cart.git');
    assertClean('placeholder-value', 'examples/README.md', 'git clone https://github.com/yourusername/cart.git');
    assertClean('placeholder-value', 'test/README.md', 'Maintained by [Your Name]');
  });
  test('leaves email samples in code and template files alone in Markdown (#187)', () => {
    assertClean('placeholder-value', 'docs/push.md', "  '<mailto:your-email@example.com>',");
    assertClean('placeholder-value', 'docs/push.md', 'subject: "mailto:your-email@example.com"');
    assertClean('placeholder-value', 'docs/push.md', "const email = 'your-email@example.com';");
    assertClean('placeholder-value', '.github/PULL_REQUEST_TEMPLATE.md', '[Insert a short summary here]');
    assertClean('placeholder-value', '.github/ISSUE_TEMPLATE/bug.md', '**Describe the bug** [Insert description]');
    assertClean('placeholder-value', 'templates/README.md', '# [Project Name]');
    assertFlags('placeholder-value', 'README.md', 'Contact: your-email@example.com');
    assertFlags('placeholder-value', 'README.md', 'Maintained by [Your Name] (your-email@example.com).');
  });
  test('leaves Mermaid node labels and reference links alone in Markdown (#187)', () => {
    assertClean('placeholder-value', 'docs/flow.md', '  F --> G[insert row into the table]');
    assertClean('placeholder-value', 'docs/flow.md', '  A[Project Name] --> B[Your Name]');
    assertClean('placeholder-value', 'docs/links.md', 'See [the guide][Insert here].');
    assertFlags('placeholder-value', 'README.md', '**Author:** [Your Name]');
    assertFlags('placeholder-value', 'README.md', 'Contact:[Insert contact method]');
  });
  test('words the finding for the docs when the file is Markdown (#187)', () => {
    const markdown = checkFile({ path: 'README.md', lines: [{ number: 1, text: '# [Project Name]' }] }, new Set(['placeholder-value']));
    assert.equal(markdown[0].message, 'Template blank left in the docs.');
    const code = checkFile({ path: 'a.js', lines: [{ number: 1, text: "const key = 'YOUR_API_KEY';" }] }, new Set(['placeholder-value']));
    assert.equal(code[0].message, 'Placeholder value left in real code.');
  });
});

describe('emoji-in-code', () => {
  test('distinguishes text symbols from emoji presentation in comments and logs', () => {
    assertClean('emoji-in-code', 'a.go', '// ↔ both directions');
    assertClean('emoji-in-code', 'a.java', '// ▶ start of the request path');
    assertClean('emoji-in-code', 'a.dart', "print('♦ copying assets');");
    assertClean('emoji-in-code', 'a.js', '// ⚠ warning');
    assertFlags('emoji-in-code', 'a.js', '// ⚠\uFE0F warning');
    assertFlags('emoji-in-code', 'a.dart', "print('♦\uFE0F copying assets');");
  });
  test('flags emoji in code', () => {
    assertFlags('emoji-in-code', 'a.js', 'console.log("✅ done")');
    assertFlags('emoji-in-code', 'a.js', "logger.info('🚀 started', { port })");
    assertFlags('emoji-in-code', 'a.py', 'print("✅ done")');
    assertFlags('emoji-in-code', 'a.js', '// 🚀 fast path');
  });
  test('leaves data, docs, tests and CI files alone (calibration)', () => {
    assertClean('emoji-in-code', '.github/workflows/ci.yml', 'group: "${{ github.workflow }} ✨ ${{ github.ref }}"');
    assertClean('emoji-in-code', '.github/workflows/codeql.yml', '# 📚 See https://docs.github.com/en/actions');
    assertClean('emoji-in-code', 'test/body-size.ts', "t.is(getBodySize('😀'), 4);");
    assertClean('emoji-in-code', 'source/ky.ts', "//=> `{data: '🦄'}`");
    assertClean('emoji-in-code', 'src/a.js', "const icon = '🦄';");
  });
  test('leaves markdown and copyright signs alone', () => {
    assertClean('emoji-in-code', 'README.md', '## Done ✅');
    assertClean('emoji-in-code', 'a.js', '// Copyright © 2026');
  });
  test('leaves plain text symbols alone in comments and logs (#680)', () => {
    assertClean('emoji-in-code', 'a.go', '// ↔ both directions');
    assertClean('emoji-in-code', 'a.java', '// ▶ start of the request path');
    assertClean('emoji-in-code', 'a.dart', "print('♦ copying assets');");
    assertClean('emoji-in-code', 'a.js', '// ⚠ plain text warning');
    assertClean('emoji-in-code', 'a.js', '// ↙ down and left');
    assertClean('emoji-in-code', 'a.js', '// ® registered mark');
    assertClean('emoji-in-code', 'a.js', '// ™ trademark');
  });
  test('flags emoji presentation and explicit emoji variation selectors (#680)', () => {
    assertFlags('emoji-in-code', 'a.js', '// ✅ done');
    assertFlags('emoji-in-code', 'a.go', '// 🚀 launch');
    assertFlags('emoji-in-code', 'a.js', '// ↔️ both directions');
    assertFlags('emoji-in-code', 'a.java', '// ▶️ start of the request path');
    assertFlags('emoji-in-code', 'a.dart', "print('♦️ copying assets');");
    assertFlags('emoji-in-code', 'a.js', '// ⚠️ warning');
    assertFlags('emoji-in-code', 'a.js', '// ©️ copyright emoji');
    assertFlags('emoji-in-code', 'a.js', '// 1️⃣ keycap');
  });
  test('flags emoji in Python, Rust, Go, C#, Java, Ruby and PHP log calls (#266, #492)', () => {
    assertFlags('emoji-in-code', 'app.py', 'logging.info("🚀 starting")');
    assertFlags('emoji-in-code', 'main.rs', 'println!("✅ ok");');
    assertFlags('emoji-in-code', 'main.rs', 'eprintln!("❌ failed");');
    assertFlags('emoji-in-code', 'Program.cs', 'Console.WriteLine("🚀 ready");');
    assertFlags('emoji-in-code', 'App.java', 'LOGGER.info("✅ loaded");');
    assertFlags('emoji-in-code', 'App.kt', 'Log.d("tag", "🔥 hot");');
    assertFlags('emoji-in-code', 'app.rb', 'puts "✅ done"');
    assertFlags('emoji-in-code', 'index.php', 'echo "🚀 hi";');
    assertFlags('emoji-in-code', 'main.rs', 'tracing::info!("🚀 start");');
    assertFlags('emoji-in-code', 'main.rs', 'warn!("🚀 slow");');
    assertFlags('emoji-in-code', 'main.go', 'slog.Info("🚀 start")');
    assertFlags('emoji-in-code', 'main.go', 'slog.InfoContext(ctx, "🚀 start")');
    assertFlags('emoji-in-code', 'App.java', 'System.out.printf("🚀 %s", name);');
    assertFlags('emoji-in-code', 'index.php', 'error_log("🚀 start");');
    assertFlags('emoji-in-code', 'app.rb', 'logger.info "🚀 start"');
    assertFlags('emoji-in-code', 'app.rb', "Rails.logger.warn '🚀 slow'");
    assertClean('emoji-in-code', 'app.py', 'logging.info("starting")');
    assertClean('emoji-in-code', 'main.rs', 'let icon = "🚀";');
    assertClean('emoji-in-code', 'main.go', 'icon := slog.String("icon", "🚀")');
    assertClean('emoji-in-code', 'app.js', 'const text = "info!(🚀)";');
    assertClean('emoji-in-code', 'deploy.sh', 'echo "🚀 Deploying"');
    assertClean('emoji-in-code', 'Dockerfile', 'RUN echo "✅ ok"');
  });
});

describe('em-dash', () => {
  test('is off by default (calibration)', () => {
    assert.ok(!ruleIds('README.md', [`Fast ${EM_DASH} and safe.`], DEFAULT_RULES).includes('em-dash'));
  });
  test('flags em dashes in code and markdown when on', () => {
    assertFlags('em-dash', 'a.js', `// fast ${EM_DASH} and safe`);
    assertFlags('em-dash', 'README.md', `Fast ${EM_DASH} and safe.`);
  });
  test('gives one finding per line', () => {
    const ids = ruleIds('README.md', [`a ${EM_DASH} b ${EM_DASH} c`]);
    assert.equal(ids.filter((id) => id === 'em-dash').length, 1);
  });
});

describe('buzzword', () => {
  test('flags buzzwords in comments and markdown', () => {
    assertFlags('buzzword', 'a.js', '// delve into the data');
    assertFlags('buzzword', 'a.py', '# a testament to good design');
    assertFlags('buzzword', 'README.md', "It's worth noting that this is fast.");
  });
  test('leaves code alone', () => {
    assertClean('buzzword', 'a.js', 'const seamlessMode = true;');
    assertClean('buzzword', 'a.js', 'const mode = "seamless";');
  });
  test('leaves normal prose and names alone (calibration)', () => {
    assertClean('buzzword', 'a.js', ' * work seamlessly within Express.');
    assertClean('buzzword', 'README.md', '- [Delve](https://github.com/derekparker/delve)');
  });
});

describe('every line', () => {
  test('skips lines longer than 1000 characters', () => {
    const long = 'debugger; ' + 'x'.repeat(1000);
    assert.deepEqual(ruleIds('a.js', [long]), []);
  });
  test('skips lines marked slop-check-ignore', () => {
    assert.deepEqual(ruleIds('a.js', ['debugger; // slop-check-ignore']), []);
    assert.deepEqual(ruleIds('a.js', ['debugger; // slop-check-ignore: test fixture']), []);
  });
  test('treats a trailing comment after an empty catch brace as an explanation (#673)', () => {
    assert.deepEqual(ruleIds('a.java', ['try { close(); } catch (Exception e) {} // already closed, nothing to do']), []);
    assert.deepEqual(ruleIds('a.dart', ['try { close(); } catch (e) {} // ignore: empty_catches']), []);
    assert.deepEqual(ruleIds('a.dart', ['} catch (e) {', '} // ignore: empty_catches']), []);
    assert.deepEqual(ruleIds('a.java', ['catch (Exception e)', '{', '} // intentional']), []);
    assert.deepEqual(ruleIds('a.java', ['try { close(); } catch (Exception e) {}']), ['empty-catch']);
    assert.deepEqual(ruleIds('a.dart', ['try { close(); } catch (e) {}']), ['empty-catch']);
    assert.deepEqual(ruleIds('a.dart', ['} catch (e) {', '}']), ['empty-catch']);
    assert.deepEqual(ruleIds('a.java', ['catch (Exception e)', '{', '}']), ['empty-catch']);
    assert.deepEqual(ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore debug-leftover']), ['empty-catch']);
    // These comments are about other code, not about the ignored error.
    assert.deepEqual(ruleIds('a.java', ['} catch (Exception e) {', '} finally { // close the file']), ['empty-catch']);
    assert.deepEqual(ruleIds('a.java', ['try { close(); /* flush */ } catch (Exception e) {}']), ['empty-catch']);
  });
  test('skips comma- or space-separated rule ids after slop-check-ignore', () => {
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore debug-leftover empty-catch']),
      [],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore debug-leftover, empty-catch']),
      [],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore debug-leftover empty-catch, restating-comment']),
      [],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore debug-leftover,']),
      ['empty-catch'],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore debug-leftover, empty-catch,']),
      [],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore empty-catch fixture data']),
      ['debug-leftover'],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore empty-catch because of a fixture']),
      ['debug-leftover'],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore empty-catch unknown-rule debug-leftover']),
      ['debug-leftover'],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore empty-catch, typo-rule, debug-leftover']),
      [],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore empty-catch, the debug-leftover is fine']),
      ['debug-leftover'],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore empty-catch, typo-rule debug-leftover']),
      ['debug-leftover'],
    );
    assert.deepEqual(
      ruleIds('a.js', ['try { console.debug(1); } catch (e) {} // slop-check-ignore empty-catch,typo,debug-leftover']),
      [],
    );
    assert.deepEqual(
      ruleIds('a.md', [`supercharge ${EM_DASH} text <!-- slop-check-ignore buzzword em-dash -->`]),
      [],
    );
    assert.deepEqual(
      ruleIds('a.md', [`supercharge ${EM_DASH} text <!-- slop-check-ignore buzzword em-dash-->`]),
      [],
    );
    assert.deepEqual(
      ruleIds('a.md', [`supercharge ${EM_DASH} text <!-- slop-check-ignore buzzword-->`]),
      ['em-dash'],
    );
    assert.deepEqual(
      ruleIds('a.md', [`supercharge ${EM_DASH} text <!-- slop-check-ignore-->`]),
      [],
    );
  });
  test('skips a whole file marked slop-check-ignore-file (#49)', () => {
    assert.deepEqual(ruleIds('a.js', ['debugger;', '// slop-check-ignore-file', 'const k = "YOUR_API_KEY";']), []);
  });
  test('skips lines between slop-check-ignore-start and slop-check-ignore-end (#49)', () => {
    const lines = [
      'debugger;',
      '// slop-check-ignore-start',
      'debugger;',
      'const k = "YOUR_API_KEY";',
      '// slop-check-ignore-end',
      'const s = REPLACE_ME;',
    ];
    assert.deepEqual(ruleIds('a.js', lines), ['debug-leftover', 'placeholder-value']);
  });
  test('skips to end of file when slop-check-ignore-start has no end marker (#49)', () => {
    const lines = ['// slop-check-ignore-start', 'debugger;', 'const s = REPLACE_ME;'];
    assert.deepEqual(ruleIds('a.js', lines), []);
  });
  test('does not open an ignore block when start and end appear on the same line (#49)', () => {
    const lines = ['// slop-check-ignore-start and slop-check-ignore-end', 'debugger;'];
    assert.deepEqual(ruleIds('a.js', lines), ['debug-leftover']);
  });
  test('does not treat backticked or quoted marker names in docs as file or block directives (#49)', () => {
    assert.deepEqual(ruleIds('README.md', ['Add `slop-check-ignore-file` to skip.', 'It is a game-changer.']), ['buzzword']);
    assert.deepEqual(ruleIds('README.md', ['Use `slop-check-ignore-start` to begin.', 'It is a game-changer.']), ['buzzword']);
  });
  test('does not read prose or a string that names slop-check-ignore-file as a directive (#49)', () => {
    assert.deepEqual(ruleIds('a.js', ['// see slop-check-ignore-file for how to skip a file', 'debugger;']), ['debug-leftover']);
    assert.deepEqual(ruleIds('a.js', ['const n = "use slop-check-ignore-file here";', 'debugger;']), ['debug-leftover']);
    assert.deepEqual(ruleIds('README.md', ['Use **slop-check-ignore-file** to skip.', 'It is a game-changer.']), ['buzzword']);
  });
  test('reads a marker that starts its own line, as plain text files have no comment syntax (#49)', () => {
    assert.deepEqual(ruleIds('notes.txt', ['slop-check-ignore-file', 'It is a game-changer.']), []);
    assert.deepEqual(ruleIds('notes.txt', ['  slop-check-ignore-start', 'It is a game-changer.', 'slop-check-ignore-end', 'It is a game-changer.']), ['buzzword']);
  });
  test('does not open an ignore block on a look-alike word such as slop-check-ignore-startup (#49)', () => {
    assert.deepEqual(ruleIds('a.js', ['// slop-check-ignore-startup', 'debugger;']), ['debug-leftover']);
    assert.deepEqual(ruleIds('a.js', ['// slop-check-ignore-start', '// slop-check-ignore-endpoint', 'debugger;']), []);
  });
  test('still reads the markers after /*, *, # and <!-- openers (#49)', () => {
    assert.deepEqual(ruleIds('a.js', ['/* slop-check-ignore-start */', 'debugger;', ' * slop-check-ignore-end', 'debugger;']), ['debug-leftover']);
    assert.deepEqual(ruleIds('a.py', ['#slop-check-ignore-file', 'debugger;']), []);
    assert.deepEqual(ruleIds('README.md', ['<!-- slop-check-ignore-file -->', 'It is a game-changer.']), []);
  });
  test('also reads the markers after the --, --[[ and {- openers of SQL, Lua and Haskell (#49)', () => {
    const block = (open, close) => [
      `${open} slop-check-ignore-start ${close}`,
      'x = "YOUR_API_KEY"',
      `${open} slop-check-ignore-end ${close}`,
      'y = "YOUR_API_KEY"',
    ];
    assert.deepEqual(ruleIds('a.sql', block('--', '')), ['placeholder-value']);
    assert.deepEqual(ruleIds('a.lua', block('--[[', ']]')), ['placeholder-value']);
    assert.deepEqual(ruleIds('a.hs', block('{-', '-}')), ['placeholder-value']);
  });
  test('does not read a marker in a string or code span that starts with a comment opener (#49)', () => {
    assert.deepEqual(ruleIds('a.js', ["const m = '// slop-check-ignore-file';", 'debugger;']), ['debug-leftover']);
    assert.deepEqual(ruleIds('a.js', ['const m = "/* slop-check-ignore-start */";', 'debugger;']), ['debug-leftover']);
    assert.deepEqual(ruleIds('README.md', ['Put `<!-- slop-check-ignore-file -->` at the top.', 'It is a game-changer.']), ['buzzword']);
  });
  test('a second slop-check-ignore-start inside a block does not nest: the first end closes it (#49)', () => {
    const lines = ['// slop-check-ignore-start', '// slop-check-ignore-start', 'debugger;', '// slop-check-ignore-end', 'debugger;'];
    assert.deepEqual(ruleIds('a.js', lines), ['debug-leftover']);
  });
  test('slop-check-ignore-file lists rule ids like slop-check-ignore does (#49)', () => {
    const body = ['try { f(); } catch (e) {}', 'debugger;', 'const k = "YOUR_API_KEY";'];
    assert.deepEqual(ruleIds('a.js', ['// slop-check-ignore-file empty-catch', ...body]), ['debug-leftover', 'placeholder-value']);
    assert.deepEqual(ruleIds('a.js', [...body, '// slop-check-ignore-file empty-catch debug-leftover']), ['placeholder-value']);
    assert.deepEqual(ruleIds('a.js', ['// slop-check-ignore-file empty-catch, typo-rule, debug-leftover', ...body]), ['placeholder-value']);
    assert.deepEqual(ruleIds('a.js', ['// slop-check-ignore-file empty-catch, the debug-leftover is fine', ...body]), ['debug-leftover', 'placeholder-value']);
    assert.deepEqual(ruleIds('a.js', ['// slop-check-ignore-file empty-catch', '// slop-check-ignore-file debug-leftover', ...body]), ['placeholder-value']);
    assert.deepEqual(ruleIds('a.js', ['// slop-check-ignore-file: generated', ...body]), []);
    assert.deepEqual(ruleIds('a.md', ['<!-- slop-check-ignore-file buzzword -->', 'It is a game-changer.', 'It is cutting-edge.']), []);
  });
  test('slop-check-ignore-start lists rule ids like slop-check-ignore does (#49)', () => {
    const lines = [
      '// slop-check-ignore-start empty-catch, typo-rule, debug-leftover',
      'try { f(); } catch (e) {}',
      'debugger;',
      'const k = "YOUR_API_KEY";',
      '// slop-check-ignore-end',
      'debugger;',
    ];
    assert.deepEqual(ruleIds('a.js', lines), ['placeholder-value', 'debug-leftover']);
    lines[0] = '// slop-check-ignore-start empty-catch, the debug-leftover is fine';
    assert.deepEqual(ruleIds('a.js', lines), ['debug-leftover', 'placeholder-value', 'debug-leftover']);
  });
  test('a file marker with rule ids and a block marker with rule ids add up (#49)', () => {
    const lines = [
      '// slop-check-ignore-file empty-catch',
      '// slop-check-ignore-start debug-leftover',
      'try { f(); } catch (e) {}',
      'debugger;',
      'const k = "YOUR_API_KEY";',
      '// slop-check-ignore-end',
      'debugger;',
    ];
    assert.deepEqual(ruleIds('a.js', lines), ['placeholder-value', 'debug-leftover']);
  });
  test('skips files of unknown type', () => {
    assert.deepEqual(ruleIds('a.xyz', ['debugger;']), []);
  });
  test('findings carry file, line, weight and message', () => {
    const file = { path: 'a.js', lines: [{ number: 7, text: 'debugger;' }] };
    assert.deepEqual(checkFile(file, DEFAULT_RULES), [
      { rule: 'debug-leftover', weight: 3, message: 'Debug output left behind.', file: 'a.js', line: 7 },
    ]);
  });
});

describe('speed', () => {
  test('an unclosed quote followed by many escapes finishes fast', () => {
    const line = `const USAGE: &'static str = "Usage:${'\\n  -x'.repeat(22)}`;
    const start = performance.now();
    ruleIds('main.rs', [line]);
    assert.ok(performance.now() - start < 100, `took ${performance.now() - start} ms`);
  });
});

describe('placeholder-test', () => {
  test('flags assert.ok(true), toStrictEqual(true) and Chai literal true assertions (#748)', () => {
    for (const line of [
      "test('a', () => { assert.ok(true); });",
      "test('b', () => { assert(true); });",
      "test('c', () => { assert.isTrue(true); });",
      "test('d', () => { expect(true).toStrictEqual(true); });",
      "test('e', () => { expect(true).to.be.true; });",
      "test('f', () => { expect(true).to.equal(true); });",
    ]) {
      assert.deepEqual(ruleIds('a.test.js', [line]), ['placeholder-test'], line);
      assert.deepEqual(ruleIds('a.js', [line]), [], `non-test: ${line}`);
    }
    for (const line of [
      "test('ok', () => { assert.ok(value); });",
      "test('reached', () => { assert(true, 'reached'); });",
      "test('prop', () => { expect(true).to.be.trueValue; });",
    ]) {
      assert.deepEqual(ruleIds('a.test.js', [line]), [], line);
    }
  });
  test('finds a test below an element that opens and closes on one line', () => {
    for (const element of ['<p>Hello</p>', '<p>{name}</p>', '<b>a</b><i>b</i>']) {
      const lines = ["it('shows it', () => {", `  render(${element});`, '});', "it('works', () => {", '  expect(true).toBe(true);', '});'];
      assert.deepEqual(ruleIds('a.test.tsx', lines), ['placeholder-test'], element);
    }
  });

  test('a line that is too long for the rules still counts for the lines below it', () => {
    const long = 'x'.repeat(1000);
    const below = ["it('works', () => {", '  expect(true).toBe(true);', '});', '// Let me check the value'];
    for (const line of [
      `const a = <p>press \` ${long}</p>;`,
      `const a = <p>files in src/* ${long}</p>;`,
      `const r = /[/*]|${long}/;`,
      `const a = <div>${'<i/>'.repeat(300)}</div>;`,
    ]) {
      assert.deepEqual(ruleIds('a.test.tsx', [line, ...below]), ['placeholder-test', 'narration-comment'], line.slice(0, 30));
    }
    const text = ['const a = (', `  <div>${'<i/>'.repeat(300)}<pre>`, '    expect(true).toBe(true);', '  </pre></div>', ');'];
    assert.deepEqual(ruleIds('a.test.tsx', text), []);
  });

  test('reads long tag-like lines quickly', () => {
    // Processor time, so other work on the machine cannot fail this test.
    const start = process.cpuUsage();
    for (const pattern of ['<a{(/[', '/><${a', '>/<a{', '/[', '<p>{', '=<a', '<a ', '{<a}', '<T,>(']) {
      ruleIds('a.test.tsx', [`${pattern.repeat(20000).slice(0, 40000)}&>`]);
    }
    const { user, system } = process.cpuUsage(start);
    const milliseconds = (user + system) / 1000;
    assert.ok(milliseconds < 1500, `took ${milliseconds} ms`);
  });

  test('flags a test that cannot fail (#186)', () => {
    assertFlags('placeholder-test', 'test/cart.test.js', '  expect(true).toBe(true);');
    assertFlags('placeholder-test', 'test/cart.test.ts', 'expect(true).toEqual(true)');
    assertFlags('placeholder-test', 'test/cart.test.js', 'expect(true).toBeTruthy();');
    assertFlags('placeholder-test', 'test/cart.test.js', "it('removes an item', () => {});");
    assertFlags('placeholder-test', 'test/cart.test.js', "test('adds', async () => {})");
    assertFlags('placeholder-test', 'test/test_cart.py', 'def test_total(): pass');
    // A trailing Python comment is an annotation, not a second statement (codex P2 on #199).
    assertFlags('placeholder-test', 'test/test_cart.py', 'def test_total(): pass  # pending');
    // Executable code after a leading block comment must still be inspected (codex P2 on #199).
    assertFlags('placeholder-test', 'test/cart.test.js', "/* note */ it('x', () => {});");
    assertFlags('placeholder-test', 'test/cart.test.js', '/* note */ expect(true).toBe(true);');
    assertClean('placeholder-test', 'test/cart.test.js', '/* note */ expect(result).toBe(true);');
    assertClean('placeholder-test', 'test/cart.test.js', '/* expect(true).toBe(true); */');
  });

  test('flags assertTrue(true) and similar in Java, Kotlin, C#, Go, Rust and Swift tests (#399)', () => {
    assertFlags('placeholder-test', 'src/CartTest.java', 'assertTrue(true);');
    assertFlags('placeholder-test', 'src/CartTest.kt', 'assertTrue(true)');
    assertFlags('placeholder-test', 'src/CartTests.cs', 'Assert.True(true);');
    assertFlags('placeholder-test', 'src/CartTests.cs', 'Assert.IsTrue(true);');
    assertFlags('placeholder-test', 'src/cart_test.go', 'assert.True(t, true)');
    assertFlags('placeholder-test', 'src/cart_test.go', 'require.True(t, true)');
    assertFlags('placeholder-test', 'MyAppTests/CartTests.swift', 'XCTAssertTrue(true)');
    assertFlags('placeholder-test', 'src/CartTests.swift', 'XCTAssertTrue(true)');
    const rust = ['#[cfg(test)]', 'mod tests {', '    #[test]', '    fn it_works() {', '        assert!(true);', '    }', '}'];
    assert.deepEqual(ruleIds('src/lib.rs', rust), ['placeholder-test']);
    assertClean('placeholder-test', 'src/Cart.java', 'assertTrue(true);');
    assertClean('placeholder-test', 'src/CartTest.java', 'assertTrue(true, isReady());');
    assertClean('placeholder-test', 'src/CartTest.java', 'assertTrue(trueValue);');
    assertClean('placeholder-test', 'src/CartTest.java', 'assertTrue(trueValue); // assertTrue(true)');
    assertClean('placeholder-test', 'src/CartTest.java', 'String s = "assertTrue(true)";');
    assertClean('placeholder-test', 'src/lib.rs', 'fn helper() { assert!(true); }');
  });
  test('distinguishes Rust assertions from raw strings in an inline test module', () => {
    const rust = ['#[cfg(test)]', 'mod tests {', '    const EXAMPLE: &str = r#"', '        assert!(true);', '    "#;', '    #[test]', '    fn it_works() {', '        assert!(true);', '    }', '}'];
    for (const enabled of [ALL_RULES, new Set(['placeholder-test'])]) {
      const file = { path: 'src/lib.rs', lines: rust.map((text, i) => ({ number: i + 1, text })) };
      assert.deepEqual(checkFile(file, enabled).filter(f => f.rule === 'placeholder-test').map(f => f.line), [8]);
    }
  });
  test('flags an empty test whose callback takes a parameter other than done (#487)', () => {
    assertFlags('placeholder-test', 'test/a.test.ts', 'it("saves the order", async ({ page }) => {});');
    assertFlags('placeholder-test', 'test/b.test.js', 'test("saves the order", t => {});');
    assertFlags('placeholder-test', 'test/b.test.js', 'test("saves the order", (t) => {});');
    assertClean('placeholder-test', 'test/b.test.js', 'it("x", (done) => {});');
    assertClean('placeholder-test', 'test/b.test.js', 'it("x", (t, done) => {});');
    assertClean('placeholder-test', 'test/b.test.js', 'it("x", cb => {});');
    assertClean('placeholder-test', 'test/b.test.js', 'it("x", function (_done) {});');
    assertFlags('placeholder-test', 'test/b.test.js', 'it("x", (isDone) => {});');
    assertClean('placeholder-test', 'test/b.test.js', 'it("x", (t) => { t.plan(1); });');
  });

  test('reads a long run of spaces in a test callback quickly', () => {
    const line = `it("x", (${' '.repeat(900)}`;
    const start = process.cpuUsage();
    for (let i = 0; i < 60; i += 1) assertClean('placeholder-test', 'test/b.test.js', line);
    const { user, system } = process.cpuUsage(start);
    assert.ok(user + system < 2_000_000, `took ${user + system} microseconds`);
  });

  test('flags a Python test whose whole body is assert True (#186)', () => {
    const flagged = (lines) => assert.deepEqual(ruleIds('test/test_cart.py', lines), ['placeholder-test'], lines.join('\n'));
    flagged(['def test_total():', '    assert True']);
    flagged(['def test_total():', '    assert True  # smoke test']);
    flagged(['async def test_total() -> None:', '    assert True', '', 'def test_other():', '    assert result']);
    flagged(['class TestCart:', '    def test_total(self):', '        assert True', '', '    def test_other(self):', '        assert result']);
  });

  test('leaves assert True outside a test body, and a test with more in it, alone (#186)', () => {
    const clean = (lines) => assert.deepEqual(ruleIds('test/test_cart.py', lines), [], lines.join('\n'));
    clean(['def helper():', '    assert True']);
    clean(['def simple_script():', '    assert True']);
    clean(['source = """', 'assert True', '"""']);
    clean(['assert True']);
    clean(['def test_total():', '    try:', '        assert True', '    except AssertionError:', '        fail()']);
    clean(['def test_total():', '    setup()', '    assert True']);
    clean(['def test_total():', '    assert True', '', '    assert result']);
    clean(['    @unittest.skip("later")', '    def test_total(self):', '        pass']);
    clean(['class Loader:', '    def test_total(self):', '        class Case:', '            def test_1(self): pass']);
  });

  test('does not stall on a test name full of escapes (#186)', () => {
    // Two alternatives in the name group could each eat a backslash, so a long
    // escaped name backtracked exponentially before the fix (codex P1).
    const name = `${'\\\\'.repeat(72)}`;
    const line = `it('${name}', () => { go(); });`;
    const start = performance.now();
    ruleIds('test/cart.test.js', [line]);
    assert.ok(performance.now() - start < 1000, `took ${performance.now() - start} ms`);
  });

  test('ignores a placeholder inside a fixture string or a trailing comment (#186)', () => {
    assertClean('placeholder-test', 'test/cart.test.js', "const input = 'expect(true).toBe(true)';");
    assertClean(
      'placeholder-test',
      'test/cart.test.js',
      'expect(result).toBe(true); // unlike expect(true).toBe(true)',
    );
    assertClean('placeholder-test', 'test/cart.test.js', 'const doc = "it(\'x\', () => {})";');
  });

  test('ignores placeholder assertions shown as JSX text but checks JSX expressions', () => {
    assertClean('placeholder-test', 'test/cart.test.tsx', 'render(<pre>expect(true).toEqual(true)</pre>);');
    assertClean('placeholder-test', 'test/cart.test.jsx', "render(<pre>it('x', () => {})</pre>);");
    assertFlags('placeholder-test', 'test/cart.test.tsx', 'render(<pre>{expect(true).toEqual(true)}</pre>);');
  });

  test('preserves JSX nesting across source lines (codex P2 on #199)', () => {
    const source = [
      'render(',
      '  <pre>',
      '    expect(true).toEqual(true)',
      '  </pre>',
      ');',
    ];
    const file = {
      path: 'test/cart.test.tsx',
      lines: source.slice(2, 3).map((text, index) => ({ number: index + 3, text })),
      sourceLines: source.map((text, index) => ({ number: index + 1, text })),
    };
    assert.deepEqual(checkFile(file, DEFAULT_RULES), []);
  });

  test('flags empty tests whose title is an interpolated template literal', () => {
    assertFlags('placeholder-test', 'test/cart.test.js', 'it(`case ${name}`, () => {});');
    assertFlags('placeholder-test', 'test/cart.test.js', 'test(`a ${x} b ${y}`, async function () {});');
    assertClean('placeholder-test', 'test/cart.test.js', 'it(`case ${name}`, () => { run(); });');
    assertClean('placeholder-test', 'test/cart.test.js', 'it(name, () => {});');
    // A real test body with an empty callback must not be mistaken for the test callback.
    assertClean('placeholder-test', 'test/cart.test.js', "it('checks cart', () => { expect(result).toBe(true); visit({}, () => {}); });");
    assertClean('placeholder-test', 'test/cart.test.js', 'it(`case ${name}`, () => { expect(result).toBe(true); visit({}, () => {}); });');
  });

  test('ignores a placeholder inside a multiline template fixture (codex P2 on #199)', () => {
    const source = [
      'const fixture = `',
      'expect(true).toBe(true);',
      "it('x', () => {});",
      '`;',
    ];
    const file = {
      path: 'test/cart.test.js',
      lines: source.slice(1, 3).map((text, index) => ({ number: index + 2, text })),
      sourceLines: source.map((text, index) => ({ number: index + 1, text })),
    };
    assert.deepEqual(checkFile(file, DEFAULT_RULES), []);
  });

  test('stays quiet on a real assertion, a todo and a plain file (#186)', () => {
    assertClean('placeholder-test', 'test/cart.test.js', "expect(result).toBe(true);");
    // `true?` used to accept a variable named `tru`, whose value can be false
    // (codex P2 on #199).
    assertClean('placeholder-test', 'test/cart.test.js', 'expect(true).toBe(tru);');
    assertClean('placeholder-test', 'test/cart.test.js', 'expect(true).toEqual(truthy);');
    assertClean('placeholder-test', 'test/test_cart.py', 'assert result');
    assertClean('placeholder-test', 'test/cart.test.js', "it.todo('removes an item');");
    assertClean('placeholder-test', 'src/cart.py', 'assert True');
    assertClean('placeholder-test', 'src/cart.py', 'def test_total(): pass');
    assertClean('placeholder-test', 'src/cart.js', '  expect(true).toBe(true);');
    assertClean('placeholder-test', 'test/cart.test.js', "expect(value).toBeTruthy();");
  });
});

describe('chat-reply-markdown', () => {
  test('is on by default', () => {
    assert.deepEqual(ruleIds('README.md', ['I hope this helps!'], DEFAULT_RULES), ['chat-reply-markdown']);
  });

  test('flags chat replies pasted into Markdown', () => {
    assertFlags('chat-reply-markdown', 'README.md', 'Certainly! Here is the updated README:');
    assertFlags('chat-reply-markdown', 'README.md', "Here's the updated version of the file:");
    assertFlags('chat-reply-markdown', 'README.md', 'I hope this helps!');
    assertFlags('chat-reply-markdown', 'README.md', 'Let me know if you\'d like me to add more examples.');
    assertFlags('chat-reply-markdown', 'README.md', 'As an AI language model, I cannot run this code.');
  });

  test('does not flag ordinary Markdown prose', () => {
    assertClean('chat-reply-markdown', 'README.md', 'Of course, this is optional.');
    assertClean('chat-reply-markdown', 'README.md', "Let me check the install steps.");
    assertClean('chat-reply-markdown', 'README.md', "I've added a cache to the build step.");
    assertClean('chat-reply-markdown', 'README.md', '> I hope this helps, the cache is cleared.');
    assertClean('chat-reply-markdown', 'README.md', 'Here is the complete list of options.');
    assertClean('chat-reply-markdown', 'README.md', 'Here is the commit message:');
  });

  test('does not flag chat replies inside a code fence', () => {
    const lines = ['```', 'I hope this helps!', '```', 'I hope this helps!'];
    const flagged = ruleIds('README.md', lines).filter((id) => id === 'chat-reply-markdown');
    assert.equal(flagged.length, 1);
  });

  test('reads fences in list items and quotes, and inline code as no fence', () => {
    const flaggedLines = (lines) => checkFile({ path: 'README.md', lines: lines.map((text, i) => ({ number: i + 1, text })) },
      new Set(['chat-reply-markdown'])).map((finding) => finding.line);
    assert.deepEqual(flaggedLines(['- ```', '  Certainly! Done.', '  ```', 'Certainly! Done.']), [4]);
    assert.deepEqual(flaggedLines(['1. ~~~', '   Certainly! Done.', '   ~~~', 'Certainly! Done.']), [4]);
    assert.deepEqual(flaggedLines(['> ```', '> text', '> ```', 'Certainly! Done.']), [4]);
    assert.deepEqual(flaggedLines(['```npm test```', 'Certainly! Done.']), [2]);
  });

  test('a fence opened on an unchanged line still counts when the whole file is read', () => {
    const whole = ['```', 'I hope this helps!', '```'].map((text, index) => ({ number: index + 1, text }));
    const file = { path: 'README.md', lines: [{ number: 2, text: 'I hope this helps!' }], markerLines: whole };
    assert.ok(!checkFile(file, ALL_RULES).some((finding) => finding.rule === 'chat-reply-markdown'));
  });

  test('stays silent when the fence state is unknown (--stdin)', () => {
    const file = { path: 'README.md', lines: [{ number: 1, text: 'I hope this helps!' }], fenceKnown: false };
    assert.ok(!checkFile(file, ALL_RULES).some((finding) => finding.rule === 'chat-reply-markdown'));
  });

  test('does not flag chat replies in code files', () => {
    assertClean('chat-reply-markdown', 'a.js', '// I hope this helps!');
  });
});

test('flags only empty catch-all handlers in PowerShell and Swift', () => {
  for (const file of ['a.ps1', 'a.psm1']) {
    assertFlags('empty-catch', file, 'try { Get-Item $path } CATCH {}');
    assertClean('empty-catch', file, 'try { Get-Item $path } catch [System.IO.IOException] {}');
    assertClean('empty-catch', file, 'try { Get-Item $path } catch { <# expected #> }');
    assertClean('empty-catch', file, 'Write-Host "catch {}"');
  }
  assertFlags('empty-catch', 'a.swift', 'do { try save() } catch { }');
  assertFlags('empty-catch', 'a.swift', 'do { try save() } catch let error {}');
  assertClean('empty-catch', 'a.swift', 'do { try save() } catch CocoaError.fileNoSuchFile {}');
  assertClean('empty-catch', 'a.swift', 'do { try save() } catch let error as CocoaError {}');
  assertClean('empty-catch', 'a.swift', 'do { try save() } catch { /* already reported */ }');
  assertClean('empty-catch', 'a.swift', 'print("catch {}")');
});

test('debug-leftover still reads scripts in HTML and other languages, and every Python call (#466)', () => {
  assert.deepEqual(ruleIds('a.html', ['<script>', 'console.debug("x");', '</script>']), ['debug-leftover']);
  assertFlags('debug-leftover', 'a.rb', 'breakpoint()');
  assertFlags('debug-leftover', 'a.py', 'if breakpoint(): pass');
  assertFlags('debug-leftover', 'a.py', 'builtins.breakpoint()');
  assertClean('debug-leftover', 'a.py', 'def breakpoint():');
});

test('debug-leftover finds a Python call after `//`, which divides there (#466)', () => {
  assertFlags('debug-leftover', 'a.py', 'x = 1 // 2; breakpoint()');
});

test('comments inside C# verbatim and raw strings are text (#399)', () => {
  assert.deepEqual(ruleIds('A.cs', ['var s = @"', '// TODO: implement', 'C:\\";', '// TODO: implement']), ['placeholder-code']);
  assert.deepEqual(ruleIds('A.cs', ['var s = $@"', '// TODO: implement', '""x""', '";']), []);
  assert.deepEqual(ruleIds('A.cs', ['var s = @"a ""b', '// TODO: implement', '";', '// TODO: implement']), ['placeholder-code']);
  assert.deepEqual(ruleIds('A.cs', ['var s = @"""a""', '// TODO: implement', '";']), []);
  assert.deepEqual(ruleIds('A.cs', ['var s = """', '// TODO: implement', '""";', '// TODO: implement']), ['placeholder-code']);
  assertFlags('placeholder-code', 'A.cs', 'Run(@class, "x\\"y"); // TODO: implement');
});

test('a C# raw string ends at as many quotes as it starts with (#399)', () => {
  assert.deepEqual(ruleIds('A.cs', ['var s = """"', '    a """ b // TODO: implement', '    """";', '// TODO: implement']), ['placeholder-code']);
});

test('chat-citation reads HTML comments but not the page text (#396)', () => {
  assert.deepEqual(ruleIds('a.html', ['<!-- ' + 'turn0' + 'search3 -->']), ['chat-citation']);
  assert.deepEqual(ruleIds('a.html', ['<p>' + 'turn0' + 'search3</p>']), []);
});

test('strings in the new languages do not hide or invent comments (#395)', () => {
  const TODO = 'TODO: implement';
  const cases = [
    ['a.fs', ['let s = """', `// ${TODO}`, '"""', `// ${TODO}`], [4]],
    ['a.fs', ['let s = "a', `// ${TODO}`, 'b"', `// ${TODO}`], [4]],
    ['a.fs', [`let x' = f x' // ${TODO}`], [1]],
    ['a.fs', [`let f (a: 'T) = a // ${TODO}`], [1]],
    ['a.fs', [`let c = '"' // ${TODO}`], [1]],
    ['a.nim', [`let x = 10'i32 # ${TODO}`], [1]],
    ['a.nim', ['let s = """', `# ${TODO}`, '"""', `# ${TODO}`], [4]],
    ['a.nim', ['#[ a #[ b ]#', `${TODO} ]#`, 'let a = 1'], [2]],
    ['a.cr', ['q = <<-SQL', `# ${TODO}`, 'SQL', `# ${TODO}`], [4]],
    ['a.fish', ["set x 'a", `# ${TODO}`, "b'", `# ${TODO}`], [4]],
    ['a.gd', ['var s = """', `# ${TODO}`, '"""', `# ${TODO}`], [4]],
    ['a.wgsl', [`let a = 1; // ${TODO}`], [1]],
    ['a.metal', [`int a = 1; // ${TODO}`], [1]],
  ];
  for (const [path, text, expected] of cases) {
    const file = { path, lines: text.map((line, index) => ({ number: index + 1, text: line })) };
    const found = checkFile(file, new Set(['placeholder-code'])).map((finding) => finding.line);
    assert.deepEqual(found, expected, `${path}: ${text[0]}`);
  }
});

test('the catch and debug rules stay off for the new languages (#395)', () => {
  assert.deepEqual(ruleIds('a.nim', ['breakpoint()']), []);
  assert.deepEqual(ruleIds('a.fs', ['debugger;', 'try { } catch (e) {}']), []);
});

test('an escaped quote in fish and a quote in an F# comment open no string (#395)', () => {
  assert.deepEqual(ruleIds('a.fish', ["echo it\\'s \\\"fine", '# TODO: implement']), ['placeholder-code']);
  assert.deepEqual(ruleIds('a.fs', ['(* a " quote', '   and more *)', 'let y = (*) 2 3', '// TODO: implement']), ['placeholder-code']);
});

test('strings in schema and build files do not hide or invent comments (#394)', () => {
  const TODO = 'TODO: implement';
  const cases = [
    ['a.graphql', ['"""', `# ${TODO}`, '"""', `# ${TODO}`], [4]],
    ['a.graphql', ['"""It\'s one line"""', `type A # ${TODO}`], [2]],
    ['a.bicep', ["var s = '''", `// ${TODO}`, "'''", `// ${TODO}`], [4]],
    ['a.bicep', [`var s = 'it\\'s' // ${TODO}`], [1]],
    ['a.cmake', ['set(x [=[', `# ${TODO}`, ']=])', `# ${TODO}`], [4]],
    ['a.cmake', ['set(x "a', `# ${TODO}`, '")', `# ${TODO}`], [4]],
    ['a.cmake', ['#[[', '"', ']]', `# ${TODO}`], [4]],
    ['a.cmake', [`message(don't) # ${TODO}`], [1]],
    ['a.hcl', ['x = <<EOT', `# ${TODO}`, 'EOT', `# ${TODO}`], [4]],
  ];
  for (const [path, text, expected] of cases) {
    const file = { path, lines: text.map((line, index) => ({ number: index + 1, text: line })) };
    const found = checkFile(file, new Set(['placeholder-code'])).map((finding) => finding.line);
    assert.deepEqual(found, expected, `${path}: ${text[0]}`);
  }
});

test('disclaimer-comment leaves the version file header that CMake writes alone (#394)', () => {
  assertClean('disclaimer-comment', 'a.cmake', '# This is a basic version file for the Config-mode of find_package().');
  assertFlags('disclaimer-comment', 'a.cmake', '# This is a basic version of the check.');
});

test('an escaped quote in CMake opens no string (#394)', () => {
  assert.deepEqual(ruleIds('a.cmake', ['set(X -DA=\\"b)', '# TODO: implement']), ['placeholder-code']);
});

describe('secret-fallback', () => {
  test('flags a secret read from the environment with a literal fallback', () => {
    assertFlags('secret-fallback', 'a.js', "const secret = process.env.JWT_SECRET || 'your-secret-key';");
    assertFlags('secret-fallback', 'a.ts', 'const key = process.env.SESSION_SECRET ?? "dev-secret";');
    assertFlags('secret-fallback', 'a.js', "const t = process.env['API_TOKEN'] || 'abc123';");
    assertFlags('secret-fallback', 'a.py', "SECRET_KEY = os.environ.get('SECRET_KEY', 'supersecret')");
    assertFlags('secret-fallback', 'a.py', "key = os.getenv('API_KEY', 'x1')");
    assertFlags('secret-fallback', 'a.rb', "key = ENV.fetch('API_TOKEN', 'abc123')");
    assertFlags('secret-fallback', 'a.rb', 'pass = ENV["CERTIFICATE_PASSWORD"] || "default"');
    assertFlags('secret-fallback', 'a.js', "const k = process.env.PRIVATE_KEY || 'key';");
  });
  test('leaves fallbacks the app can check, and non-secret names, alone', () => {
    assertClean('secret-fallback', 'a.js', "const secret = process.env.JWT_SECRET || '';");
    assertClean('secret-fallback', 'a.js', 'const secret = process.env.JWT_SECRET || null;');
    assertClean('secret-fallback', 'a.js', 'const secret = process.env.JWT_SECRET ?? undefined;');
    assertClean('secret-fallback', 'a.js', "const ttl = process.env.TOKEN_TTL || '3600';");
    assertClean('secret-fallback', 'a.js', "const min = process.env.PASSWORD_MIN_LENGTH || '8';");
    assertClean('secret-fallback', 'a.py', "os.environ.get('PASSWORD_MIN_LENGTH', '8')");
    assertClean('secret-fallback', 'a.js', "// process.env.JWT_SECRET || 'x'");
  });
  test('flags the other spellings of a fallback', () => {
    assertFlags('secret-fallback', 'a.js', 'const secret = process.env.JWT_SECRET || `dev`;');
    assertFlags('secret-fallback', 'a.ts', "const secret = process.env.JWT_SECRET! || 'dev';");
    assertFlags('secret-fallback', 'a.js', "const secret = process.env?.['JWT_SECRET'] ?? 'dev';");
    assertFlags('secret-fallback', 'a.js', "const auth = `Bearer ${process.env.API_TOKEN || 'dev'}`;");
    assertFlags('secret-fallback', 'a.py', "key = os.environ.get('SECRET_KEY') or 'dev'");
    assertFlags('secret-fallback', 'a.py', "key = getenv('SECRET_KEY', default='dev')");
    assertFlags('secret-fallback', 'a.rb', "key = ENV.fetch('API_TOKEN') { 'dev' }");
    assertFlags('secret-fallback', 'a.rb', "ENV['API_TOKEN'] ||= 'dev'");
    assertFlags('secret-fallback', 'a.js', "process.env.JWT_SECRET ??= 'dev';");
    assertClean('secret-fallback', 'a.js', 'const secret = process.env.JWT_SECRET || ``;');
    assertClean('secret-fallback', 'a.py', "key = os.environ.get('SECRET_KEY') or ''");
    assertClean('secret-fallback', 'a.rb', "key = ENV.fetch('API_TOKEN') { raise 'API_TOKEN is not set' }");
  });
  test('leaves a trailing comment and a message that only names the code alone', () => {
    assertClean('secret-fallback', 'a.js', "load(); // was process.env.JWT_SECRET || 'dev'");
    assertClean('secret-fallback', 'a.py', "load()  # was os.getenv('SECRET_KEY', 'dev')");
    assertClean('secret-fallback', 'a.js', 'fail("do not write process.env.JWT_SECRET || \'dev\'");');
    assertClean('secret-fallback', 'a.js', 'fail("{ process.env.JWT_SECRET || \'dev\' }");');
    assertClean('secret-fallback', 'a.js', "fail(`do not write process.env.JWT_SECRET || 'dev'`);");
    assertClean('secret-fallback', 'a.js', "load(/* process.env.JWT_SECRET || 'dev' */);");
  });
  test('finds the code next to a comment or a message, also when they hold the same text', () => {
    assertFlags('secret-fallback', 'a.js', "sign(/* don't log */ process.env.JWT_SECRET || 'dev');");
    assertFlags('secret-fallback', 'a.js', "const secret = process.env.JWT_SECRET || 'dev'; // was process.env.JWT_SECRET || 'dev'");
    assertFlags('secret-fallback', 'a.js', "log(\"process.env.JWT_SECRET || 'x'\"); use(process.env.JWT_SECRET || 'dev');");
    assertFlags('secret-fallback', 'a.rb', 'auth = "Bearer #{ENV[\'API_TOKEN\'] || \'dev\'}"');
  });
  test('leaves a fallback that is not written in the code alone', () => {
    assertClean('secret-fallback', 'a.js', 'const secret = process.env.JWT_SECRET || `${config.secret}`;');
    assertClean('secret-fallback', 'a.rb', 'key = ENV["API_TOKEN"] || "#{config.token}"');
  });
  test('leaves tests and examples alone, and gives one finding for a placeholder value', () => {
    assertClean('secret-fallback', 'test/a.js', "const secret = process.env.JWT_SECRET || 'x';");
    assertClean('secret-fallback', 'examples/a.js', "const secret = process.env.JWT_SECRET || 'x';");
    assertClean('secret-fallback', 'a.js', "const secret = process.env.JWT_SECRET || 'changeme';");
  });
  test('flags process.env destructuring defaults and leaves non-defaults and other objects alone (#427)', () => {
    assertFlags('secret-fallback', 'a.js', "const { JWT_SECRET = 'dev' } = process.env;");
    assertFlags('secret-fallback', 'a.js', 'const { PORT = "3000", JWT_SECRET: secret = "dev" } = process.env;');
    assertFlags('secret-fallback', 'a.js', "let { ['API_KEY']: apiKey = `dev` } = process.env;");
    assertFlags('secret-fallback', 'a.ts', "const { JWT_SECRET = 'dev' } = process.env as NodeJS.ProcessEnv;");
    assertFlags('secret-fallback', 'a.js', "const { JWT_SECRET = 'dev' } = process?.env ?? {};");
    assertClean('secret-fallback', 'a.js', "const { JWT_SECRET = 'dev' } = process.env.config;");
    assertClean('secret-fallback', 'a.js', "const { JWT_SECRET = '' } = process.env;");
    assertClean('secret-fallback', 'a.js', 'const { JWT_SECRET } = process.env;');
    assertClean('secret-fallback', 'a.js', "const { JWT_SECRET = 'dev' } = options;");
    assertClean('secret-fallback', 'a.js', "const { TOKEN_TTL = '3600' } = process.env;");
    assertClean('secret-fallback', 'a.js', 'const { A = "{ JWT_SECRET = \'dev\' }" } = process.env;');
    assertClean('secret-fallback', 'a.js', 'const { JWT_SECRET = `${config.secret}` } = process.env;');
    assertClean('secret-fallback', 'a.js', "// const { JWT_SECRET = 'dev' } = process.env;");
  });
  test('flags TypeScript casts on process.env (#427)', () => {
    assertFlags('secret-fallback', 'b.ts', "const s = (process.env.JWT_SECRET as string) || 'dev';");
    assertFlags('secret-fallback', 'b.ts', "const s = (process.env.JWT_SECRET as string | undefined) ?? 'dev';");
    assertFlags('secret-fallback', 'b.ts', "const s = (process.env['API_TOKEN'] as string) || 'dev';");
    assertFlags('secret-fallback', 'b.ts', "const s = (<string>process.env.JWT_SECRET) || 'dev';");
    assertFlags('secret-fallback', 'b.ts', "const s = process.env.JWT_SECRET as string || 'dev';");
    assertClean('secret-fallback', 'b.ts', "const s = (process.env.JWT_SECRET as string) || '';");
    assertClean('secret-fallback', 'b.ts', "const s = (process.env.TOKEN_TTL as string) || '3600';");
    assertClean('secret-fallback', 'b.ts', "const s = readSecret(process.env.JWT_SECRET) || 'dev';");
    assertClean('secret-fallback', 'b.ts', "const s = readSecret((process.env.JWT_SECRET as string)) || 'dev';");
    assertClean('secret-fallback', 'b.ts', "const s = parse<string>(process.env.JWT_SECRET) || 'dev';");
    assertClean('secret-fallback', 'b.ts', "const s = read(process.env.JWT_SECRET as string,name || 'dev');");
    assertFlags('secret-fallback', 'b.ts', "const read = () =>(process.env.JWT_SECRET as string) || 'dev';");
    assertFlags('secret-fallback', 'b.ts', "const s = ENV['JWT_SECRET'] || 'dev';");
  });
  test('flags Vue and Svelte scripts while ignoring template and style blocks (#427)', () => {
    assert.deepEqual(
      ruleIds('c.vue', [
        '<template>',
        "  <p>const s = process.env.JWT_SECRET || 'dev';</p>",
        "  <p>{{ process.env.JWT_SECRET || 'dev' }}</p>",
        "  <div>x</div> <!-- process.env.JWT_SECRET || 'dev' -->",
        '</template>',
        '<script setup lang="ts">',
        "const s = process.env.JWT_SECRET || 'dev';",
        "const t = (process.env.API_TOKEN as string) ?? 'dev';",
        '</script>',
        '<style>',
        ".note::after { content: \"process.env.JWT_SECRET || 'dev'\"; }",
        '</style>',
      ]).filter((id) => id === 'secret-fallback'),
      ['secret-fallback', 'secret-fallback'],
    );
    assert.deepEqual(
      ruleIds('c.svelte', [
        '<script>',
        "  const { JWT_SECRET = 'dev' } = process.env;",
        '</script>',
        "<p>const s = process.env.JWT_SECRET || 'dev';</p>",
      ]).filter((id) => id === 'secret-fallback'),
      ['secret-fallback'],
    );
  });
  test('flags Python bytes fallbacks and leaves empty bytes alone (#427)', () => {
    assertFlags('secret-fallback', 'd.py', "k = os.getenv('SECRET_KEY', b'dev')");
    assertFlags('secret-fallback', 'd.py', 'k = os.environ.get("SECRET_KEY", b"dev")');
    assertFlags('secret-fallback', 'd.py', "k = os.environ.get('SECRET_KEY') or rb'dev'");
    assertFlags('secret-fallback', 'd.py', "k = getenv('API_KEY', default=br'dev')");
    assertClean('secret-fallback', 'd.py', "k = os.getenv('SECRET_KEY', b'')");
    assertClean('secret-fallback', 'd.py', "k = os.getenv('PASSWORD_MIN_LENGTH', b'8')");
  });
  test('flags Deno.env.get, Bun.env and non-VITE import.meta.env fallbacks (#760)', () => {
    assertFlags('secret-fallback', 'a.ts', 'const a = Deno.env.get("JWT_SECRET") ?? "dev-secret";');
    assertFlags('secret-fallback', 'a.ts', 'const b = Bun.env.JWT_SECRET || "dev-secret";');
    assertFlags('secret-fallback', 'a.ts', 'const c = import.meta.env.JWT_SECRET || "dev-secret";');
    assertFlags('secret-fallback', 'a.ts', 'const d = process.env.JWT_SECRET || "dev-secret";');
    assertClean('secret-fallback', 'a.ts', 'const e = import.meta.env.VITE_API_KEY || "public-key";');
    assertClean('secret-fallback', 'a.ts', 'const e = import.meta.env.PUBLIC_API_KEY || "public-key";');
    assertClean('secret-fallback', 'a.ts', 'const e = import.meta.env["VITE_API_KEY"] || "public-key";');
    assertFlags('secret-fallback', 'a.ts', 'const { JWT_SECRET = "dev-secret" } = Bun.env;');
    assertClean('secret-fallback', 'a.ts', 'const f = Deno.env.get("PORT") ?? "3000";');
    assertClean('secret-fallback', 'a.ts', 'const g = Bun.env.NODE_ENV || "development";');
    assertClean('secret-fallback', 'a.ts', 'const h = import.meta.env.MODE || "development";');
  });
  test('flags django-environ and python-decouple default= secret fallbacks (#754)', () => {
    assertFlags('secret-fallback', 'settings.py', 'SECRET_KEY = env("SECRET_KEY", default="django-insecure-abc")');
    assertFlags('secret-fallback', 'settings.py', "API_KEY = env.str('API_KEY', default='dev-key')");
    assertFlags('secret-fallback', 'settings.py', 'SECRET_KEY = config("SECRET_KEY", default="django-insecure-abc")');
    assertFlags('secret-fallback', 'settings.py', 'API_TOKEN = config("API_TOKEN", cast=str, default="abc")');
    assertClean('secret-fallback', 'settings.py', 'TOKEN = config("TOKEN")');
    assertClean('secret-fallback', 'settings.py', 'SECRET_KEY = env("SECRET_KEY")');
    assertClean('secret-fallback', 'settings.py', 'SECRET_KEY = env("SECRET_KEY", default="")');
    assertClean('secret-fallback', 'settings.py', 'TOKEN_TTL = config("TOKEN_TTL", default="60")');
    assertClean('secret-fallback', 'settings.js', 'const k = config("SECRET_KEY", default="abc")');
  });
  test('reads a config() call with many arguments quickly (#754)', () => {
    const start = performance.now();
    assertClean('secret-fallback', 'settings.py', `SECRET_KEY = config("SECRET_KEY"${', a'.repeat(200)})`);
    assert.ok(performance.now() - start < 1000);
  });
  test('reads a 10,000-character line quickly (#427)', () => {
    const rule = RULES.find((entry) => entry.id === 'secret-fallback');
    const file = { extension: 'ts', isTest: false, isExample: false };
    const lines = [
      `const x = "${"process.env.JWT_SECRET || 'dev'; ".repeat(350)}";`,
      `const { ${'A = "1", '.repeat(1200)}JWT_SECRET } = options;`,
      `const y = ${'('.repeat(5000)}${'<'.repeat(5000)};`,
      `const z = ${'process.env.JWT_SECRET as '.repeat(400)}string;`,
    ];
    const started = performance.now();
    for (const text of lines) {
      assert.ok(text.length >= 10000);
      assert.equal(rule.check({ text, comment: null, isCommentLine: false, file }), false);
    }
    const elapsedMs = performance.now() - started;
    assert.ok(elapsedMs < 1000, `took ${elapsedMs} ms`);
  });
});

test('debug-leftover catches debugger calls outside comments and strings', () => {
  for (const [file, call] of [
    ['A.cs', 'Debugger.Break();'],
    ['A.cs', 'System.Diagnostics.Debugger.Launch();'],
    ['a.go', 'runtime.Breakpoint()'],
    ['a.dart', 'debugger();'],
    ['a.ps1', 'Wait-Debugger'],
    ['a.ps1', 'Set-PSBreakpoint -Line 10 -Script a.ps1'],
    ['a.psm1', 'Wait-Debugger'],
  ]) {
    const marker = /\.psm?1$/.test(file) ? '#' : '//';
    assertFlags('debug-leftover', file, call);
    assertClean('debug-leftover', file, 'x = 1 ' + marker + ' ' + call);
    assertClean('debug-leftover', file, 'x = "' + call + '"');
  }
  assertClean('debug-leftover', 'a.go', 'x := 1 /* runtime.Breakpoint() */');
  assertClean('debug-leftover', 'A.cs', 'int x = 1; /* Debugger.Launch(); */');
  assertClean('debug-leftover', 'a.dart', 'void debugger() {}');
  assertClean('debug-leftover', 'a.dart', 'object.debugger();');
  assertClean('debug-leftover', 'a.ps1', 'Wait-DebuggerHelper');
  assert.deepEqual(ruleIds('a.dart', ['final text = """', 'debugger();', '""";']), []);
});

test('lint-escape distinguishes blanket PHP suppressions from named rules', () => {
  for (const file of ['a.php', 'a.phtml']) {
    for (const tag of ['phpcs:disable', 'phpcs:ignore', 'phpcs:ignoreFile', '@phpstan-ignore-line',
      '@phpstan-ignore-next-line legacy code', 'phpcs:ignore -- legacy code']) {
      assertFlags('lint-escape', file, '$x = 1; // ' + tag);
    }
    assertClean('lint-escape', file, '// phpcs:disable PSR1.Files.SideEffects');
    assertClean('lint-escape', file, '// @phpstan-ignore argument.type');
    assertClean('lint-escape', file, '$x = "// phpcs:ignore";');
  }
});

test('placeholder-test checks a lone unittest assertion in a test method', () => {
  const header = '    def test_price(self):';
  const empty = '        self.assertTrue(True)';
  const flags = (...body) => ruleIds('test_price.py', body).includes('placeholder-test');
  assert.ok(flags(header, empty));
  assert.ok(flags(header, '        self.assertTrue( True )  # temporary'));
  assert.ok(!flags(header, '        self.assertTrue(result)'));
  assert.ok(!flags(header, empty, '        check_price()'));
  assert.ok(!flags('    def helper(self):', empty));
});

test('lint-escape recognizes ALL in Kotlin annotation arguments', () => {
  for (const file of ['a.kt', 'a.kts']) {
    assertFlags('lint-escape', file, '@Suppress("ALL")');
    assertFlags('lint-escape', file, '@file:Suppress("UNUSED", "ALL", "DEPRECATION")');
    assertClean('lint-escape', file, '@Suppress("UNCHECKED_CAST")');
    assertClean('lint-escape', file, '// @Suppress("ALL")');
    assertClean('lint-escape', file, '@Suppress("UNUSED") val name = "ALL"');
  }
});

test('disclaimer-comment leaves teaching examples alone', () => {
  const line = '// In a real application you would check permissions.';
  for (const folder of ['examples', 'example', 'samples', 'sample', 'demo']) {
    assertClean('disclaimer-comment', folder + '/a.go', line);
  }
  assertFlags('disclaimer-comment', 'src/a.go', line);
});

test('restating-comment skips Ruby declaration docs but checks statements', () => {
  const flags = (...body) => ruleIds('a.rb', body).includes('restating-comment');
  assert.ok(!flags('# Create a text node', 'def create_text_node(string)'));
  assert.ok(!flags('# Version conflict error', 'class VersionConflictError < StandardError'));
  assert.ok(!flags('# Text tools', 'module TextTools'));
  for (const attr of ['attr_reader', 'attr_writer', 'attr_accessor']) {
    assert.ok(!flags('# User name', attr + ' :user_name'));
  }
  assert.ok(flags('# Save the user', 'user.save'));
});

test('restating-comment leaves Python Sphinx attribute documentation alone (#651)', () => {
  const flags = (file, ...lines) => ruleIds(file, lines).includes('restating-comment');
  assert.ok(!flags('a.py', '#: The default timeout.', 'DEFAULT_TIMEOUT = 10'));
  assert.ok(!flags('a.py', '    #: line number color', '    line_number_color = None'));
  assert.ok(flags('a.py', '# default timeout', 'DEFAULT_TIMEOUT = 10'));
  assert.ok(flags('a.py', '# : default timeout', 'DEFAULT_TIMEOUT = 10'));
  assert.ok(flags('a.rb', '#: default timeout', 'DEFAULT_TIMEOUT = 10'));
});

describe('source-code-fence', () => {
  const rule = new Set(['source-code-fence']);
  function findings(path, text, changed, fenceKnown = true) {
    const markerLines = text.map((text, index) => ({ number: index + 1, text }));
    const lines = changed ? markerLines.filter((line) => changed.includes(line.number)) : markerLines;
    return checkFile({ path, lines, markerLines: fenceKnown ? markerLines : null, fenceKnown }, rule)
      .map((finding) => finding.line);
  }
  test('flags only first and last non-blank fence lines', () => {
    const fence = '\x60\x60\x60';
    const source = ['', fence + 'ts', 'export const a = 1;', fence, ''];
    assert.deepEqual(findings('a.ts', source), [2, 4]);
    assert.deepEqual(findings('a.ts', source, [3, 4]), [4]);
    assert.deepEqual(findings('a.py', [fence + 'python', 'total = 1']), [1]);
    assert.deepEqual(findings('a.py', ['total = 1', fence]), [2]);
  });
  test('keeps Markdown examples, strings, interior fences and unknown file context quiet', () => {
    const fence = '\x60\x60\x60';
    assert.deepEqual(findings('README.md', [fence + 'ts', 'export const a = 1;', fence]), []);
    assert.deepEqual(findings('a.js', ['const md = \x60', fence + 'js', 'run();', fence, '\x60;']), []);
    assert.deepEqual(findings('a.py', ['def f():', '    """', '    ' + fence, '    f()', '    ' + fence, '    """']), []);
    assert.deepEqual(findings('a.ts', ['const a = 1;', fence, 'const b = 2;']), []);
    assert.deepEqual(findings('a.ts', [fence + 'ts'], undefined, false), []);
    assert.deepEqual(findings('test/fixtures/answer.ts', [fence + 'ts', 'run();', fence]), []);
  });
});
