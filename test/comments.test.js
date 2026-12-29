import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getComment, readHtmlComments, readTestCode, scanSlashBlock } from '../src/comments.js';
import { checkFile } from '../src/check.js';
import { RULES } from '../src/rules.js';

test('finds a slash comment at the start of a line', () => {
  assert.equal(getComment('// hi', 'slash'), 'hi');
  assert.equal(getComment('    //hi there', 'slash'), 'hi there');
});

test('finds a slash comment after code', () => {
  assert.equal(getComment('x = 1; // hi', 'slash'), 'hi');
});

test('finds comments after regex with quote characters', () => {
  assert.equal(
    getComment(`const quotes = /["']/; // I'll clean this up later`, 'slash'),
    "I'll clean this up later"
  );
});

test('finds comments after regex passed to replace', () => {
  assert.equal(
    getComment(
      `const text = value.replace(/'/g, "x"); // let me escape this`,
      'slash'
    ),
    'let me escape this'
  );
});

test('finds comments after regex with slashes inside character classes', () => {
  assert.equal(
    getComment(`const pattern = /[/"']/; // character class`, 'slash'),
    'character class'
  );
});

test('finds comments after regex with escaped slashes', () => {
  assert.equal(
    getComment(String.raw`const pattern = /foo\/bar/; // escaped slash`, 'slash'),
    'escaped slash'
  );
});

test('finds comments after division', () => {
  assert.equal(
    getComment('const half = total / 2; // division', 'slash'),
    'division'
  );
});

test('finds comments after regex following a comma', () => {
  assert.equal(
    getComment(`const result = fn(value, /["']/); // after comma`, 'slash'),
    'after comma'
  );
});

test('finds comments after regex following a colon', () => {
  assert.equal(
    getComment(`const config = { pattern: /["']/ }; // after colon`, 'slash'),
    'after colon'
  );
});

test('finds comments after regex at the start of a line', () => {
  assert.equal(
    getComment(`/["']/; // line start`, 'slash'),
    'line start'
  );
});

test('finds comments after regex following return', () => {
  assert.equal(
    getComment(`return /["']/; // returned regex`, 'slash'),
    'returned regex'
  );
});

test('does not mistake division after a property named return for regex', () => {
  assert.equal(
    getComment('const half = object.return / 2; // division', 'slash'),
    'division'
  );
});

test('ignores // inside a string', () => {
  assert.equal(getComment('url = "https://a.io"', 'slash'), null);
  assert.equal(getComment("fetch('http://x.io/a') // load", 'slash'), 'load');
});

test('finds block comment lines', () => {
  assert.equal(getComment(' * hi', 'slash'), 'hi');
  assert.equal(getComment('/* hi */', 'slash'), 'hi');
  assert.equal(getComment('/** hi', 'slash'), 'hi');
  assert.equal(getComment('{/* Header */}', 'slash'), 'Header');
  assert.equal(getComment('  {/* ... existing code ... */}  ', 'slash'), '... existing code ...');
});

test('a * glued to a name is code, not a block comment line (#34)', () => {
  assert.equal(getComment('*out = 0 // TODO: implement', 'slash'), 'TODO: implement');
  assert.equal(getComment('\t*p++;', 'slash'), null);
  assert.equal(getComment('*(ptr + 1) = 2;', 'slash'), null);
  // Doc comment lines still read as comments.
  assert.equal(getComment(' * hi', 'slash'), 'hi');
  assert.equal(getComment(' *', 'slash'), '');
  assert.equal(getComment(' **bold** text', 'slash'), 'bold** text');
  assert.equal(getComment(' */', 'slash'), '/');
});

test('finds hash comments and ignores # inside strings', () => {
  assert.equal(getComment('# hi', 'hash'), 'hi');
  assert.equal(getComment('x = 1  # hi', 'hash'), 'hi');
  assert.equal(getComment('color: "#fff"', 'hash'), null);
  assert.equal(getComment('#!/usr/bin/env python', 'hash'), null);
});

test('reads Make comments outside tab-prefixed recipes', () => {
  assert.equal(getComment('# build settings', 'hash', 'mk'), 'build settings');
  assert.equal(getComment('CC = cc # override in CI', 'hash', 'mk'), 'override in CI');
  assert.equal(getComment('\t# part of the recipe', 'hash', 'mk'), null);
  assert.equal(getComment('\tcc -o app main.c # shell text', 'hash', 'mk'), null);
});

test('finds dash comments', () => {
  assert.equal(getComment('-- hi', 'dash'), 'hi');
});

test('SQL reads block and line comments outside strings and optimizer hints', () => {
  const state = { quote: null, blockDepth: 0 };
  const read = (text) => getComment(text, 'dash', 'sql', state);
  assert.equal(read('SELECT id/* note */ FROM users;'), 'note');
  assert.equal(read("SELECT 'it''s /* not a comment */';"), null);
  assert.equal(read("SELECT '/*'; -- real comment"), 'real comment');
  assert.equal(read('SELECT /*+ INDEX(users idx) */ id FROM users;'), null);
  assert.equal(read('SELECT /*+ INDEX('), null);
  assert.equal(read('users idx) */ id FROM users;-- note'), 'note');
  assert.equal(read('-- /* line comment'), '/* line comment');
  assert.equal(read('SELECT 1;'), null);
  for (const extension of ['lua', 'hs']) {
    assert.equal(getComment('/* not a comment */', 'dash', extension), null);
  }
});

test('Haskell primes and promoted constructors leave trailing comments visible (#661)', () => {
  const read = line => getComment(line, 'dash', 'hs');
  assert.equal(read("total = foldl' (+) 0 xs -- sum"), 'sum');
  assert.equal(read("x'' = 1 -- value"), 'value');
  assert.equal(read("type Example = 'Just Int -- promoted"), 'promoted');
  assert.equal(read(`c = '"' -- quote`), 'quote');
  assert.equal(read("c = '-' -- dash"), 'dash');
  assert.equal(read(`text' = "a -- b"`), null);
  assert.equal(read(`text' = "a -- b" -- outside`), 'outside');
});

test('Terraform reads #, // and /* */ comments outside strings (#473)', () => {
  const cases = [
    ['# note', 'note'],
    ['// note', 'note'],
    ['/* note */', 'note'],
    ['/** note */', 'note'],
    ['count = 2 // note', 'note'],
    ['count = 2 /* note */', 'note'],
    ['ports = [80] /* http */ # note', 'note'],
    ['}// note', 'note'],
    ['}# note', 'note'],
    ['tags = {/* note */}', 'note'],
    ['source = "https://example.com" // note', 'note'],
    ['arn = "arn:aws:s3:::bucket/*" # note', 'note'],
    [String.raw`text = "a \" // b" // note`, 'note'],
    ['arn = "${format("%s /*", "a // b")} // c" // note', 'note'],
    ['text = "$${a" // note', 'note'],
    ['text = "${var.a /* note */}"', 'note'],
    ['source = "https://example.com"', null],
    ['arn = "arn:aws:s3:::bucket/*"', null],
    ['text = "a // b /* c # d"', null],
    ['arn = "${format("%s /*", "a // b")} // c"', null],
    ['text = "%{ if var.a != " // " }x%{ endif }"', null],
    ['half = var.size / 2', null],
    ['curl https://example.com', null],
    ['rm -rf /tmp/*', null],
  ];
  for (const extension of ['tf', 'tfvars']) {
    for (const [text, expected] of cases) {
      assert.equal(getComment(text, 'hash', extension), expected, `${extension}: ${text}`);
    }
  }
  assert.equal(getComment('// note', 'hash', 'toml'), null);
  assert.equal(getComment('/* note */', 'hash', 'yml'), null);
});

test('returns null when there is no comment', () => {
  assert.equal(getComment('const a = b - c;', 'slash'), null);
  assert.equal(getComment('a = b', 'hash'), null);
});
test('finds comments after regex following expression operators', () => {
  const cases = [
    [`const ok = flag && /["']/.test(s); // after and`, 'after and'],
    [`const ok = flag || /["']/.test(s); // after or`, 'after or'],
    [`const ok = !/["']/.test(s); // after not`, 'after not'],
    [`const f = () => /["']/; // arrow`, 'arrow'],
    [`const p = c ? /["']/ : /x/; // ternary`, 'ternary'],
    [`if (typeof x === "string" && /["']/.test(x)) {} // in if`, 'in if'],
    [`const n = [1, 2][/"'/.test(s) ? 0 : 1]; // index`, 'index'],
  ];

  for (const [code, expected] of cases) {
    assert.equal(getComment(code, 'slash'), expected);
  }
});

test('finds comments after regex following expression keywords', () => {
  const cases = [
    ['typeof /x/.test(s); // typeof', 'typeof'],
    ['case /x/: break; // case', 'case'],
    ['throw /x/; // throw', 'throw'],
    ['yield /x/; // yield', 'yield'],
    ['await /x/; // await', 'await'],
  ];

  for (const [code, expected] of cases) {
    assert.equal(getComment(code, 'slash'), expected);
  }
});

test('finds Rust comments after a lifetime', () => {
  assert.equal(
    getComment("fn first<'a>(items: &'a [u8]) -> &'a u8 { // Updated to use slices", 'slash', 'rs'),
    'Updated to use slices',
  );
  assert.equal(
    getComment("fn get<'static>(key: &'static str) { // load", 'slash', 'rs'),
    'load',
  );
});

test('Rust character literals do not start a comment', () => {
  assert.equal(getComment("let slash = '/'; // divide", 'slash', 'rs'), 'divide');
  assert.equal(getComment(String.raw`let quote = '\''; // escaped`, 'slash', 'rs'), 'escaped');
  assert.equal(getComment("let slash = '/';", 'slash', 'rs'), null);
});

test('finds Zig and Solidity doc and block comments', () => {
  assert.equal(getComment('// ... existing code ...', 'slash', 'zig'), '... existing code ...');
  assert.equal(getComment('/// ... existing code ...', 'slash', 'zig'), '... existing code ...');
  assert.equal(getComment('//! ... existing code ...', 'slash', 'zig'), '... existing code ...');
  assert.equal(getComment('/// @notice ... existing code ...', 'slash', 'sol'), '@notice ... existing code ...');
  assert.equal(getComment('/* ... existing code ... */', 'slash', 'sol'), '... existing code ...');
});

test('finds PowerShell line and <# #> block comments', () => {
  assert.equal(getComment('# ... existing code ...', 'hash', 'ps1'), '... existing code ...');
  assert.equal(getComment('<# ... existing code ... #>', 'hash', 'ps1'), '... existing code ...');
  assert.equal(getComment('$x = 1 <# ... existing code ... #>', 'hash', 'psm1'), '... existing code ...');
  assert.equal(getComment('$x = 1 <# note #> # ... existing code ...', 'hash', 'ps1'), '... existing code ...');
  assert.equal(getComment('$x = 1 <# note #> #', 'hash', 'ps1'), 'note');
  assert.equal(getComment('$s = "<# not a comment #>"', 'hash', 'ps1'), null);
  assert.equal(getComment(String.raw`$path = "C:\temp\" # ... existing code ...`, 'hash', 'ps1'), '... existing code ...');
  assert.equal(getComment('Write-Host `$x # ... existing code ...', 'hash', 'ps1'), '... existing code ...');
  assert.equal(getComment('# <# not a block', 'hash', 'ps1'), '<# not a block');
  assert.equal(getComment('#!/usr/bin/env pwsh', 'hash', 'ps1'), null);
});

test('PowerShell here-strings end only at a matching terminator in column one', () => {
  for (const [extension, quote, other] of [['ps1', '"', "'"], ['psm1', "'", '"']]) {
    const state = { quote: null, blockDepth: 0 };
    const read = (line) => getComment(line, 'hash', extension, state);
    assert.equal(read('$example = @' + quote + '  '), null);
    assert.equal(read('# your code here'), null);
    assert.equal(read(other + '@'), null);
    assert.equal(read('  ' + quote + '@'), null);
    assert.equal(read('<# not a block'), null);
    assert.equal(read(quote + '@ # after'), 'after');
    assert.equal(read('# your code here'), 'your code here');
  }
});

test('PowerShell lookalikes do not hide later comments', () => {
  for (const line of ['# @"', '<# @" #>', '$s = "user@"', '$s = @"text"@', 'Write-Host `@"', 'mail me@"']) {
    const state = { quote: null, blockDepth: 0 };
    getComment(line, 'hash', 'ps1', state);
    assert.equal(getComment('# real comment', 'hash', 'ps1', state), 'real comment', line);
  }
});

test('a PowerShell string or comment that ends in @" opens no here-string', () => {
  const samples = [
    ['$m = "write to us', 'at @"'],
    ["$m = 'first", "second @'"],
    ['$m = "intro', '', '@"'],
    ['$a = 1;# see @"'],
    ["foo()# see @'"],
    ['if ($a) {# like @"'],
  ];
  for (const sample of samples) {
    const state = { quote: null, blockDepth: 0 };
    for (const line of sample) getComment(line, 'hash', 'ps1', state);
    assert.equal(getComment('# real comment', 'hash', 'ps1', state), 'real comment', sample.join(' / '));
  }
});

test('a PowerShell here-string opens after a string that closed on a line above', () => {
  const state = { quote: null, blockDepth: 0 };
  const read = (line) => getComment(line, 'hash', 'ps1', state);
  for (const line of ['$m = "first', 'second"', '$x = @"', "it's one", '"@ + @"']) read(line);
  assert.equal(read('# your code here'), null);
  read('"@');
  assert.equal(read('# your code here'), 'your code here');
});

test('finds Julia line and nested #= =# block comments', () => {
  assert.equal(getComment('# ... existing code ...', 'hash', 'jl'), '... existing code ...');
  assert.equal(getComment('#= ... existing code ... =#', 'hash', 'jl'), '... existing code ...');
  assert.equal(getComment('x = 1 #= ... existing code ... =#', 'hash', 'jl'), '... existing code ...');
  assert.equal(getComment('x = 1 #= note =# # ... existing code ...', 'hash', 'jl'), '... existing code ...');
  assert.equal(getComment('#=#==#=# x = 1', 'hash', 'jl'), '#==#');
  assert.equal(getComment('#= outer #= inner =# ... existing code ... =#', 'hash', 'jl'), 'outer #= inner =# ... existing code ...');
  assert.equal(getComment('s = "#= not a comment =#"', 'hash', 'jl'), null);
  assert.equal(getComment("y = A' # ... existing code ...", 'hash', 'jl'), '... existing code ...');
  assert.equal(getComment("y = A'' # ... existing code ...", 'hash', 'jl'), '... existing code ...');
});

test('a leading ! is dropped from a Zig doc comment only', () => {
  assert.equal(getComment('//! Let me check', 'slash', 'zig'), 'Let me check');
  assert.equal(getComment('//! Let me check', 'slash', 'rs'), '! Let me check');
  assert.equal(getComment('//! Let me check', 'slash', 'js'), '! Let me check');
  assert.equal(getComment('//! Let me check', 'slash', 'sol'), '! Let me check');
});

test('a backtick in JSX text does not open a template literal', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('export const A = () => <p>Press the ` key</p>;', 'slash', 'jsx', state), null);
  assert.equal(state.quote, null);
  assert.equal(getComment('  // Let me check the total', 'slash', 'jsx', state), 'Let me check the total');
});

test('a backtick in JSX text does not hide comments in a .tsx file either', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  getComment('const A = () => <p>Press the ` key</p>;', 'slash', 'tsx', state);
  assert.equal(state.quote, null);
  assert.equal(getComment('const b = 2; // let me check this', 'slash', 'tsx', state), 'let me check this');
});

test("an arrow function's > does not make a template literal JSX text", () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  getComment('const f = () => `first', 'slash', 'tsx', state);
  assert.equal(state.quote, '`', 'the template literal after => must open');
  assert.equal(getComment('second`; // keep me', 'slash', 'tsx', state), 'keep me');
});

test('a backtick in JSX text pairs across lines', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('const A = () => <p>Press the ` key', 'slash', 'tsx', state), null);
  assert.equal(state.quote, null);
  assert.equal(getComment('and the ` key again</p>;', 'slash', 'tsx', state), null);
  assert.equal(state.quote, null, 'the paired backtick must not open a string');
  assert.equal(getComment('const b = 2; // let me check this', 'slash', 'tsx', state), 'let me check this');
});

test('a template literal inside a JSX expression is not JSX text', () => {
  // `{` switches into JavaScript, so the backtick opens a template and the text
  // inside it is not a comment (codex P2 on #184).
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('const A = <p>{\` // Let me check\`}</p>;', 'slash', 'jsx', state), null);
  assert.equal(state.quote, null);
});

test('a JSX text pair does not eat the next template literal', () => {
  // Both backticks sit in JSX text, so the pending flag has to clear when the
  // pair completes (codex P2 on #184).
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('const A = <p>Use `npm test`</p>;', 'slash', 'jsx', state), null);
  assert.equal(state.quote, null);
  assert.equal(getComment('const t = `a', 'slash', 'jsx', state), null);
  assert.equal(state.quote, '`', 'the template in code must open');
  assert.equal(getComment('// inside`; // keep me', 'slash', 'jsx', state), 'keep me');
});

test('a TypeScript type argument is not a JSX tag', () => {
  // `<string>` follows an identifier, so the backtick opens a template literal
  // and its contents are not a comment (codex P2 on #184).
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('const xs = Array.of<string>(` // Let me check`);', 'slash', 'tsx', state), null);
  assert.equal(state.quote, null);
});

test('a comment marker inside JSX text is text too', () => {
  // The backticks are text, so the marker between them is text as well
  // (codex P2 on #184).
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('const A = <p>Example: `const x = 1; // Let me check`</p>;', 'slash', 'tsx', state), null);
  assert.equal(state.quote, null);
});

test('a tag inside a JavaScript string is not JSX text', () => {
  // The `<span>` sits in a string, so the comment after it is a real comment
  // (codex P2 on #184).
  assert.equal(getComment('const tag = "<span>"; // Let me check', 'slash', 'jsx'), 'Let me check');
});

test('an apostrophe in JSX text opens no string', () => {
  // The apostrophe and the backticks are text, so the comment after the closing
  // tag is a real comment (codex P2 on #184).
  assert.equal(getComment("const el = <p>it's fine</p>; // Let me check", 'slash', 'jsx'), 'Let me check');
  assert.equal(getComment("const A = <p>Use `it's` here</p>; // Let me check", 'slash', 'jsx'), 'Let me check');
});

test('a position inside a tag is not JSX text', () => {
  // The attribute holds a backtick; a position inside the opening tag must not
  // read as text, or the next template literal is taken for plain text and its
  // comment is dropped (codex P2 on #184).
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('const A = <p title="`">x</p>;', 'slash', 'tsx', state), null);
  assert.equal(getComment('const t = ` // Let me check`;', 'slash', 'tsx', state), null);
});

test('a block comment opener in JSX text stays text', () => {
  // The `/*` is rendered JSX text, not a JavaScript block comment; the real trailing
  // comment must stay visible (codex P2 on #184).
  assert.equal(
    getComment("const A = <p>Use `/*` for comments</p>; // Let me check", 'slash', 'jsx'),
    'Let me check',
  );
});

test('a commented brace inside a JSX expression does not end it early', () => {
  // The `}` inside the block comment must not be counted as the expression close,
  // or the real trailing comment is classified as JSX text (codex P2 on #184).
  assert.equal(
    getComment('const A = <p>{value /* } */ + 1 // Let me check', 'slash', 'jsx'),
    'Let me check',
  );
  // A regex literal containing a brace is skipped while balancing too.
  assert.equal(
    getComment('const A = <p>{/}/.test(x) + 1</p>; // Let me check', 'slash', 'jsx'),
    'Let me check',
  );
});

test('a comparison is not an opening tag', () => {
  // `a <b && b > 0` is code: the `&&` makes the body no attribute list, so the
  // trailing comment is a real comment (codex P2 on #184).
  assert.equal(getComment('const ok = a <b && b > 0; // Let me check', 'slash', 'jsx'), 'Let me check');
});

test('a JSX child tag name may start with _, $, or a Unicode letter', () => {
  // These are valid JSX identifier starts, so the child opening tag must balance
  // its closing tag and leave the parent text intact (codex P2 on #184).
  for (const name of ['_Child', '$Child', '\u00c9l\u00e8ve']) {
    const line = `const A = <p>" <${name}>child</${name}> "</p>; // Let me check`;
    assert.equal(getComment(line, 'slash', 'jsx'), 'Let me check', name);
  }
});

test('a JSX expression opener is kept in the code stream', () => {
  const code = readTestCode([{ number: 1, text: "render(<p>{fdescribe('suite', fn)}</p>);" }], 'jsx');
  assert.match(code[0], /\{fdescribe\("", fn\)/);
});

test('a closed child keeps its parent text', () => {
  // `<br />` ends the child, not the parent, so the apostrophe after it is text
  // and the comment after `</p>` is real (codex P2 on #184).
  assert.equal(
    getComment("const A = <p>Use <br />it's fine</p>; // Let me check", 'slash', 'jsx'),
    'Let me check',
  );
});

test('a block comment with a tag example hides no real comment', () => {
  // The commented `<p>` is not an open element, so the trailing comment is real
  // (codex P2 on #184).
  assert.equal(getComment('const n = 1; /* <p> */ // Let me check', 'slash', 'jsx'), 'Let me check');
  assert.equal(getComment('const n = 1; /* <p> */ // Let me check', 'slash', 'tsx'), 'Let me check');
});

test('a completed element leaves JavaScript, not text', () => {
  // After `/>` or `</span>` the element is closed, so the template literal is
  // code and its contents are not a comment (codex P2 on #184).
  for (const line of [
    'const xs = [<span />, ` // Let me check`];',
    'const xs = [<span>hi</span>, ` // Let me check`];',
  ]) {
    const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
    assert.equal(getComment(line, 'slash', 'tsx', state), null, line);
    assert.equal(state.quote, null, line);
  }
});

test('a template literal in code still carries to the next line', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('const text = `a ${b} c', 'slash', 'tsx', state), null);
  assert.equal(state.quote, '`');
  assert.equal(getComment('end`; // keep me', 'slash', 'tsx', state), 'keep me');});

function openTemplate(line, extension = 'tsx') {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  getComment(line, 'slash', extension, state);
  return state;
}

test('a tagged template after a call is not JSX text', () => {
  // `styled(Button)<Props>` holds a type argument, so its template carries to the next line.
  assert.equal(openTemplate('const B = styled(Button)<Props>`').quote, '`');
  assert.equal(openTemplate('const B = styled.div<Props>`').quote, '`');
  assert.equal(openTemplate("const B = styled('div')<Props>`").quote, '`');
});

test('a fragment holds JSX text too', () => {
  const state = openTemplate('const A = <>Press the ` key</>;');
  assert.equal(state.quote, null);
  assert.equal(getComment('const b = 2; // let me check this', 'slash', 'tsx', state), 'let me check this');
});

test('a backtick after an element that follows a word is JSX text', () => {
  const state = openTemplate('const A = <p>Hello<b>world</b> and ` key</p>;');
  assert.equal(state.quote, null);
});

test('a backtick in closed JSX text does not swallow the next template literal', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('const A = <p>Press the ` key</p>;', 'slash', 'tsx', state), null);
  assert.equal(getComment('const t = `', 'slash', 'tsx', state), null);
  assert.equal(state.quote, '`');
  assert.equal(getComment('// Let me check', 'slash', 'tsx', state), null);
  assert.equal(getComment('`;', 'slash', 'tsx', state), null);
  assert.equal(getComment('// real comment', 'slash', 'tsx', state), 'real comment');
});

test('a long line of tag-like text is read in linear time', () => {
  const line = 'x=<T,'.repeat(200);
  const start = process.hrtime.bigint();
  getComment(`${line} // note`, 'slash', 'tsx', { quote: null, interpolation: [], inBlock: false, heredocs: [] });
  const milliseconds = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(milliseconds < 100, `took ${milliseconds} ms`);
});

test('a generic arrow function after async or default is not a JSX tag', () => {
  assert.equal(openTemplate('const f = async <T,>(x: T) => `').quote, '`');
  assert.equal(openTemplate('export default <T,>(x: T) => `').quote, '`');
});

test('a backtick in JSX text before a comment does not swallow the next template literal', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('const A = <p>Press the ` key</p>; // note', 'slash', 'tsx', state), 'note');
  assert.equal(getComment('const t = `', 'slash', 'tsx', state), null);
  assert.equal(state.quote, '`');
});

test('Java text blocks keep escaped quotes and comment markers inside the string', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('String example = """ \t', 'slash', 'java', state), null);
  assert.equal(getComment('  \\""" // inside the block', 'slash', 'java', state), null);
  assert.equal(getComment('  /* also text */', 'slash', 'java', state), null);
  assert.equal(getComment('  """; // outside the block', 'slash', 'java', state), 'outside the block');
  assert.equal(state.quote, null);
});

test('same-line triple quotes do not carry Java text block state', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  for (const line of ['String example = """not a text block""";', 'String example = """unfinished']) {
    getComment(line, 'slash', 'java', state);
    assert.equal(state.quote, null, line);
    assert.equal(getComment('// real comment', 'slash', 'java', state), 'real comment');
  }
});

test('Scala triple-quoted strings keep line and block markers as text', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('val sample = """first line', 'slash', 'scala', state), null);
  assert.equal(state.quote, '"""');
  assert.equal(getComment('  // example marker', 'slash', 'scala', state), null);
  assert.equal(getComment('  /* example block marker', 'slash', 'scala', state), null);
  assert.equal(getComment('  """.stripMargin // real comment', 'slash', 'scala', state), 'real comment');
  assert.equal(state.quote, null);
});

test('Scala raw strings consume a closing run of quotes without backslash escapes', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('val sample = """starts here', 'slash', 'scala', state), null);
  assert.equal(getComment('  \\"""" // real comment', 'slash', 'scala', state), 'real comment');
  for (const end of ['"""', '""""', '"""""']) {
    const line = `val sample = """// example${end}; // real comment`;
    assert.equal(getComment(line, 'slash', 'scala', state), 'real comment', line);
  }
  assert.equal(getComment('val sample = "a // b"; // real comment', 'slash', 'scala', state), 'real comment');
  assert.equal(state.quote, null);
});

test('Rust raw strings keep markers inside matching hash delimiters', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('let sample = r##"first', 'slash', 'rs', state), null);
  assert.equal(getComment('  "# // inside the string', 'slash', 'rs', state), null);
  assert.equal(getComment('  /* inside the string */', 'slash', 'rs', state), null);
  assert.equal(getComment('  // inside the string', 'slash', 'rs', state), null);
  assert.equal(getComment(String.raw`  \"##; // outside the string`, 'slash', 'rs', state), 'outside the string');
  assert.equal(state.quote, null);
});

test('Rust raw byte and C strings and zero-hash raw strings close normally', () => {
  for (const prefix of ['r', 'br', 'cr']) {
    const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
    assert.equal(getComment(`let sample = ${prefix}"first`, 'slash', 'rs', state), null);
    assert.equal(getComment('// example marker', 'slash', 'rs', state), null);
    assert.equal(getComment(String.raw`\"; // outside the string`, 'slash', 'rs', state), 'outside the string');
    assert.equal(getComment(`let oneline = ${prefix}#"// inside"#; // outside`, 'slash', 'rs', state), 'outside');
    assert.equal(getComment('// next comment', 'slash', 'rs', state), 'next comment');
  }
});

test('Rust ordinary multiline strings still escape quotes', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('let sample = "first', 'slash', 'rs', state), null);
  assert.equal(getComment(String.raw`  \" // inside the string`, 'slash', 'rs', state), null);
  assert.equal(getComment('  // inside the string', 'slash', 'rs', state), null);
  assert.equal(getComment('  "; // outside the string', 'slash', 'rs', state), 'outside the string');
  assert.equal(state.quote, null);
});

test('Rust lifetimes, raw identifiers and character literals do not hide later comments', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment("fn example<'a>(name: &'a str) { // lifetime", 'slash', 'rs', state), 'lifetime');
  assert.equal(getComment("let r#type = '/'; // character", 'slash', 'rs', state), 'character');
  assert.equal(getComment("let quote = '\\''; // escaped character", 'slash', 'rs', state), 'escaped character');
  assert.equal(getComment('// real comment', 'slash', 'rs', state), 'real comment');
});

test('finds a comment written right after code with no space', () => {
  assert.equal(getComment('load();// Added error handling', 'slash', 'js'), 'Added error handling');
  assert.equal(getComment('if (ok) {// Added error handling', 'slash', 'js'), 'Added error handling');
  assert.equal(getComment('f(x)// Added error handling', 'slash', 'js'), 'Added error handling');
  assert.equal(getComment('load()# Added error handling', 'hash', 'py'), 'Added error handling');
  assert.equal(getComment('load();/* Added error handling */', 'slash', 'js'), 'Added error handling');
  assert.equal(getComment('.a { color: red; /* Added error handling */ }', 'css', 'css'), 'Added error handling');
  assert.equal(getComment('.a{color:red;/* Added error handling */}', 'css', 'css'), 'Added error handling');
  assert.equal(getComment('const u = "http://x.com";', 'slash', 'js'), null);
  assert.equal(getComment('url(//cdn.example.com/a.png)', 'slash', 'css'), null);
  assert.equal(getComment('msg = "a /* b";', 'slash', 'js'), null);
  assert.equal(getComment('msg = "a /* b"; x();', 'slash', 'js'), null);
  assert.equal(getComment('const t = `a /* b`;', 'slash', 'js'), null);
  const state = { quote: null, interpolation: [], inBlock: false };
  assert.equal(getComment('const t = `start', 'slash', 'js', state), null);
  assert.equal(getComment('still /* inside */ text`; load();', 'slash', 'js', state), null);
});

test('a # or /* inside a regex, a list or an interpolation is not a comment', () => {
  for (const [line, extension] of [
    ['names = %w[a,#{first}]', 'rb'],
    ['text.gsub!(/(\\S{#{length}})(?=\\S)/, "")', 'rb'],
    ['$marker = qq{#line 1};', 'pl'],
    ['path: http://example.com/{id}#top', 'yml'],
    ['x = ~w(a,#{first})', 'ex'],
  ]) {
    assert.equal(getComment(line, 'hash', extension), null, line);
  }
  assert.equal(getComment('const separator = /[;/*]/;', 'slash', 'js'), null);
  assert.equal(getComment('size = [1]# in bytes', 'hash', 'toml'), 'in bytes');
});

test('PHP reads # comments while keeping #[Attribute] and strings as code (#256)', () => {
  assert.equal(getComment('# Added error handling for the save call', 'slash', 'php'), 'Added error handling for the save call');
  assert.equal(getComment('$user->save(); # Added error handling', 'slash', 'php'), 'Added error handling');
  assert.equal(getComment('#note', 'slash', 'phtml'), 'note');
  assert.equal(getComment('#[Attribute]', 'slash', 'php'), null);
  assert.equal(getComment('$s = "color #fff";', 'slash', 'php'), null);
  assert.equal(getComment('$s = "# not a comment";', 'slash', 'php'), null);
});

test('a PHP # inside a word does not hide the real comment after it', () => {
  const state = { quote: null, interpolation: [], inBlock: false, heredocs: [] };
  assert.equal(getComment('It&#39;s <?php save(); // real comment', 'slash', 'php', state), 'real comment');
  assert.equal(getComment('a{color:red}#main{color:blue}', 'slash', 'php', state), null);
});

test('HTML comments are read after tags and quoted attributes remain text', () => {
  assert.equal(getComment('<p>a</p><!-- note -->', 'html'), 'note');
  assert.equal(getComment('<div><!-- note --></div>', 'html'), 'note');
  assert.equal(getComment('<p title=" <!-- not a comment -->">x</p>', 'html'), null);
  assert.equal(getComment("<p title=' <!-- not a comment -->'>x</p><!-- note -->", 'html'), 'note');
  assert.deepEqual(readHtmlComments('<!-- first --><!-- second --!>').comments, ['first', 'second']);
  assert.deepEqual(readHtmlComments("Don't read this as a quote<!-- note -->").comments, ['note']);
  const state = {};
  assert.deepEqual(readHtmlComments('<p title="', state).comments, []);
  assert.deepEqual(readHtmlComments('<!-- still attribute -->">x</p><!-- actual -->', state).comments, ['actual']);
});

test('an apostrophe in a tag or an unquoted value does not hide the comments after it', () => {
  for (const line of ["<b don't", "<a title=it's>", "1 <a don't care"]) {
    const state = {};
    readHtmlComments(line, state);
    assert.deepEqual(readHtmlComments('<!-- note -->', state).comments, ['note'], line);
  }
});

test('nested block comments in Swift and Dart end only at the outer close', () => {
  for (const ext of ['swift', 'dart']) {
    const inner = scanSlashBlock('/* outer /* inner */ still inside', 2, ext);
    assert.deepEqual(inner, { closeAt: -1, depth: 1 }, ext);
    const outer = scanSlashBlock('still inside */ // after', 0, ext, inner.depth);
    assert.equal(outer.depth, 0, ext);
    assert.equal(outer.closeAt, 13, ext);
  }
});

test('comments behind the closing */ of a multi-line block comment are read (#619)', () => {
  const defaultRules = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));
  const check = (path, texts) =>
    checkFile({ path, lines: texts.map((text, index) => ({ number: index + 1, text })) }, defaultRules);

  const cases = [
    ['add.c', ['/* Adds two', '   numbers. */ // Let me add this for you', 'int add(int a, int b);']],
    ['add.js', ['/* Adds two', '   numbers. */ add(1, 2); // Let me add this for you']],
    ['card.css', ['/* Card', '   styles */ .card { color: red; } /* Let me add this for you */']],
  ];
  for (const [path, texts] of cases) {
    const findings = check(path, texts);
    assert.equal(findings.length, 1, path);
    assert.equal(findings[0].rule, 'narration-comment', path);
    assert.equal(findings[0].line, 2, path);
  }

  // In C and CSS, a new block comment opening behind */ must be followed on subsequent lines.
  for (const [path, texts] of [
    ['follow.c', ['/* first', '   end */ /* second', '   Let me add this for you */']],
    ['follow.css', ['/* first', '   end */ .a { color: red; } /* second', '   Let me add this for you */']],
  ]) {
    const findings = check(path, texts);
    assert.equal(findings.length, 1, path);
    assert.equal(findings[0].rule, 'narration-comment', path);
    assert.equal(findings[0].line, 3, path);
  }

  // Comment markers inside a string behind */ stay text.
  assert.deepEqual(
    check('str.js', ['/* first', '*/ const s = "// Let me add this for you";']),
    []
  );
});

test('Starlark and Bazel files track triple-quoted strings (#756)', () => {
  const defaultRules = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));
  const check = (path, texts) =>
    checkFile({ path, lines: texts.map((text, index) => ({ number: index + 1, text })) }, defaultRules);

  assert.deepEqual(
    check('defs.bzl', ['DOC = """', '# Updated to use the new cache API', '"""', '# Updated to use the new cache API']).map((f) => [f.rule, f.line]),
    [['change-history-comment', 4]]
  );
  assert.deepEqual(
    check('BUILD', ['# Updated to use the new cache API']).map((f) => [f.rule, f.line]),
    [['change-history-comment', 1]]
  );
});

test('Dart raw strings treat backslashes as plain text (#674)', () => {
  const defaultRules = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));
  const check = (texts) =>
    checkFile({ path: 'a.dart', lines: texts.map((text, index) => ({ number: index + 1, text })) }, defaultRules);

  const findings = check([
    "final parts = path.split(r'\\'); // Updated to use the new cache API",
    'final dir = r"C:\\"; // Updated to use the new cache API',
    "final normal = 'it\\'s // Updated to use the new cache API';",
    "final word = bar'\\' // Updated to use the new cache API';",
  ]);
  assert.deepEqual(
    findings.map((finding) => [finding.rule, finding.line]),
    [
      ['change-history-comment', 1],
      ['change-history-comment', 2],
    ]
  );
});

test('apostrophes in plain YAML and Makefile values do not hide comments (#668)', () => {
  const defaultRules = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));
  const check = (path, texts) =>
    checkFile({ path, lines: texts.map((text, index) => ({ number: index + 1, text })) }, defaultRules);

  assert.deepEqual(
    check('ci.yml', [
      "- name: Don't skip tests # Updated to use the new cache API",
      '- name: Do run tests # Updated to use the new cache API',
    ]).map((f) => [f.rule, f.line]),
    [
      ['change-history-comment', 1],
      ['change-history-comment', 2],
    ]
  );

  assert.deepEqual(
    check('Makefile', [
      "MSG = can't stop # Updated to use the new cache API",
      'OK = stop # Updated to use the new cache API',
    ]).map((f) => [f.rule, f.line]),
    [
      ['change-history-comment', 1],
      ['change-history-comment', 2],
    ]
  );

  assert.deepEqual(
    check('a.yaml', [
      "a: 'x # Updated to use the new cache API'",
      'b: ["a # Updated to use the new cache API"]',
      'run: "echo a # Updated to use the new cache API"',
      'run: |',
      '  echo "Issue # Updated to use the new cache API"',
      "  cut -d' # Updated to use the new cache API' file",
    ]),
    []
  );

  // The quote after a shell option opens a string, so the comment behind it is read.
  assert.equal(check('ci.yml', ["  cut -d'#' -f1 file # Updated to use the new cache API"]).length, 1);
  assert.equal(check('Makefile', ["A = $(shell cut -d'#' -f1 file) # Updated to use the new cache API"]).length, 1);
});

test('Blade {{-- --}} comments are read in *.blade.php files only (#741)', () => {
  assert.equal(getComment('{{-- ... existing code ... --}}', 'slash', 'blade.php'), '... existing code ...');
  assert.equal(getComment('<p>ok</p> {{-- your code here --}}', 'slash', 'blade.php'), 'your code here');
  assert.equal(getComment('<p>ok</p>{{-- your code here --}}', 'slash', 'blade.php'), 'your code here');
  assert.equal(getComment("<p>It's ok</p> {{-- your code here --}}", 'slash', 'blade.php'), 'your code here');
  assert.equal(getComment('{{ $name }}', 'slash', 'blade.php'), null);
  assert.equal(getComment('{{ --$count }}', 'slash', 'blade.php'), null);
  assert.equal(getComment('{!! $html !!}', 'slash', 'blade.php'), null);
  assert.equal(getComment('{{-- ... existing code ... --}}', 'slash', 'php'), null);
  assert.equal(getComment('{{-- ... existing code ... --}}', 'slash', 'phtml'), null);

  const state = {};
  assert.equal(getComment('{{-- first', 'slash', 'blade.php', state), 'first');
  assert.equal(getComment('  ... existing code ...', 'slash', 'blade.php', state), '... existing code ...');
  assert.equal(getComment('  end --}}', 'slash', 'blade.php', state), 'end');
  assert.equal(getComment('{{ $name }}', 'slash', 'blade.php', state), null);
});

test('checkFile flags comment rules inside Blade {{-- --}} blocks without changing PHP files (#741)', () => {
  const defaultRules = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));
  const check = (path, texts) =>
    checkFile({ path, lines: texts.map((text, index) => ({ number: index + 1, text })) }, defaultRules);

  assert.deepEqual(
    check('resources/views/a.blade.php', [
      '<div>',
      '{{-- ... existing code ... --}}',
      '<p>ok</p> {{-- your code here --}}',
      '</div>',
    ]).map((f) => [f.rule, f.line]),
    [
      ['placeholder-code', 2],
      ['placeholder-code', 3],
    ],
  );

  assert.deepEqual(
    check('resources/views/multi.blade.php', [
      '<div>',
      '{{--',
      '  ... existing code ...',
      '  TODO: implement',
      '--}}',
      '<p>ok</p> {{-- note --}} {{-- your code here --}}',
      "<p>It's ok</p> {{-- start",
      '  your code here --}} <p>after</p>',
      '{{ $name }}',
      '{{ --$count }}',
      '{{-- dd($user) --}}',
      '<p>ok</p> {{-- var_dump($x); --}}',
      '</div>',
    ]).map((f) => [f.rule, f.line]),
    [
      ['placeholder-code', 3],
      ['placeholder-code', 4],
      ['placeholder-code', 6],
      ['placeholder-code', 8],
    ],
  );

  // PHP comments still work in Blade, and {{-- inside PHP strings or comments opens no Blade block.
  assert.deepEqual(
    check('resources/views/mixed.blade.php', [
      '<?php',
      '$open = "{{--";',
      '// Blade uses {{-- for comments',
      '$count = 1;',
      '// Updated to use the new cache API',
      '?>',
      '{{-- your code here --}}',
      '{{-- slop-check-ignore-next-line placeholder-code --}}',
      '{{-- ... existing code ... --}}',
    ]).map((f) => [f.rule, f.line]),
    [
      ['change-history-comment', 5],
      ['placeholder-code', 7],
    ],
  );

  // A diff hunk touching only an interior line of a multi-line Blade comment still flags via sourceLines.
  const whole = ['<div>', '{{--', '  ... existing code ...', '--}}', '</div>'].map((text, index) => ({ number: index + 1, text }));
  assert.deepEqual(
    checkFile({ path: 'resources/views/partial.blade.php', lines: [whole[2]], sourceLines: whole }, defaultRules).map((f) => [f.rule, f.line]),
    [['placeholder-code', 3]],
  );

  // Case-insensitive .BLADE.PHP works, while plain .php and .phtml stay unchanged.
  assert.deepEqual(
    check('resources/views/A.BLADE.PHP', ['{{-- ... existing code ... --}}']).map((f) => [f.rule, f.line]),
    [['placeholder-code', 1]],
  );
  for (const path of ['app/view.php', 'app/view.phtml']) {
    assert.deepEqual(
      check(path, [
        '<div>',
        '{{-- ... existing code ... --}}',
        '<p>ok</p> {{-- your code here --}}',
        '</div>',
      ]),
      [],
      path,
    );
  }
});

test('reads Blade {{-- --}} comments in .blade.php files without changing plain PHP (#741)', () => {
  const defaultRules = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));
  const check = (path, texts) =>
    checkFile({ path, lines: texts.map((text, index) => ({ number: index + 1, text })) }, defaultRules);

  assert.deepEqual(
    check('resources/views/a.blade.php', [
      '<div>',
      '{{-- ... existing code ... --}}',
      '<p>{{ $name }}</p> {{-- your code here --}}',
      '{{--',
      '  ... existing code ...',
      '--}}',
      '</div>',
    ]).map((f) => [f.rule, f.line]),
    [
      ['placeholder-code', 2],
      ['placeholder-code', 3],
      ['placeholder-code', 5],
    ]
  );

  assert.deepEqual(
    check('resources/views/a.blade.php', [
      '<p>{{ $name }}</p>',
      '{{-- clean comment --}}',
      '{{-- ok --}} <p>x</p> {{-- your code here --}}',
    ]).map((f) => [f.rule, f.line]),
    [['placeholder-code', 3]]
  );

  assert.deepEqual(
    check('app/Http/Controllers/UserController.php', [
      '<?php',
      '$x = "{{-- ... existing code ... --}}";',
    ]),
    []
  );
});
