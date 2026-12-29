# slop-check rules

Every rule looks at one added line, sometimes with the line right below it, and
answers yes or no. Weights feed the score: high = 5, medium = 3, low = 1.

Turn any rule on or off in `.slopcheckrc.json`:

```json
{ "rules": { "em-dash": "on", "restating-comment": "off" } }
```

This file is full of bad examples on purpose, so the repo's own config ignores it.

In commit messages, the checker skips a subject copied by Git, such as
`Revert "feat: supercharge the cache"`, `Reapply "..."`, or the title after
`fixup!`, `squash!` or `amend!`. It also skips lines starting with `>`,
text inside closed code fences (```` ``` ```` or `~~~`), and
text inside HTML `<blockquote>` tags that are closed. It still checks the author's own words
and trailers. For example, `revert the supercharge flag` still triggers
`buzzword`.

In Laravel Blade templates (`*.blade.php`), `{{-- ... --}}` blocks are read as comments in addition
to PHP comments, both inline and across lines, so comment rules such as `placeholder-code` apply to
them. Blade output expressions such as `{{ $name }}` stay markup, and ordinary `.php` files do not
change.

---

## empty-catch

High. On by default.

Catches a named `catch` block with nothing in it, an empty `.catch()` handler
on a discarded promise chain in JavaScript or TypeScript, a broad Python `except` (`except:`,
`except Exception:` or tuples such as `except (KeyError, Exception):`) that only says `pass`, an empty Go
`if err != nil` block, or a broad Ruby `rescue` (`rescue`, `rescue => e`,
`rescue StandardError => e`, `rescue Exception`) followed directly by `end`.

PowerShell and Swift use a bare `catch` for every error, so an empty one is
flagged. Swift's `catch let error {}` also discards every error. A typed
catch or a comment inside the block is left alone. A trailing comment right
after the closing brace (such as `// ignore: empty_catches`) is treated the
same way, while a `slop-check-ignore` marker still applies only to the rules it
names. In JavaScript, omitting
the binding in `catch {}` is treated as a deliberate choice. For example,
`catch [System.IO.IOException] {}` in PowerShell and
`catch CocoaError.fileNoSuchFile {}` in Swift are both left alone.

Why: the error disappears. When it fails in production there is no trace of it.

```js
// Bad
try { await save(user); } catch (error) {}

// Good
try {
  await save(user);
} catch (error) {
  logger.error('user.save_failed', { userId: user.id, error });
  throw error;
}
```

```js
// Bad
fetchUser(id).catch(() => {});

// Good
fetchUser(id).catch(handleError);
```

A comment immediately before or on an empty promise handler can explain a
deliberate ignore. A handler that returns a fallback value, such as
`() => null`, is also allowed.

The promise check skips held receivers and results after an assignment,
`return`, `yield` or an earlier arrow on the line. Calls inside an arrow
callback and `.catch()` on a held promise can therefore pass silently.

```go
// Bad
if err != nil {
}

// Good
if err != nil {
	return err
}
```

```ruby
# Bad
begin
  charge(card)
rescue => e
end

# Good
begin
  charge(card)
rescue => e
  logger.error(e)
  raise
end
```

Not flagged: `catch {}` without a name, a catch whose name says the error is
dropped on purpose (`_`, `_error`, `ignored`, as in `catch (ignored) {}`,
`catch (IOException ignored) {}` or `catch (_: IOException) {}`),
`except ImportError: pass`, and a Ruby
`rescue` with a specific error class (such as `rescue LoadError`) or a comment
explaining why the error is ignored. These are usually deliberate choices.

## focused-test

High. On by default.

Catches `describe.only()`, `it.only()`, `test.only()`, `context.only()`,
`suite.only()`, `test.describe.only()`, `fit()`, `fdescribe()`, and the
`{ only: true }` test option on `it`, `test`, `describe`, `suite` and
`Deno.test` in JavaScript and TypeScript test files.

In Ruby test files, the rule catches RSpec blocks starting with `fit`, `fdescribe`,
`fcontext`, `fspecify` or `fexample`. It also catches `:focus` and `focus: true`
on `it`, `describe`, `context`, `specify` and `example`, with or without `RSpec.`
in front, as in `RSpec.describe Cart, :focus do`. RSpec's
`config.filter_run_when_matching :focus` is fine.

In `_test.go` files, it catches Ginkgo's `FIt`, `FDescribe`, `FContext`, `FWhen`,
`FSpecify`, `FEntry` and `FDescribeTable`. Ginkgo already fails a focused run,
so this gives you a chance to catch it before running the suite.

Skipped and to-do tests aren't flagged. Sample files in a
`fixtures`, `__fixtures__` or `testdata` folder are skipped, because no test runner runs them.

Why: focusing a test or suite can make CI pass without running the other tests.

```js
// Bad
it.only('empties the cart', checkEmptyCart);

// Good
it('empties the cart', checkEmptyCart);
```

## placeholder-code

High. On by default.

Catches comments such as `// ... existing code ...`, `// ... rest of the code`,
`// ... (rest of the code remains the same)`, `// Rest of the code remains unchanged`,
`// [existing code]`, `// ... keep the rest as is`, `// TODO: implement`,
`// your code here` and `# implementation goes here`. Also catches Kotlin `TODO()`
stubs (in `.kt` and `.kts` files), C# `throw new NotImplementedException()`
stubs (in `.cs` files) and Go `panic("implement me")` and
`panic("TODO: implement")` stubs (in `.go` files) outside test files. A Go
`panic("unimplemented")` or `panic("not implemented")` is left alone, because
people write those on purpose for methods that must never run.

Also flags notes like `// error handling omitted for brevity`, `// imports elided
for clarity`, `// (code unchanged)`, `// implementation same as above` and
`// ... same as before ...`. These phrases are fine in documentation examples.
A sentence like `// The order is the same as before the sort`, or a prose
continuation like `// ... other props are passed through`, stays quiet.

Why: these come from pasting a chat answer that only showed part of the file, or
leaving an IDE-generated stub that compiles and fails at run time.

```js
// Bad
export function saveUser(user) {
  // ... existing code ...
}

// Good
export function saveUser(user) {
  return db.users.save(user);
}
```

```kotlin
// Bad
override fun load(): Cart = TODO("Not yet implemented")
```

```csharp
// Bad
public Cart Load()
{
    throw new NotImplementedException();
}
```

## edit-marker

High. On by default. Skips test files, fixture files, Markdown and the page part of HTML, Vue and Svelte files.

Catches edit blocks and unresolved Git conflict markers left in a file:

- `<<<<<<<` or `>>>>>>>`, exactly seven, then a space and a word;
- `*** Begin Patch`, `*** End Patch`, `*** Update File: `, `*** Add File: ` and `*** Delete File: `.

`=======` alone is not flagged: it is also a Markdown heading underline, and the other markers are enough.

Why: a coding tool's edit block or a Git conflict that was not resolved should not reach the repository.

```text
Bad:  <<<<<<< SEARCH
Good: const a = 2;
```

## source-code-fence

High. On by default. Skips fixtures. Checks only added lines that are the first or last
non-blank line in a code file, when the whole file is known. With `--stdin` the rule stays
quiet, and in HTML, Vue, Svelte and Astro files it does not read the markup.

Why: a pasted Markdown backtick fence makes source code invalid. Remove the fence
rather than the code inside it. Fences inside strings and docstrings elsewhere
in the file, and fences in Markdown files, are not flagged.

~~~~text
Bad (a.ts):
```ts
export const a = 1;
```
~~~~

```ts
// Good (a.ts)
export const a = 1;
```

## chat-citation

High. On by default. Skips test files and fixtures. Reads code, Markdown, text files and commit messages; in HTML, Vue and Svelte files it reads script and style blocks and comments, not the page text.

Catches citation markers copied from a chat window:

- `:contentReference[oaicite:`, and `oaicite` as a word of its own;
- `【4†source】`: the bracket, a number, then the dagger;
- `turn0search3`, `turn1view0`, `turn2file1` (including glued prefixes `cite`, `filecite` and `navlist`, such as `citeturn0search1`): the optional prefix, the word `turn`, a number, one of `search`, `view`, `news` or `file`, a number.

Why: these markers mean nothing outside the chat, no person types them, and they are easy to miss in a long README.

```text
Bad:  Node 20 is supported :contentReference[oaicite:2]{index=2}.
Good: Node 20 is supported.
```

## placeholder-test

Medium. On by default. Test files only, in JavaScript, TypeScript, Python, Java, Kotlin, C#,
Go, Rust and Swift. Sample files in a `fixtures`, `__fixtures__` or `testdata` folder are skipped.

Catches a test whose body cannot fail:

- an assertion on the literal `true`: `expect(true).toBe(true)`,
  `expect(true).toEqual(true)`, `expect(true).toStrictEqual(true)`,
  `expect(true).toBeTruthy()`, `expect(true).to.be.true`,
  `expect(true).to.equal(true)`, `assert(true)`, `assert.ok(true)` and
  `assert.isTrue(true)`;
- an empty test body: `it('removes an item', () => {})`,
  `test('adds', async () => {})`, or an empty callback that takes a parameter,
  such as `it('saves', async ({ page }) => {})` or `test('saves', t => {})`. A
  `done`, `cb` or `callback` parameter is not flagged, because the test waits for it;
- Python: a `def test_...` whose only line is `assert True` or `self.assertTrue(True)`, or a one-line
  `def test_total(): pass`. `assert True` in a helper, a fixture string or a test
  with more lines is not flagged, and a `pass` on its own line is not read.
- Java, Kotlin, C#, Go, Rust and Swift: `assertTrue(true)`, `Assert.True(true)`,
  `Assert.IsTrue(true)`, `assert.True(t, true)`, `require.True(t, true)`,
  `assert!(true)` and `XCTAssertTrue(true)`. A second argument or a value such as
  `trueValue` is not flagged.

Why: when an agent cannot make a test pass, it sometimes replaces the check with
one that cannot fail, or empties the test. The suite stays green and the feature
is not tested.

```js
// Bad
it('removes an item', () => {
  expect(true).toBe(true);
});

// Good
it('removes an item', () => {
  expect(cart.items).toEqual([]);
});
```

`expect(result).toBe(true)`, `assert result` and `it.todo('...')` are not
flagged: the first two compare a real value, and the third is Jest's own way to
list a planned test. Dart is out of scope on purpose: `expect(true, isTrue)` is
how many published Dart tests mark that a point was reached.

## catch-rethrow

Medium. On by default.

Catches a catch block whose only statement throws the same error again.

Why: it does nothing except add noise and a stack frame.

```js
// Bad
try { run(); } catch (e) { throw e; }

// Good
run();
```

```python
# Bad
try:
    run()
except ValueError as e:
    raise
```

In C#, a bare `throw;` counts as throwing the same error again.

Not flagged: a catch that only rethrows when another catch of the same `try`
follows it, such as Python `except PermissionError: raise` before
`except OSError:`, or Java `catch (FileNotFoundException e) { throw e; }` before
`catch (IOException e)`. It lets that error skip the broader handler.

## debug-leftover

Medium. On by default. Skips test files, example files and files in `scripts/`,
`script/`, `bin/`, `tools/` and `cli/`.

Catches `debugger`, `breakpoint()`, `pdb.set_trace()`, `console.debug(...)`,
`console.log('label:', value)` and `console.log` calls whose first string starts
with `>>>`, consists of `debug` or `here`, or starts with `debug:` or a similar
`debug`/`here` label. Bare `test` and `testing` messages can include a number or
punctuation, such as `"test 2"` or `"TEST!"`.

It flags C# `Debugger.Break()` and `Debugger.Launch()`, Go `runtime.Breakpoint()`,
PowerShell `Wait-Debugger` and `Set-PSBreakpoint`, and a standalone Dart
`debugger();`. A Dart method such as `client.debugger();` stays quiet.
In Rust it flags the `dbg!` macro. In Ruby it flags `binding.pry`, `binding.irb`,
`binding.break`, `binding.b` and `byebug`. In PHP it flags calls to `var_dump`, `dd` and `dump`.
In Python it flags `ipdb.set_trace()` and `pudb.set_trace()`.
`breakpoint()` and `console.debug(` inside strings, comments or method names are not flagged.
It also flags `print(f"{x=}")` and `print` calls whose first string matches
the same rule, such as `print("here")` and `print("debug:", user)`.
In Java, Go, C#, Kotlin, Ruby, Rust and PHP it flags plain print calls
(`System.out.println`, `fmt.Println`, `fmt.Printf`, `log.Println`,
`Console.WriteLine`, `println`, `puts`, `p`, `println!`, `eprintln!`, `echo`,
`error_log` and similar) whose first string matches the same rule.
For example, replace `let size = dbg!(items.len());` with `let size = items.len();`.
Lines inside a multi-line string in Dart, C++, PHP, Elixir and Zig are text, so
they are not flagged. `empty-catch` and `catch-rethrow` skip them too.

Why: debug output in a pull request means the change was not cleaned up.

```js
// Bad
console.log('user:', user);
console.log('here');
debugger;

// Good
logger.info('user.loaded', { userId: user.id });
```

```python
# Bad
print(f"{user=}")
print("here")
ipdb.set_trace()

# Good
message = "Use ipdb.set_trace() to inspect the request"
```

```ruby
# Bad
binding.break if failed

# Good
puts "Use binding.b to pause here"
```

```go
// Bad
fmt.Println("here")
fmt.Printf("debug: %v\n", user)
```

Not flagged: `print(result)` and `print(f"Saved {count} files")` are ordinary
output, not debugging. Neither are `console.log('Run npm test to check the install')`,
`print("Test targets:")`, `fmt.Println(result)`, `System.out.println("Saved " + count)`
and `System.out.println("Run the test suite here")`.

The same check covers `print`, `debugPrint` and `NSLog` in Swift, `print` and
`debugPrint` in Dart, `println` in Scala (also with `s"..."` strings), and
`Write-Host` and `Write-Debug` in PowerShell scripts and modules.

## type-escape

Medium. On by default. TypeScript and Python files, and `<script lang="ts">` or
`<script lang="tsx">` blocks in Vue and Svelte files. Skips test files.

Catches `as any`, `: any`, `as unknown as T`, `any` as a type argument
(`Promise<any>`, `Record<string, any>`), `// @ts-ignore`, `// @ts-nocheck` and
Python `# type: ignore` with no error code.

Why: the type checker found a problem and was told to be quiet.

```ts
// Bad
export function saveUser(user: any) {}
const id = (request as any).user.id;

// Good
export function saveUser(user: User) {}
```

`# type: ignore[attr-defined]` is not flagged: naming the error shows it was a
choice. `any` in a constraint such as `<T extends Schema<any>>` is not flagged
either, since often no other type fits there. The rule reads one line, so it skips
every type argument on a line with `extends`. Trailing comments and text inside
multi-line template literals are ignored (while `// @ts-ignore`, `// @ts-nocheck`
and real `any` casts inside `${...}` expressions are still flagged).

In Python, `# type: ignore  # noqa` triggers both `type-escape` and
[`lint-escape`](#lint-escape), in either order. A trailing reason like
`# type: ignore  # missing stubs` still names no error code, so it is flagged.
The scan stops at the explanation, so mentioning `# noqa` in it adds no warning.
`# type: ignore[attr-defined]  # noqa: E501` names both codes and triggers neither.

## lint-escape

Low. On by default. JavaScript, TypeScript, Python, Go, Java, Kotlin, C#,
Ruby, Rust, PHP and Swift files only. Skips test files.

Catches lint suppressions that name no rule: bare `// eslint-disable-next-line`,
`// eslint-disable-line` and `/* eslint-disable */` in JavaScript and TypeScript,
bare `# noqa` and `# pylint: disable=all` in Python, bare `//nolint` in Go,
`@SuppressWarnings("all")` in Java and Kotlin, `@Suppress("ALL")` and
`@file:Suppress("ALL")` in Kotlin (also as one item of a list), and bare
`#pragma warning disable` in C#.

In Python, a line containing only `# flake8: noqa` or `# ruff: noqa` silences
checks for the whole file. Name the rule to skip, as in `# ruff: noqa: F401`.

In PHP, bare `phpcs:disable`, `phpcs:ignore`, `phpcs:ignoreFile`, `@phpstan-ignore-line`
and `@phpstan-ignore-next-line` hide every issue in scope. Name a rule instead,
as in `// phpcs:ignore PSR1.Files.SideEffects` or `// @phpstan-ignore argument.type`.

Also flags `# rubocop:disable all` in Ruby, `// swiftlint:disable all` in Swift,
and `# mypy: ignore-errors` in Python. In Rust, both inner and outer attributes
count, for example `#![allow(warnings)]` and `#[allow(clippy::all)]`.
Naming a specific rule, such as `# rubocop:disable Metrics/MethodLength` or
`#[allow(clippy::too_many_arguments)]`, is fine.

Why: silencing every lint rule at once hides unrelated bugs alongside the warning
you meant to skip.

```js
// Bad
// eslint-disable-next-line
const config = require(configPath);

// Good
// eslint-disable-next-line global-require
const config = require(configPath);
```

```python
# Bad
from cart import *  # noqa

# Good
from cart import *  # noqa: F403
```

Not flagged: any suppression that names a rule or warning id, such as
`// eslint-disable-next-line no-console`, `# noqa: E501`, `//nolint:errcheck`,
`@SuppressWarnings("unchecked")` and `#pragma warning disable CS0168`.

## change-history-comment

Medium. On by default.

Catches comments that start by describing the edit: `// Updated to use ...`,
`// Changed from ...`, `// Added error handling`, `// Fixed the bug where ...`,
`// New: ...`. `// Switched`, `// Moved` and `// Converted` count only together with
what the edit is for (`// Converted to use ...`), because `// Converted to UTC before
we compare` describes the value.

Why: the next reader needs to know what the code does, not what it used to do.
That history belongs in the commit message.

The rule recognizes edit phrases such as `// Added error handling`, while leaving
descriptions such as `// Fixed width string` and `// Modified UTF-8 encoding` alone.

```js
// Bad
// Updated to use the new cache API
const user = cache.get(id);

// Good
// The cache is filled at login, so this never hits the database.
const user = cache.get(id);
```

## narration-comment

Medium. On by default.

Catches comments where the assistant talks to the person who prompted it:
`// Let me ...`, `// I've added ...`, `// I'll add ...`, `// As requested, ...`,
`// Now let's ...`, `// Here's the updated ...`, `// Hope this helps`.
A label such as `// Note: I've added ...` or `// NOTE: As requested, ...` does not hide the sentence after it.

Why: the comment was written for the chat, not for the next reader.

```js
// Bad
// I've added a guard so this doesn't crash
if (!user) return null;

// Good
// Deleted accounts resolve to null before session lookup.
if (!user) return null;
```

"Let's" and "here we" alone are not flagged. Human code uses them all the time.
`I've`, `I have` and `I'll` count only when an edit verb follows, as in
`I've added` or `I'll update`. So `I have to ...`, `I have no idea ...` and
`I'll keep ...` are not flagged.

## chat-reply-markdown

Medium. On by default. With `--stdin` the rule stays quiet, because a code fence that opens above
the diff cannot be seen.

Catches a chat reply pasted into a Markdown file (`.md`, `.mdx`). The line must start with
one of these openers:

- `Certainly!`, `Absolutely!` or `Sure! Here`
- `Here is the`, `Here's the` or `Here's your`, then `updated`, `revised`, `complete`,
  `improved` or `polished`, then `version`, `README`, `file`, `code`, `document` or `draft`
- `I hope this helps`
- `Let me know if you'd like me to` or `Let me know if you would like any`
- `As an AI language model` or `As an AI model`

Lines inside a code fence are not flagged.

Why: a README is where whole chat replies get pasted, and the reader sees the assistant's
words, not the project's.

```md
<!-- Bad -->
Certainly! Here is the updated README:

<!-- Good -->
## Installation

Run `npm install`, then `npm test`.
```

`Let me ...` and `I've added ...` are not flagged in Markdown: they are normal in a blog post.
`Of course, this is optional.` is not flagged either.

## sandbox-path

Medium. On by default. Skips test files and fixtures. Reads code, Markdown, text files and commit
messages; in HTML, Vue, Svelte and Astro files it reads script and style blocks and comments, not
the page text.

Catches links and paths into a chat code sandbox:

- a `sandbox:/mnt/` link (also `sandbox:///mnt/`), such as `[report](sandbox:/mnt/data/report.csv)`;
- a quoted path that starts with `/mnt/data/` or `/mnt/user-data/outputs/`.

Other `/mnt` paths such as `/mnt/nfs/report.csv`, unquoted `/mnt/data/` mentions, and the word
`sandbox` on its own are not flagged, and neither is a container volume such as
`"/mnt/data/pg:/var/lib/data"`. A team that really mounts `/mnt/data` can turn the rule off with
`overrides` in `.slopcheckrc.json`.

Why: a chat with a code sandbox hands out `sandbox:/mnt/...` links and writes to `/mnt/data/` or
`/mnt/user-data/outputs/`. Pasted into a project, the link is dead and the path does not exist.

```markdown
<!-- Bad -->
Download the [report](sandbox:/mnt/data/report.csv).

<!-- Good -->
Download the [report](docs/report.csv).
```

```python
# Bad
df.to_csv('/mnt/data/report.csv')

# Good
df.to_csv(output_path)
```

## disclaimer-comment

Medium. On by default. Skips example, sample and demo folders.

Catches comments such as `// In a real application you would ...`,
`// For demonstration purposes`, `// This is a simplified version`,
`// You may want to add ...`, `// In production you would ...`, `// In a production app, you should ...`
and `// In a production environment, you would ...`. `// You may want to
call ...` without a word such as `add`, `harden` or `replace` is advice to the caller,
so the rule skips it.

Outside test files, `This is a mock` and `This is a placeholder` count only at the
start of a comment, after a one-word label such as `Note:` or `TODO(name):`, or after
words such as `TODO`, `@todo`, `For now` or `Currently`. The rule flags
`// Note: this is a mock implementation` and allows descriptions such as
`// Returns true if this is a mock location`.

Why: this is production code. If the thing matters, do it now or open an issue.

```js
// Bad
// In a real application you would hash this password
user.password = input.password;

// Good
user.passwordHash = await hashPassword(input.password);
```

## secret-fallback

Medium. On by default. JavaScript, TypeScript, Vue and Svelte scripts, Python and Ruby only. Skips test and example
files, the same as `placeholder-value`.

Catches a variable whose name ends in `SECRET`, `PASSWORD`, `TOKEN`, `API_KEY`,
`PRIVATE_KEY` or `SECRET_KEY` when a non-empty string literal is the fallback. The
report does not print the fallback. `TOKEN_TTL` and `PASSWORD_MIN_LENGTH` do not count.
Empty strings, `null` and `undefined` are not flagged, because the app can check for them.
Destructuring defaults from `process.env` (`const { JWT_SECRET = 'dev' } = process.env`)
and `Bun.env`, `Deno.env.get('JWT_SECRET')`, `import.meta.env.JWT_SECRET` (not the public
`VITE_` and `PUBLIC_` names),
TypeScript casts (`(process.env.JWT_SECRET as string) || 'dev'`),
Python `or 'x'`, bytes defaults (`os.getenv('SECRET_KEY', b'x')`), and `django-environ` /
`python-decouple` calls with `default=` (`env('SECRET_KEY', default='x')`,
`env.str('API_KEY', default='x')`, `config('SECRET_KEY', default='x')`), and Ruby's
`ENV.fetch('NAME') { 'x' }` count too. Vue and Svelte templates, comments, or messages
that only name the code do not.
A template value such as `'changeme'` belongs to `placeholder-value`, also when that rule is off.

Why: when the variable is missing in production, the app starts anyway and signs its tokens
with a word that is in the repository.

```js
// Bad
const secret = process.env.JWT_SECRET || 'your-secret-key';

// Good
const secret = process.env.JWT_SECRET;
if (!secret) throw new Error('JWT_SECRET is not set');
```

## placeholder-value

Medium. On by default. Skips test files, example files, `CONTRIBUTING` Markdown files
and files such as `.env.example` or `config.sample.json`. An example file is one named
`*.example.*` or `*.sample.*`, or any file inside an `example`, `examples`,
`sample`, `samples`, `demo`, `demos` or `fixtures` folder. Folders under `java/`,
`kotlin/`, `scala/` or `groovy/` are a package name, so `com/example/demo` is not one.

In code, catches values like `your-api-key-here`, `YOUR_API_KEY`,
`"<your-server-url>"`, `REPLACE_ME` and `"changeme"`. A name where a
verb such as `CHANGE`, `RESET`, `CONFIRM` or `VERIFY` comes before `YOUR_`, as in
`CHANGE_YOUR_PASSWORD`, is a translation key and is left alone.

In YAML (`.yml`, `.yaml`), also catches unquoted whole mapping values such as
`password: changeme` or `token: <your-token>`, with or without a trailing comment.
A longer value, such as `description: changeme is the old default`, stays quiet.

```yaml
# Bad
password: changeme
token: <your-token> # replace before deploying

# Good
password: ${DB_PASSWORD}
token: ${SERVICE_TOKEN}
description: changeme is the old default
```

In Markdown (`.md`, `.mdx`), catches template blanks only:

- `github.com/yourusername/`, `github.com/your-username/` and the same on `gitlab.com`;
- `[Your Name]`, `[Your Email]`, `[Your Company]`, `[Project Name]` and `[Insert ...]`;
- `your-email@example.com` and `youremail@example.com`;
- `<repository-url>` and `<your-repo-url>`.

Why: a placeholder in code is a bug waiting for the first request, and an unfilled
template blank in a README ships broken instructions.

```js
// Bad
const apiKey = 'your-api-key-here';

// Good
const apiKey = process.env.PAYMENTS_API_KEY;
```

```markdown
<!-- Bad -->
git clone https://github.com/yourusername/cart.git
Maintained by [Your Name] (your-email@example.com).

<!-- Good -->
git clone https://github.com/acme/cart.git
Maintained by Jane Doe (jane@acme.example).
```

Not flagged in Markdown: setup steps like `export API_KEY=YOUR_API_KEY`, an example
address in quotes or after `mailto:` (a code sample the reader fills in), any line
in a `CONTRIBUTING` Markdown file (where `your-username` means the reader's own fork),
any Markdown file with `template` in its path (`.github/PULL_REQUEST_TEMPLATE.md`,
`.github/ISSUE_TEMPLATE/bug.md`, `templates/README.md`), and lines that tell the reader
to replace the value. In Markdown the message reads "Template blank left in the docs."

## restating-comment

Low. On by default. In Python, Sphinx attribute documentation comments starting
with `#:` are skipped. In Ruby, comments directly above a method, class, module or
attribute declaration are treated as documentation. Comments above ordinary
statements such as `# Save the user` above `user.save` are still checked.

Catches a short comment (2 to 6 words) whose words almost all appear in the line
right below it.

Why: it repeats the code. A comment should say why, or not be there.

```js
// Bad
// get user by id
const user = getUserById(id);

// Good
// Admins can open any profile, so skip the ownership check.
const user = getUserById(id);
```

Not flagged: one-word section labels, banners such as `// ---- users ----`,
commented-out code, Go doc comments that start with the name they describe,
doc comments such as `/** ... */`, `/*! ... */`, `/// ...` and `//! ...`,
numbered spec-step comments such as `// 4. Return headers.` and `// Step 3: ...`,
and lines in the middle of a longer comment.

## commented-out-code

Low. On by default. JavaScript, TypeScript, Python, Go, Rust, Java, Kotlin, Scala,
Swift, Dart, C, C++, Objective-C, C# and PHP files. Skips example files.

Catches two or more comment lines in a row that are all code. The finding is on the
first line of the block, so a long block counts once.

Why: Git keeps the old version. A copy in a comment goes stale, and the reader has to
work out if it still matters.

```js
// Bad
// const user = await db.users.find(id);
// if (!user) return null;
const user = await cache.get(id);

// Good
const user = await cache.get(id);
```

Not flagged: one line of code in a comment, a block with a line of prose in it (often
an example or an explanation), doc comments such as `/** ... */` and `/// ...`, Python
docstrings, YAML, TOML and other settings files, `.kts` scripts, Python settings such as
`# CACHE_URL = env("CACHE_URL")`, and lines that only set a value with no `;` at the end,
such as `# debug = True`.

## emoji-in-code

Low. On by default. Skips test files and YAML or TOML config.

Catches an emoji at the start of a comment, or inside a logging call such as
`console.log`/`info`/`warn`/`error`/`debug`, `logger.*`, `logging.*`, `log.*`
(case-insensitive, e.g. `LOGGER.info` or `Log.d`), `print`, `println`,
`fmt.Print*`, Go `slog.Debug`/`Info`/`Warn`/`Error` (also with `Context`), Rust `println!`/`eprintln!` and
`trace!`/`debug!`/`info!`/`warn!`/`error!` (also as `log::info!` or `tracing::info!`),
C# `Console.Write`/`Console.WriteLine`, Java `System.out.printf`, Ruby `puts` and
`logger.*`, or PHP `echo` (with or without parentheses) and `error_log`.

Why: emoji in logs break log search and look out of place in production output.

```js
// Bad
console.log('✅ User saved');
// 🚀 fast path

// Good
logger.info('user.saved', { userId: user.id });
// Skip validation when the token signature was already verified.
```

Emoji used as data (`const icon = '🦄'`) is not flagged. Text symbols such as `↔`, `▶`, `♦` and the
plain warning sign `⚠` are not flagged either. They count only with the emoji variation
selector (U+FE0F) after them, as in `⚠️`. Characters that show as an emoji by default
(Unicode `Emoji_Presentation`), such as `✅` and `🚀`, always count.

## buzzword

Low. On by default. Reads comments, markdown and commit messages.

Catches phrases such as "delve into", "tapestry", "it's worth noting",
"in today's fast-paced", "game-changer", "unleash the", "elevate your",
"embark on", "a testament to", "ever-evolving", "cutting-edge", "supercharge"
and "navigate the complexities".

Why: plain words are clearer and do not read like a brochure.

```text
Bad:  feat: supercharge user caching
Good: feat: cache users for 5 minutes
```

## em-dash

Low. **Off by default.**

Catches the em dash character (—) in code, markdown and commit messages. Points
stop at 5 per file and 5 per commit.

Why it is off: plenty of careful human writers use em dashes. In calibration,
every em dash in express, requests and ky was written by a person. Turn it on if
your team has decided not to use them.

In the Bad line, `<U+2014>` stands for the em dash character itself.

```text
Bad:  // Retry once <U+2014> wait 5s
Good: // Retry once, then wait 5s
```

## chat-reply-commit

Medium. On by default. Reads commit messages only.

Catches the same line openings as [chat-reply-markdown](#chat-reply-markdown),
plus introductions such as `Here is the commit message` and
`Sure, here's a commit message`.

Why: A pasted reply can bury the subject in a chat transcript. Keep the subject
and explanation when pasting a suggested message.

Bad

```text
Here's a commit message:
fix: keep the cart when a payment fails
I hope this helps!
```

Good

```text
fix: keep the cart when a payment fails
```

Ordinary sentences starting with `Let me explain` or `I have added` are fine.

## ai-attribution

High. **Off by default.**

Catches tool credit in commit messages, such as `Co-Authored-By: Claude`,
`Generated with Claude Code`, or Copilot, Cursor and ChatGPT credit lines.
A human co-author whose name or email domain happens to contain a tool name is left alone.

Why it is off: many teams require this disclosure, and that is a fair policy.
Turn it on only if your team has decided commits carry no tool credit.

```text
Bad:  Co-Authored-By: Claude <noreply@anthropic.com>
Good: fix: handle missing base branch
```
