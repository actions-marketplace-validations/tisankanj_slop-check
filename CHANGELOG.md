# Changelog

This file tracks notable changes to slop-check in the [Keep a
Changelog](https://keepachangelog.com/en/1.1.0/) format.

## [Unreleased]

### Added

- New rule `source-code-fence` flags a Markdown code fence left on the first or last non-blank line of a code file, so a
  score can go up
  ([#823](https://github.com/tisankanj/slop-check/pull/823), [@senarais](https://github.com/senarais)).
- New config key `customRules` adds your own regular expression rules, with ignore markers, `overrides`, `--fail-on` and
  every report format. A pattern that is too slow stops the run with exit 2
  ([#796](https://github.com/tisankanj/slop-check/pull/796), [@monchorox](https://github.com/monchorox)).
- Scripts without a file extension are checked when they start with a `#!` line for `sh`, `bash`, `zsh`, `node`,
  `python`, `ruby`, `perl`, `fish` or `pwsh`, so a score can go up
  ([#795](https://github.com/tisankanj/slop-check/pull/795), [@omerdeb](https://github.com/omerdeb)).
- Blade comments `{{-- --}}` in `.blade.php` files are read as comments, so a score can go up
  ([#792](https://github.com/tisankanj/slop-check/pull/792), [@j-w-i](https://github.com/j-w-i),
  [#794](https://github.com/tisankanj/slop-check/pull/794), [@omerdeb](https://github.com/omerdeb)).
- New config key `base` names the branch that branch mode compares with when no base is given. It also tries
  `origin/<base>`, and a base on the command line still wins
  ([#787](https://github.com/tisankanj/slop-check/pull/787), [@omerdeb](https://github.com/omerdeb)).
- `secret-fallback` reads `env()`, `env.str()` and `config()` calls with `default=` in Python files (`django-environ` and
  `python-decouple`), so a score can go up
  ([#786](https://github.com/tisankanj/slop-check/pull/786), [@omerdeb](https://github.com/omerdeb)).
- `lint-escape` flags PHP comments that silence every check, such as `phpcs:disable` and `@phpstan-ignore-line`, so a
  score can go up
  ([#806](https://github.com/tisankanj/slop-check/pull/806), [@binaryguru101](https://github.com/binaryguru101)).
- New option `--no-commits` skips commit messages in branch and range mode. File findings stay the same
  ([#784](https://github.com/tisankanj/slop-check/pull/784), [@omerdeb](https://github.com/omerdeb)).
- Bazel and Starlark files are checked: `BUILD`, `WORKSPACE`, `.bazel`, `.bzl` and `.star`, so a score can go up
  ([#780](https://github.com/tisankanj/slop-check/pull/780), [@omerdeb](https://github.com/omerdeb)).
- More files of supported languages are checked, so a score can go up: `.ipp`, `.tpp`, `.inl`, `.cppm`, `.ixx`, `.c++`,
  `.h++` and `.ino` for C++, `.csx`, `.psd1`, `.markdown`, `.ksh`, `.bashrc`, `.zshrc` and `.zshenv`
  ([#779](https://github.com/tisankanj/slop-check/pull/779), [@omerdeb](https://github.com/omerdeb)).
- `secret-fallback` reads `Deno.env.get()`, `Bun.env` and `import.meta.env`, so a score can go up. Names that start
  with `VITE_` or `PUBLIC_` are public in `import.meta.env` and stay quiet
  ([#775](https://github.com/tisankanj/slop-check/pull/775), [@omerdeb](https://github.com/omerdeb)).
- `placeholder-test` flags `assert(true)`, `assert.ok(true)`, `assert.isTrue(true)`, `toStrictEqual(true)`,
  `.to.be.true` and `.to.equal(true)` on the literal `true`, so a score can go up
  ([#776](https://github.com/tisankanj/slop-check/pull/776), [@omerdeb](https://github.com/omerdeb)).
- `focused-test` flags the `{ only: true }` option of `it`, `test`, `describe`, `suite` and `Deno.test`, so a score
  can go up
  ([#777](https://github.com/tisankanj/slop-check/pull/777), [@omerdeb](https://github.com/omerdeb)).
- `lint-escape` flags bare `# flake8: noqa` and `# ruff: noqa` comments that silence checks for an entire
  Python file, so a score can go up
  ([#769](https://github.com/tisankanj/slop-check/pull/769), [@Debykyl88](https://github.com/Debykyl88)).
- New rule `sandbox-path`, on by default with a medium weight, for links and quoted paths into a chat sandbox, such as
  `sandbox:/mnt/data/report.csv`, so a score can go up <!-- slop-check-ignore sandbox-path -->
  ([#747](https://github.com/tisankanj/slop-check/pull/747), [@delinquentq](https://github.com/delinquentq)).
- The Action writes `suppressed`, `suppressed-files` and `baselined` outputs, so a workflow can tell when a pull
  request silenced findings
  ([#757](https://github.com/tisankanj/slop-check/pull/757), [@cxi09l](https://github.com/cxi09l)).
- `debug-leftover` flags debugger calls in C#, Go, Dart and PowerShell, such as `Debugger.Break();` and
  `Wait-Debugger`, so a score can go up
  ([#706](https://github.com/tisankanj/slop-check/pull/706), [@binaryguru101](https://github.com/binaryguru101)).
- `placeholder-code` also flags Go `panic("implement me")` and `panic("TODO: implement")` stubs outside test files,
  so a score can go up
  ([#667](https://github.com/tisankanj/slop-check/pull/667), [@ayamzbalie](https://github.com/ayamzbalie)).
- `debug-leftover` flags debug prints such as `print("here")` in Swift, Dart, Scala and PowerShell too, so a score
  can go up
  ([#657](https://github.com/tisankanj/slop-check/pull/657), [@volkan-creator](https://github.com/volkan-creator)).

### Fixed

- `narration-comment` also flags chat text after a `Note:` label, so a score can go up. A human note after the label
  stays clean
  ([#822](https://github.com/tisankanj/slop-check/pull/822), [@jay23606](https://github.com/jay23606)).
- `restating-comment` skips Sphinx `#:` documentation comments in Python files
  ([#821](https://github.com/tisankanj/slop-check/pull/821), [@Murtuza-Chawala](https://github.com/Murtuza-Chawala)).
- Dart, C, C++, Deno, Elixir and Pester test files are read as tests by their name, such as `cart_test.dart`,
  `cart_unittest.cc` and `Cart.Tests.ps1`
  ([#820](https://github.com/tisankanj/slop-check/pull/820), [@Murtuza-Chawala](https://github.com/Murtuza-Chawala)).
- `emoji-in-code` leaves text symbols such as an arrow or a plain warning sign alone. An emoji, or a symbol with the
  emoji variation selector (U+FE0F) after it, still counts
  ([#818](https://github.com/tisankanj/slop-check/pull/818), [@ame-ml-ai](https://github.com/ame-ml-ai),
  [#819](https://github.com/tisankanj/slop-check/pull/819), [@Murtuza-Chawala](https://github.com/Murtuza-Chawala)).
- A Haskell comment after a name such as `foldl'` or a promoted constructor such as `'Just` is read, so a score can
  go up
  ([#815](https://github.com/tisankanj/slop-check/pull/815), [@MarkCNathan](https://github.com/MarkCNathan)).
- `empty-catch` flags a Python `except` with `Exception` or `BaseException` inside a tuple, so a score can go up
  ([#811](https://github.com/tisankanj/slop-check/pull/811), [@binaryguru101](https://github.com/binaryguru101)).
- `restating-comment` skips Ruby documentation comments above `def`, `class`, `module` and `attr_*` lines
  ([#810](https://github.com/tisankanj/slop-check/pull/810), [@binaryguru101](https://github.com/binaryguru101)).
- `disclaimer-comment` skips example, sample and demo folders
  ([#809](https://github.com/tisankanj/slop-check/pull/809), [@binaryguru101](https://github.com/binaryguru101)).
- `lint-escape` flags `@Suppress("ALL")` and `@file:Suppress("ALL")` in Kotlin files, so a score can go up
  ([#808](https://github.com/tisankanj/slop-check/pull/808), [@binaryguru101](https://github.com/binaryguru101)).
- `placeholder-test` flags a Python test with only `self.assertTrue(True)`, so a score can go up
  ([#807](https://github.com/tisankanj/slop-check/pull/807), [@binaryguru101](https://github.com/binaryguru101)).
- The Action fails with exit 2 on a first push or force push to the default branch when the start commit is missing.
  It used to pass with nothing checked. Set `scope: all` to check every file
  ([#790](https://github.com/tisankanj/slop-check/pull/790), [@j-w-i](https://github.com/j-w-i)).
- `--format gitlab` keeps the fingerprint of a finding that only moves to another line. All fingerprints change once
  after this upgrade
  ([#789](https://github.com/tisankanj/slop-check/pull/789), [@omerdeb](https://github.com/omerdeb)).
- `placeholder-value` flags the plain YAML values `changeme` and `<your-token>`, also with a comment after them, so a
  score can go up
  ([#805](https://github.com/tisankanj/slop-check/pull/805), [@Hiue259](https://github.com/Hiue259)).
- `disclaimer-comment` also flags `In a production app, you should ...` and `In a production environment, you would ...`,
  so a score can go up
  ([#797](https://github.com/tisankanj/slop-check/pull/797), [@jay23606](https://github.com/jay23606)).
- `chat-citation` flags citation markers with `cite`, `filecite` or `navlist` glued in front of them, so a score can
  go up
  ([#791](https://github.com/tisankanj/slop-check/pull/791), [@omerdeb](https://github.com/omerdeb)).
- Notebooks with a C#, F#, PowerShell or C++ kernel are checked, including C++11, C++14, C++17 and C++20, so a score
  can go up
  ([#804](https://github.com/tisankanj/slop-check/pull/804), [@crick137](https://github.com/crick137)).
- A clean `--format junit` run has one passing test case, so Jenkins no longer rejects the report as empty
  ([#802](https://github.com/tisankanj/slop-check/pull/802), [@crick137](https://github.com/crick137)).
- `--output` refuses to overwrite the baseline that `.slopcheckrc.json` names, also outside `--all` and from a subfolder
  ([#799](https://github.com/tisankanj/slop-check/pull/799), [@volkan-creator](https://github.com/volkan-creator)).
- A low `diff.renameLimit` in the Git config no longer makes moved and renamed files count as new
  ([#798](https://github.com/tisankanj/slop-check/pull/798), [@handcraftedbygod](https://github.com/handcraftedbygod)).
- An empty `--path` value stops with exit 2. It used to check the whole current folder
  ([#793](https://github.com/tisankanj/slop-check/pull/793), [@cxi09l](https://github.com/cxi09l)).
- The contributor guide has the config schema step for new rules and lists the eight missing source files
  ([#788](https://github.com/tisankanj/slop-check/pull/788), [@PHJ2000](https://github.com/PHJ2000)).
- A submodule whose path looks like a source file, such as `lib/highlight.js`, no longer counts as a checked file.
  A source file that replaces a submodule is still checked
  ([#771](https://github.com/tisankanj/slop-check/pull/771), [@saruk-vedant](https://github.com/saruk-vedant)).
- The Action warns when it posts no pull request comment because `github-token` is empty
  ([#778](https://github.com/tisankanj/slop-check/pull/778), [@Saty077](https://github.com/Saty077)).
- `chat-reply-commit` flags a pasted reply that starts with `Sure, here's a commit message`
  ([#772](https://github.com/tisankanj/slop-check/pull/772), [@omerdeb](https://github.com/omerdeb), [#774](https://github.com/tisankanj/slop-check/pull/774), [@cxi09l](https://github.com/cxi09l)).
- Commit message checks skip the lines inside a closed code fence, as for pull request text
  ([#773](https://github.com/tisankanj/slop-check/pull/773), [@omerdeb](https://github.com/omerdeb)).
- Shortened Markdown reports keep the scan scope, the file and line counts, the number of files skipped for being over
  1 MiB and the number of unused markers
  ([#767](https://github.com/tisankanj/slop-check/pull/767), [@Jeanclaudech98](https://github.com/Jeanclaudech98)).
- Notebook cells that start with `%%javascript`, `%%bash`, `%%sql`, `%%ruby` or `%%perl` are read in that language, and
  a `%%writefile` cell in the language of its file. Cells with another magic that is not Python are skipped
  ([#726](https://github.com/tisankanj/slop-check/pull/726), [@ayushkli86](https://github.com/ayushkli86)).
- The README workflow for GitHub code scanning uses `fetch-depth: 0`, so a pull request gets the notice about a
  changed config and no warning about missing history
  ([#707](https://github.com/tisankanj/slop-check/pull/707), [@binaryguru101](https://github.com/binaryguru101),
  [#721](https://github.com/tisankanj/slop-check/pull/721), [@kathking](https://github.com/kathking)).
- `placeholder-code` no longer flags a sentence that starts with `...`, such as
  `// ... other props are passed through`
  ([#704](https://github.com/tisankanj/slop-check/pull/704), [@omerdeb](https://github.com/omerdeb)).
- `empty-catch` accepts a comment right after the closing brace, such as `// ignore: empty_catches`, like a comment
  inside the block
  ([#701](https://github.com/tisankanj/slop-check/pull/701), [@omerdeb](https://github.com/omerdeb)).
- A leading `/` or `./` ties a plain file or folder name such as `/index.js` to the root of the repository, in
  `ignore`, `--ignore` and `overrides`. It used to match at any depth, so more files can be checked now
  ([#697](https://github.com/tisankanj/slop-check/pull/697), [@omerdeb](https://github.com/omerdeb)).
- An apostrophe in a plain YAML or Makefile value, such as `Don't skip tests`, no longer hides the comment after it
  ([#690](https://github.com/tisankanj/slop-check/pull/690), [@omerdeb](https://github.com/omerdeb)).
- Dart raw strings such as `r'C:\'` read a backslash as plain text, so the comment after one is no longer lost
  ([#688](https://github.com/tisankanj/slop-check/pull/688), [@omerdeb](https://github.com/omerdeb)).
- `type-escape` no longer flags `any` in a comment after code or in the text of a multi-line template string. A real
  `any` inside `${...}` is now found, so a score can go up
  ([#653](https://github.com/tisankanj/slop-check/pull/653), [@volkan-creator](https://github.com/volkan-creator)).

## [1.11.0] - 2026-12-29

### Added

- The README shows how to run slop-check with husky, lefthook and lint-staged
  ([#635](https://github.com/tisankanj/slop-check/pull/635), [@tisankanj](https://github.com/tisankanj)).
- New rule `commented-out-code`, on by default with a low weight, for two or more comment lines in a
  row that are all code, so a score can go up
  ([#634](https://github.com/tisankanj/slop-check/pull/634), [@tisankanj](https://github.com/tisankanj)).
- The Action checks Jupyter notebooks, with `scope: diff` and `scope: all`. Notebook findings are in
  the log, job summary, PR comment, score and outputs, so the score of a pull request can change. They
  get no annotation and no SARIF result, and their links have no line
  ([#633](https://github.com/tisankanj/slop-check/pull/633), [@tisankanj](https://github.com/tisankanj)).
- `type-escape` also flags `@ts-nocheck`, `as unknown as T` and `any` as a type argument, such as
  `Promise<any>`, so a score can go up
  ([#632](https://github.com/tisankanj/slop-check/pull/632), [@tisankanj](https://github.com/tisankanj)).
- A Node API: `check()` runs a check and returns the `--json` fields. The package now has `exports`,
  so an import of a file inside it, such as `src/run.js`, no longer works
  ([#631](https://github.com/tisankanj/slop-check/pull/631), [@tisankanj](https://github.com/tisankanj)).
- `--print-config <path>` says why a file is not checked, or lists every rule with the part of the
  config that sets it
  ([#630](https://github.com/tisankanj/slop-check/pull/630), [@tisankanj](https://github.com/tisankanj)).
- A `--baseline` run counts the entries that no longer match a finding, in the report and as
  `staleBaseline` in `--json`
  ([#629](https://github.com/tisankanj/slop-check/pull/629), [@tisankanj](https://github.com/tisankanj)).
- Check Python windowed scripts (`.pyw`) and type stubs (`.pyi`) with the Python rules. Stubs that
  protoc writes, such as `*_pb2.pyi`, are skipped
  ([#627](https://github.com/tisankanj/slop-check/pull/627), [@volkan-creator](https://github.com/volkan-creator)).
- The report says how many findings `slop-check-ignore` markers hid (`Markers hid 2 findings.`) and
  how many files whole-file markers skipped. `--json` includes `suppressed` and `suppressedFiles`;
  the score and exit code do not change
  ([#573](https://github.com/tisankanj/slop-check/pull/573), [@shiwng](https://github.com/shiwng)).
- The Action can check the pull request title and description with the commit message rules using
  the `pull-request-text` input
  ([#586](https://github.com/tisankanj/slop-check/pull/586), [@shiwng](https://github.com/shiwng)).
- The Action links each file finding in the comment and job summary to its line at the checked
  commit
  ([#582](https://github.com/tisankanj/slop-check/pull/582), [@shiwng](https://github.com/shiwng)).
- The Action's PR comment shows the previous score when the score changed since the last push
  ([#581](https://github.com/tisankanj/slop-check/pull/581), [@shiwng](https://github.com/shiwng)).
- The Action warns when a pull request changes `.slopcheckrc.json` or a file it extends
  ([#577](https://github.com/tisankanj/slop-check/pull/577), [@shiwng](https://github.com/shiwng)).
- The Action has a `config` input to read another config file inside the repository, like
  `--config` on the command line
  ([#576](https://github.com/tisankanj/slop-check/pull/576), [@shiwng](https://github.com/shiwng)).
- `--format junit` prints a JUnit XML report with one test case per file or commit that has findings
  ([#572](https://github.com/tisankanj/slop-check/pull/572), [@shiwng](https://github.com/shiwng)).
- `--stdin-filename <path>` checks one unsaved file from standard input, for editor plugins and
  agent hooks
  ([#570](https://github.com/tisankanj/slop-check/pull/570), [@shiwng](https://github.com/shiwng)).
- A leading `!` in `ignore` or `--ignore` takes matching paths back out of the built-in ignore list
  and earlier ignore entries, such as `!tools/build/**`
  ([#571](https://github.com/tisankanj/slop-check/pull/571), [@shiwng](https://github.com/shiwng)).
- Support Astro files: frontmatter and `<script>` blocks are read as TypeScript, `<style>` as CSS,
  and page comments as HTML
  ([#585](https://github.com/tisankanj/slop-check/pull/585), [@shiwng](https://github.com/shiwng)).
- Check Protobuf, Prisma and Bicep files as `//` comments and GraphQL, HCL and CMake files as `#`
  comments
  ([#584](https://github.com/tisankanj/slop-check/pull/584), [@shiwng](https://github.com/shiwng)).
- Check F#, GLSL, HLSL, WGSL and Metal files as `//` comments and Nim, Crystal, GDScript and fish files as `#`
  comments
  ([#583](https://github.com/tisankanj/slop-check/pull/583), [@shiwng](https://github.com/shiwng)).
- New `chat-citation` rule flags citation markers pasted from a chat, such as
  `:contentReference[oaicite:2]`, `【4†source】` and `turn0search3` <!-- slop-check-ignore chat-citation -->
  ([#569](https://github.com/tisankanj/slop-check/pull/569), [@shiwng](https://github.com/shiwng)).
- New `edit-marker` rule flags edit blocks and unresolved Git conflict markers left in a file
  ([#568](https://github.com/tisankanj/slop-check/pull/568), [@shiwng](https://github.com/shiwng)).
- `placeholder-test` now flags `assertTrue(true)`, `Assert.True(true)`, `assert.True(t, true)`,
  `assert!(true)` and `XCTAssertTrue(true)` in Java, Kotlin, C#, Go, Rust and Swift tests
  ([#567](https://github.com/tisankanj/slop-check/pull/567), [@shiwng](https://github.com/shiwng)).
- A rule in `.slopcheckrc.json` (`rules` and `overrides`) can now be set to `"warn"`: its findings
  are reported (`[warn]` in text, `"level": "warn"` in JSON, `note` in SARIF, `info` in GitLab,
  and `::notice` in GitHub Actions) without counting in the score, `--max-score` or `--fail-on`
  ([#546](https://github.com/tisankanj/slop-check/pull/546), [@monchorox](https://github.com/monchorox)).
- `secret-fallback` catches `process.env` destructuring defaults, TypeScript casts, `<script>`
  blocks in Vue and Svelte files (leaving templates alone), and Python bytes fallbacks such as
  `b'dev'`
  ([#542](https://github.com/tisankanj/slop-check/pull/542), [@monchorox](https://github.com/monchorox)).
- `chat-reply-commit` catches chat replies pasted into commit messages, including
  `Here's a commit message` and `I hope this helps!`
  ([#540](https://github.com/tisankanj/slop-check/pull/540), [@Pybsama](https://github.com/Pybsama)).
- `debug-leftover` catches Python `ipdb.set_trace()` and `pudb.set_trace()` and Ruby
  `binding.break` and `binding.b`, also with arguments such as `context=5`. It skips mentions of these calls
  in strings and comments
  ([#529](https://github.com/tisankanj/slop-check/pull/529), [@Pybsama](https://github.com/Pybsama)).
- Check `Jenkinsfile` as Groovy and `Vagrantfile`, `Podfile`, `Fastfile`, `Appfile`, `Brewfile` and
  `Guardfile` as Ruby
  ([#541](https://github.com/tisankanj/slop-check/pull/541), [@Pybsama](https://github.com/Pybsama)).

### Fixed

- Multi-line strings in Dart, C++, PHP heredocs and nowdocs, Elixir and Zig are followed, so a
  `//` or `#` line inside one is no longer read as a comment, and `debug-leftover`, `empty-catch` and
  `catch-rethrow` skip those lines
  ([#637](https://github.com/tisankanj/slop-check/pull/637), [@tisankanj](https://github.com/tisankanj)).
- The `pull_request_target` recipe in the README sets `allow-unsafe-pr-checkout: true`, which
  `actions/checkout@v7` needs for a fork, and explains the risk. The error message names it too
  ([#636](https://github.com/tisankanj/slop-check/pull/636), [@tisankanj](https://github.com/tisankanj)).
- `--staged`, `A..B` ranges and the Action read all changed files with a few Git calls and not one
  per file, so a change with hundreds of files is checked much faster
  ([#628](https://github.com/tisankanj/slop-check/pull/628), [@tisankanj](https://github.com/tisankanj)).
- Lua long bracket strings (`[[ ... ]]` and `[==[ ... ]==]`) are now tracked across lines with
  plain backslashes, so `--` lines inside them are no longer read as comments
  ([#624](https://github.com/tisankanj/slop-check/pull/624), [@omerdeb](https://github.com/omerdeb)).
- Comments behind the closing `*/` of a multi-line block comment are now read in C, JS and CSS,
  follow-on block comments opened after `*/` continue onto subsequent lines, and comment markers
  inside strings after `*/` remain text
  ([#623](https://github.com/tisankanj/slop-check/pull/623), [@omerdeb](https://github.com/omerdeb)).
- Block comments in Swift and Dart now nest like Rust, Kotlin and Scala, so inner `*/` markers no
  longer end the outer comment early or let text inside it open a string or trigger findings
  ([#621](https://github.com/tisankanj/slop-check/pull/621), [@omerdeb](https://github.com/omerdeb)).
- `--path`, `--stdin-filename` and the Action's `config` input find their files when the folder is
  written in another way, such as a short name on Windows or another letter case on macOS
  ([#616](https://github.com/tisankanj/slop-check/pull/616), [@tisankanj](https://github.com/tisankanj)).
- The Action retries comment requests up to two times on 5xx or rate limits with a short `retry-after`,
  stopping on longer waits and checking for a comment before retrying an ambiguous POST
  ([#575](https://github.com/tisankanj/slop-check/pull/575), [@shiwng](https://github.com/shiwng)).
- The Action writes the error to the job summary and updates an existing comment when a run stops
  with exit 2, instead of leaving the last passing report
  ([#574](https://github.com/tisankanj/slop-check/pull/574), [@shiwng](https://github.com/shiwng)).
- Markdown reports, job summaries and pull request comments name each failed limit
  (`max-score`, `fail-on` or both), even when the report is cut short
  ([#558](https://github.com/tisankanj/slop-check/pull/558), [@Pybsama](https://github.com/Pybsama)).
- On a pull request, the Action compares a merge commit with its first parent, so commits others
  merged into the base branch are no longer scored as part of the pull request
  ([#580](https://github.com/tisankanj/slop-check/pull/580), [@shiwng](https://github.com/shiwng)).
- `catch-rethrow` no longer flags a new re-raise handler when a later handler of the same `try`
  follows, even when that handler is unchanged or sits below comments
  ([#579](https://github.com/tisankanj/slop-check/pull/579), [@shiwng](https://github.com/shiwng)).
- `placeholder-test` now sees the unchanged Python test header and unchanged lines below a new
  `assert True` in a diff
  ([#578](https://github.com/tisankanj/slop-check/pull/578), [@shiwng](https://github.com/shiwng)).
- `debug-leftover` no longer flags `breakpoint()` or `console.debug(` inside strings, comments or
  method names
  ([#566](https://github.com/tisankanj/slop-check/pull/566), [@shiwng](https://github.com/shiwng)).
- `restating-comment` no longer flags doc comments such as `/** The package name. */` or `/// The number of minutes per day.`
  ([#565](https://github.com/tisankanj/slop-check/pull/565), [@shiwng](https://github.com/shiwng)).
- `placeholder-value` no longer flags upper case names that only contain `YOUR_` in the middle, such
  as `CHANGE_YOUR_PASSWORD` or `CONFIRM_YOUR_ID`
  ([#564](https://github.com/tisankanj/slop-check/pull/564), [@shiwng](https://github.com/shiwng)).
- `ai-attribution` no longer flags human co-authors whose name or email domain happens to contain a
  tool name, such as `Claude Martin` or `Devin Moreno`
  ([#563](https://github.com/tisankanj/slop-check/pull/563), [@shiwng](https://github.com/shiwng)).
- `catch-rethrow` flags a catch that only rethrows in Kotlin (`catch (e: IOException) { throw e }`),
  typed TypeScript (`catch (error: unknown)`) and PHP (`catch (Exception $e) { throw $e; }`), on one line
  or over several, and still leaves a catch that throws another error or is followed by another catch alone
  ([#562](https://github.com/tisankanj/slop-check/pull/562), [@jay23606](https://github.com/jay23606)).
- The Action fails with a message when `paths` has a brace list such as `packages/{a,b}` or a leading `!`.
  It used to match no file and pass without checking anything
  ([#561](https://github.com/tisankanj/slop-check/pull/561), [@imanhaikal](https://github.com/imanhaikal)).
- Groovy `'''` and `"""` strings in `.groovy`, `.gradle` and `Jenkinsfile` files are tracked, so a
  `//` or `/*` inside one is not read as a comment and cannot hide findings below it
  ([#560](https://github.com/tisankanj/slop-check/pull/560), [@flaviomartil](https://github.com/flaviomartil)).
- The check skips files marked as generated by Android tools, protoc or .NET in a header comment
  ([#559](https://github.com/tisankanj/slop-check/pull/559), [@Debykyl88](https://github.com/Debykyl88)).
- Bumping a submodule no longer scores files inside it when Git's `diff.submodule` is set to `diff`
  ([#547](https://github.com/tisankanj/slop-check/pull/547), [@Pybsama](https://github.com/Pybsama)).
- The GitLab Code Quality recipe in the README compares a merge request with its target branch, not always the
  default branch. It runs in merge request pipelines, on the default branch and on protected branches
  ([#543](https://github.com/tisankanj/slop-check/pull/543), [@jay23606](https://github.com/jay23606)).
- In HTML, Vue and Svelte, a comment right after a tag is read, and so is every comment on a line. A `<!--` in a
  quoted attribute stays text
  ([#531](https://github.com/tisankanj/slop-check/pull/531), [@25mohit](https://github.com/25mohit)).
- Commit checks skip the subject Git copies for a revert, a reapply or an autosquash commit, lines that start
  with `>`, and text in an HTML `<blockquote>`
  ([#530](https://github.com/tisankanj/slop-check/pull/530), [@Debykyl88](https://github.com/Debykyl88)).
- The Action explains failed PR comments: token authentication, write permissions, rate limits, and network errors.
  It omits raw error text and keeps the job summary and configured gates unchanged
  ([#544](https://github.com/tisankanj/slop-check/pull/544), [@Hiue259](https://github.com/Hiue259)).
- `placeholder-test` flags an empty test whose callback takes a parameter, such as
  `it('saves', async ({ page }) => {})` or `test('saves', t => {})`. A test that waits for `done`, `cb` or
  `callback` is still not flagged
  ([#525](https://github.com/tisankanj/slop-check/pull/525), [@jay23606](https://github.com/jay23606)).
- The Action's job summary has its own limit, just under 1 MiB, so a large report is no longer cut at the limit
  of a pull request comment. If the summary is still cut, it says how many findings are missing
  ([#528](https://github.com/tisankanj/slop-check/pull/528), [@Murtuza-Chawala](https://github.com/Murtuza-Chawala)).
- `disclaimer-comment` allows descriptions such as `Returns true if this is a mock location`. It still
  flags `This is a mock` and `This is a placeholder` at the start of a comment, or after a label such
  as `Note:` or `TODO`
  ([#521](https://github.com/tisankanj/slop-check/pull/521), [@maxrodes74-dot](https://github.com/maxrodes74-dot)).
- Terraform files are checked for `//` and `/* */` comments too
  ([#539](https://github.com/tisankanj/slop-check/pull/539), [@Amaann190](https://github.com/Amaann190)).
- In Markdown and MDX, `slop-check-ignore-file`, `-start` and `-end` in a code fence are examples. They no
  longer hide findings outside the fence, and `--report-unused-ignores` does not list them
  ([#522](https://github.com/tisankanj/slop-check/pull/522), [@jayantkjais](https://github.com/jayantkjais)).
- Lines inside TOML `"""` and `'''` strings and inside Terraform and Perl heredocs are no longer read as
  comments ([#527](https://github.com/tisankanj/slop-check/pull/527), [@arthurMPBBY](https://github.com/arthurMPBBY)).
- `empty-catch` finds a block that holds only blank lines, in every language it reads
  ([#532](https://github.com/tisankanj/slop-check/pull/532), [@Amaann190](https://github.com/Amaann190)).
- `empty-catch` flags an empty Go check that assigns more than the error, such as
  `if _, err := w.Write(data); err != nil {}`
  ([#545](https://github.com/tisankanj/slop-check/pull/545), [@DonFazen](https://github.com/DonFazen)).

## [1.10.0] - 2026-12-28

### Added

- `--rule <id>` runs only that rule, whatever the config and `overrides` say. It can be repeated
  ([#504](https://github.com/tisankanj/slop-check/pull/504), [@ui-gaurav](https://github.com/ui-gaurav)).
- `--json` includes the severity of each file and commit finding alongside its weight
  ([#478](https://github.com/tisankanj/slop-check/pull/478), [@senarais](https://github.com/senarais)).
- `--output <file>` saves the selected report and keeps the text findings in the job log
  ([#444](https://github.com/tisankanj/slop-check/pull/444), [@stefanraito](https://github.com/stefanraito)).
- `--stats` groups findings by rule and lists the ten files with the most points.
  With `--json` it adds `stats` alongside the full list of findings
  ([#441](https://github.com/tisankanj/slop-check/pull/441), [@toraigon91412250-png](https://github.com/toraigon91412250-png)).
- `extends` in `.slopcheckrc.json` (and `--config` files) loads a base config path or list of paths
  relative to the config file inside the repository. The local file wins key by key, `rules` merge
  rule by rule, and `ignore` and `overrides` lists are joined. Missing or broken base files,
  paths outside the repository, and loops exit 2
  ([#440](https://github.com/tisankanj/slop-check/pull/440), [@monchorox](https://github.com/monchorox)).

### Changed

- `emoji-in-code` knows more log calls: Rust `trace!`, `debug!`, `info!`, `warn!` and `error!`, Go
  `slog.Debug`, `Info`, `Warn` and `Error` (also with `Context`), Java `System.out.printf`, PHP `error_log`
  and Ruby `logger.*` without parentheses
  ([#505](https://github.com/tisankanj/slop-check/pull/505), [@handcraftedbygod](https://github.com/handcraftedbygod)).

### Fixed

- `placeholder-test` finds a test below a JSX element that opens and closes on one line.
- A very long line of brackets and slashes in a JavaScript, TypeScript or C-style file no longer
  slows the check down.
- Signed commits keep their correct IDs and count toward `--path` checks when
  Git's `log.showSignature` setting is on
  ([#507](https://github.com/tisankanj/slop-check/pull/507), [@DonFazen](https://github.com/DonFazen)).
- A line that starts with a `/* */` comment, or holds two of them, is read for every comment on it,
  so a finding in the second or later comment is no longer missed
  ([#506](https://github.com/tisankanj/slop-check/pull/506), [@jay23606](https://github.com/jay23606)).
- `type-escape` no longer flags the word `any` in prose such as `any other day` in JSX text, or object
  values such as `{ data: any() }` and `{ data: any.required() }`
  ([#502](https://github.com/tisankanj/slop-check/pull/502), [@ui-gaurav](https://github.com/ui-gaurav)).
- When a positional argument is an existing path rather than a Git base, errors suggest
  the repeatable `--path` option while retaining exit code 2 and revision behavior
  ([#501](https://github.com/tisankanj/slop-check/pull/501), [@shivam6392](https://github.com/shivam6392)).
- Markdown reports omit the command-line badge hint while keeping the badge itself
  ([#500](https://github.com/tisankanj/slop-check/pull/500), [@jinshanshan1237](https://github.com/jinshanshan1237)).
- SQL files now check `/* ... */` comments across lines and after code, skipping quoted
  markers and optimizer hints
  ([#499](https://github.com/tisankanj/slop-check/pull/499), [@SpringYearn](https://github.com/SpringYearn)).
- `change-history-comment` no longer flags descriptions such as `// Fixed width string`
  ([#489](https://github.com/tisankanj/slop-check/pull/489), [@alarape64](https://github.com/alarape64)).
- `--all` checks each tracked path once during merge conflicts, including when recording a baseline
  ([#464](https://github.com/tisankanj/slop-check/pull/464), [@9jaDevo](https://github.com/9jaDevo)).

## [1.9.0] - 2026-12-27

### Added

- `--report-unused-ignores`, with `--all`, lists the `slop-check-ignore` markers and rule ids that hide
  no finding. The list does not change the score or the exit code
  ([#433](https://github.com/tisankanj/slop-check/pull/433), [@Amaann190](https://github.com/Amaann190)).
- `--config <file>` reads that config file in place of the `.slopcheckrc.json` in the repository root,
  also with `--list-rules`. A missing file exits 2
  ([#432](https://github.com/tisankanj/slop-check/pull/432), [@Amaann190](https://github.com/Amaann190)).
- `--quiet` prints nothing when a run has no findings, for example in a Git hook. Warnings and errors
  stay on stderr
  ([#431](https://github.com/tisankanj/slop-check/pull/431), [@ff66ccff](https://github.com/ff66ccff)).
- `--format github` prints the findings as GitHub annotations, the same ones as the Action, for a
  workflow that runs the command line in a step of its own
  ([#430](https://github.com/tisankanj/slop-check/pull/430), [@ff66ccff](https://github.com/ff66ccff)).
- The Action has the outputs `high`, `medium` and `low`, the number of findings of each level, and
  `passed`, which is `false` when `max-score` or `fail-on` failed the run
  ([#429](https://github.com/tisankanj/slop-check/pull/429), [@ff66ccff](https://github.com/ff66ccff)).
- `--init` creates a starter `.slopcheckrc.json` in the repository root. It never replaces an
  existing file ([#428](https://github.com/tisankanj/slop-check/pull/428), [@anaydev29](https://github.com/anaydev29)).
- Branch mode checks Jupyter notebooks (`.ipynb`): the code cells whose source changed since the
  base. A change to outputs, metadata or Markdown cells gives no finding
  ([#422](https://github.com/tisankanj/slop-check/pull/422), [@blazze-dev](https://github.com/blazze-dev)).
- Branch mode now accepts a commit range such as `A..B` or `A...B`, checking added lines and
  commit messages from the merge base of `A` and `B` up to `B` without reading the working tree
  or untracked files
  ([#421](https://github.com/tisankanj/slop-check/pull/421), [@monchorox](https://github.com/monchorox)).
- `--exit-zero` reports failed score and severity limits without exiting 1. Errors still exit 2
  ([#420](https://github.com/tisankanj/slop-check/pull/420), [@stefanraito](https://github.com/stefanraito)).
- `secret-fallback` flags a secret read from the environment with a fallback written in the code, such
  as `process.env.JWT_SECRET || 'secret'`, in JavaScript, TypeScript, Python and Ruby. It is on by
  default, so a score can go up; turn it off with `"secret-fallback": "off"`
  ([#419](https://github.com/tisankanj/slop-check/pull/419), [@jay23606](https://github.com/jay23606)).

## [1.8.0] - 2026-12-26

### Added

- `chat-reply-markdown` flags chat replies pasted into Markdown, such as `Certainly! Here is the
  updated README:` or `I hope this helps!`, outside code fences. It is on by default; turn it off
  with `"chat-reply-markdown": "off"`. It is skipped with `--stdin`, where fences cannot be read
  ([#411](https://github.com/tisankanj/slop-check/pull/411), [@jay23606](https://github.com/jay23606)).
- `placeholder-code` now flags more notes about omitted or unchanged code outside
  documentation examples
  ([#408](https://github.com/tisankanj/slop-check/pull/408), [@stefanraito](https://github.com/stefanraito)).
- `empty-catch` flags empty catch-all handlers in PowerShell scripts and modules, and in Swift
  ([#407](https://github.com/tisankanj/slop-check/pull/407), [@shiwng](https://github.com/shiwng)).
- A non-empty `FORCE_COLOR` enables colour in piped text reports.
  `--no-color` and `NO_COLOR` still take precedence
  ([#405](https://github.com/tisankanj/slop-check/pull/405), [@k48561276-a11y](https://github.com/k48561276-a11y)).
- `focused-test` now catches focused RSpec examples and groups in Ruby and Ginkgo
  calls in Go
  ([#412](https://github.com/tisankanj/slop-check/pull/412), [@loaff123](https://github.com/loaff123)).
- Full checks can read a `baseline` from `.slopcheckrc.json` or the GitHub Action
  input. The job summary shows how many findings it hid
  ([#371](https://github.com/tisankanj/slop-check/pull/371), [@loaff123](https://github.com/loaff123)).
- `--all --update-baseline <file>` records the findings a codebase has now, and
  `--all --baseline <file>` hides them, so a score limit fails only on new ones
  ([#367](https://github.com/tisankanj/slop-check/pull/367), [@loaff123](https://github.com/loaff123)).
- Files that `.gitattributes` marks `linguist-generated` or `linguist-vendored` are skipped
  ([#359](https://github.com/tisankanj/slop-check/pull/359), [@shiwng](https://github.com/shiwng)).
- `lint-escape` now flags blanket suppressions for RuboCop, SwiftLint, mypy,
  Rust warnings and Clippy
  ([#410](https://github.com/tisankanj/slop-check/pull/410), [@loaff123](https://github.com/loaff123)).
- Action: `sarif-file` writes the results of the check as a SARIF report, and the `sarif-file` output has
  its path, so code scanning does not need a second run
  ([#360](https://github.com/tisankanj/slop-check/pull/360), [@shiwng](https://github.com/shiwng)).

### Changed

- The GitHub Action now marks high findings as errors, medium as warnings and low as notices.
  Each level has its own limit. The conditions for failing the step are unchanged
  ([#409](https://github.com/tisankanj/slop-check/pull/409), [@loaff123](https://github.com/loaff123)).

### Fixed

- Swift: text inside a `"""` string is not read as code or as a comment
  ([#407](https://github.com/tisankanj/slop-check/pull/407), [@shiwng](https://github.com/shiwng)).
- PowerShell here-strings in `.ps1` and `.psm1` files no longer turn lines beginning with
  `#` or `<#` into comment findings. This is the PowerShell part of
  [#253](https://github.com/tisankanj/slop-check/issues/253)
  ([#372](https://github.com/tisankanj/slop-check/pull/372), [@loaff123](https://github.com/loaff123)).
- A string that runs over several lines is tracked when it opens right after a block comment, in every
  language where such strings are read. A block comment before a string that stays open is read in
  JavaScript, Go, Kotlin and Java too, and nested block comments end at the right marker in Kotlin and
  Scala ([#366](https://github.com/tisankanj/slop-check/pull/366),
  [@volkan-creator](https://github.com/volkan-creator)).
- Rust: a `//` or `/*` inside a string that runs over several lines, or inside a raw string such as
  `r#"..."#`, is not read as a comment. This part of
  [#253](https://github.com/tisankanj/slop-check/issues/253) also works when an unchanged line opens
  the string ([#363](https://github.com/tisankanj/slop-check/pull/363),
  [@shiwng](https://github.com/shiwng)).

## [1.7.0] - 2026-12-23

### Added

- PHP `#` comments are read, as `//` comments are. `#[Attribute]` stays code
  ([#331](https://github.com/tisankanj/slop-check/pull/331),
  [@monchorox](https://github.com/monchorox)).
- `type-escape` checks `<script lang="ts">` and `<script lang="tsx">` blocks in Vue and Svelte files
  ([#330](https://github.com/tisankanj/slop-check/pull/330),
  [@monchorox](https://github.com/monchorox)).
- Generated files are skipped in every language, not only Go, when a comment at the top is
  `Code generated ... DO NOT EDIT.` or `@generated`
  ([#336](https://github.com/tisankanj/slop-check/pull/336),
  [@monchorox](https://github.com/monchorox)).
- `--no-untracked` leaves files git does not track out of a branch run, for CI jobs where an earlier
  step wrote them ([#328](https://github.com/tisankanj/slop-check/pull/328),
  [@monchorox](https://github.com/monchorox)).

### Changed

- `emoji-in-code` knows more log calls: Python `logging.*`, `LOGGER.*` and `Log.*`, C#
  `Console.Write` and `Console.WriteLine`, Rust `println!` and `eprintln!`, Ruby `puts` and PHP
  `echo` ([#329](https://github.com/tisankanj/slop-check/pull/329),
  [@monchorox](https://github.com/monchorox)).

### Fixed

- Scala: keep comment markers inside triple-quoted strings out of the findings, including when the
  opening quotes are on an unchanged line ([#343](https://github.com/tisankanj/slop-check/pull/343),
  [@cxi09l](https://github.com/cxi09l)).
- A comment written right after `;`, `)`, `]`, `{`, `}` or `,` with no space (`load();// note`,
  `load()# note`) is read, and so is a `/* ... */` comment after code in JavaScript-style and CSS
  files. `http://` is still not a comment ([#332](https://github.com/tisankanj/slop-check/pull/332),
  [@jay23606](https://github.com/jay23606)).
- `debug-leftover` in JavaScript, TypeScript and Python flags only a `console.log` or `print`
  message that is just `debug`, `here`, `test` or `testing`, or starts with `debug:` or `here:`, so
  normal output such as `console.log('Run npm test to check the install')` is not flagged
  ([#337](https://github.com/tisankanj/slop-check/pull/337), [@shiwng](https://github.com/shiwng)).
- `restating-comment` leaves numbered spec-step comments such as `// 4. Return headers.` alone
  ([#338](https://github.com/tisankanj/slop-check/pull/338), [@shiwng](https://github.com/shiwng)).
- `ignore`, `overrides` and `--ignore` match a folder path such as `src/legacy` or `src/*` against
  every file under it, and a trailing-slash name such as `tests/` at any depth
  ([#339](https://github.com/tisankanj/slop-check/pull/339), [@shiwng](https://github.com/shiwng)).
- Action: uncommitted edits to tracked files, such as changes an earlier workflow step makes, are no
  longer scored as pull request code ([#340](https://github.com/tisankanj/slop-check/pull/340),
  [@shiwng](https://github.com/shiwng)).
- `--stdin` reads `.slopcheckrc.json` from the repository root when it runs in a subfolder, as every
  other mode does ([#333](https://github.com/tisankanj/slop-check/pull/333),
  [@monchorox](https://github.com/monchorox)).
- `--stdin` exits 2 when its input is not a unified diff, such as an HTML error page. It used to
  pass with "Nothing to check" ([#334](https://github.com/tisankanj/slop-check/pull/334),
  [@monchorox](https://github.com/monchorox)).
- SARIF: each rule entry has the rule's own description, not the text of the first finding, and
  links to the docs of the running version
  ([#335](https://github.com/tisankanj/slop-check/pull/335),
  [@monchorox](https://github.com/monchorox)).

## [1.6.0] - 2026-12-22

### Added

- Jupyter notebooks (`.ipynb`): `--all` and `--staged` check the code cells in the language of the
  kernel, with text, Markdown and JSON output. The report names the cell and the line in it. No cell
  is run, and `slop-check-ignore-file` in any code cell counts for the whole notebook
  ([#288](https://github.com/tisankanj/slop-check/pull/288),
  [@ImagineNotChetng](https://github.com/ImagineNotChetng)).
- `--format markdown` prints the report the Action writes to the job summary, for merge request
  comments outside GitHub ([#300](https://github.com/tisankanj/slop-check/pull/300),
  [@monchorox](https://github.com/monchorox)).
- `slop-check-ignore-next-line` on the line above skips only the next line, or only the rules it
  names ([#299](https://github.com/tisankanj/slop-check/pull/299),
  [@hasan2733](https://github.com/hasan2733)).
- Action: a `paths` input checks one package or folder of a monorepo, with its own score and pull
  request comment. When the paths select no file, the log says so
  ([#304](https://github.com/tisankanj/slop-check/pull/304), [@shiwng](https://github.com/shiwng)).
- Makefiles (`Makefile`, `GNUmakefile`, `.mk`), Containerfiles, and Objective-C and Objective-C++
  files (`.m`, `.mm`) are checked ([#298](https://github.com/tisankanj/slop-check/pull/298),
  [@senarais](https://github.com/senarais)).
- A JSON Schema for `.slopcheckrc.json` ships with the package, for completion and typo warnings in
  editors ([#305](https://github.com/tisankanj/slop-check/pull/305),
  [@monchorox](https://github.com/monchorox)).
- `--list-rules --json` lists each rule with its weight, severity, configured status, message and
  versioned documentation link, for editors and scripts
  ([#291](https://github.com/tisankanj/slop-check/pull/291),
  [@rajvveer](https://github.com/rajvveer)).

### Changed

- README: the pre-commit section says that the `slop-check` hook only checks staged changes, so it
  checks nothing under `pre-commit run --all-files` or `--from-ref`/`--to-ref`, and shows a CI job
  that checks a branch instead ([#289](https://github.com/tisankanj/slop-check/pull/289),
  [@jay23606](https://github.com/jay23606)).
- README: the plain Git hook examples start with `#!/bin/sh`, say where to save the file and how to
  make it executable, and show how to see that the hook works
  ([#295](https://github.com/tisankanj/slop-check/pull/295),
  [@alphan3231](https://github.com/alphan3231)).

### Fixed

- `example.js` and `sample.js` are checked again. A file counts as an example only with a name
  before `.example` or `.sample`, such as `config.example.js`, or as `.env.example`
  ([#273](https://github.com/tisankanj/slop-check/pull/273),
  [@Song-d-s](https://github.com/Song-d-s)).
- `type-escape` and `lint-escape` catch a bare Python `# type: ignore` and `# noqa` when another
  comment follows on the same line ([#293](https://github.com/tisankanj/slop-check/pull/293),
  [@estmdll](https://github.com/estmdll)).
- Comment rules no longer read text inside a Java text block, and still read a real comment after it
  ([#297](https://github.com/tisankanj/slop-check/pull/297),
  [@cyber-suraj](https://github.com/cyber-suraj)).
- `testdata/`, `__fixtures__/`, `*.test-d.ts` and `*.spec-d.ts` files are read as test code
  ([#301](https://github.com/tisankanj/slop-check/pull/301), [@shiwng](https://github.com/shiwng)).
- `focused-test` and `placeholder-test` skip sample files in `fixtures/`, `__fixtures__/` and
  `testdata/` ([#310](https://github.com/tisankanj/slop-check/pull/310),
  [@Krshs90](https://github.com/Krshs90)).
- `--format`, `--badge` and `--json` print the reason on stderr when the score is above
  `--max-score` ([#292](https://github.com/tisankanj/slop-check/pull/292),
  [@sidman-labs](https://github.com/sidman-labs)).
- Files over 1 MiB that `--all` and untracked scans skip, and staged notebooks of that size, are
  counted in the text report, and as `skippedLarge` in `--json`
  ([#303](https://github.com/tisankanj/slop-check/pull/303), [@shiwng](https://github.com/shiwng)).
- `--stdin` reads the right path from diffs with mnemonic prefixes (`diff.mnemonicPrefix`) or no
  prefix ([#302](https://github.com/tisankanj/slop-check/pull/302),
  [@shiwng](https://github.com/shiwng)).
- `--stdin` checks the files of a plain `diff -u`, which writes a date after each name
  ([#324](https://github.com/tisankanj/slop-check/pull/324)).
- `--stdin` reads file names with letters outside ASCII, which Git writes as octal escapes
  ([#309](https://github.com/tisankanj/slop-check/pull/309),
  [@Krshs90](https://github.com/Krshs90)).
- A branch that shares no Git history with its base gets a message that names both and suggests
  another base or `--all` ([#290](https://github.com/tisankanj/slop-check/pull/290),
  [@cyber-suraj](https://github.com/cyber-suraj)).
- A config glob with a brace list or a leading `!` gives a warning, because neither is supported.
  `[` and `]` match themselves, so route folders such as `app/[slug]/` work as written
  ([#268](https://github.com/tisankanj/slop-check/pull/268), [@shiwng](https://github.com/shiwng)).
- Action: the log says when more than 10 file findings qualify for inline annotations and only 10
  are shown ([#294](https://github.com/tisankanj/slop-check/pull/294),
  [@GodBoii](https://github.com/GodBoii)).
- Action: the error for a workspace that is not a Git repository says to add an `actions/checkout`
  step, and names the `working-directory` it tried
  ([#296](https://github.com/tisankanj/slop-check/pull/296),
  [@alphan3231](https://github.com/alphan3231)).

## [1.5.0] - 2026-12-19

### Added

- Vue (`.vue`), Svelte (`.svelte`), HTML (`.html`, `.htm`), CSS (`.css`), SCSS (`.scss`) and
  Less (`.less`) files are checked. In HTML, Vue and Svelte files a `<script>` block is read as
  JavaScript or TypeScript and a `<style>` block as CSS, SCSS or Less. Text on the page is not
  read as code; only its `<!-- -->` comments are
  ([#241](https://github.com/tisankanj/slop-check/pull/241),
  [@monchorox](https://github.com/monchorox)).
- `--format sarif` prints a SARIF 2.1.0 log for GitHub code scanning: one result per file finding,
  at level `error`, `warning` or `note` by weight, with each rule linked to its docs. The README
  shows a workflow that uploads it ([#243](https://github.com/tisankanj/slop-check/pull/243),
  [@monchorox](https://github.com/monchorox)).
- `placeholder-value` flags unfilled template blanks in Markdown (`.md`, `.mdx`),
  covering template GitHub/GitLab clone URLs, bracketed author or project blanks,
  example contact addresses and repository URL tags, while leaving `CONTRIBUTING`
  files, replacement instructions and code-style setup examples like
  `export API_KEY=YOUR_API_KEY` alone ([#214](https://github.com/tisankanj/slop-check/pull/214),
  [@monchorox](https://github.com/monchorox)).
  An example address in quotes or after `mailto:` (a code sample), and any Markdown file with
  `template` in its path (issue and pull request templates), are skipped too. The finding in
  Markdown reads "Template blank left in the docs."
- `placeholder-code` flags Kotlin `TODO()` calls (in `.kt` and `.kts`) and C#
  `throw new NotImplementedException()` stubs (in `.cs`) outside test files
  ([#206](https://github.com/tisankanj/slop-check/pull/206),
  [@monchorox](https://github.com/monchorox)).
- Kotlin and C# test layouts are read as tests by every rule that skips tests: `CartTest.kt`,
  `CartTests.cs`, `Cart.Tests/`, `Cart.UnitTests/` and the Kotlin source sets `androidTest`,
  `commonTest`, `jvmTest` and the like ([#206](https://github.com/tisankanj/slop-check/pull/206),
  [@monchorox](https://github.com/monchorox)).
- Kotlin raw strings (`"""`) are tracked across lines, so a `TODO()` or `// ...` line inside one
  is not read as a stub or a comment ([#206](https://github.com/tisankanj/slop-check/pull/206),
  [@monchorox](https://github.com/monchorox)).
- `slop-check-ignore-file` anywhere in a file skips the whole file, and
  `slop-check-ignore-start` / `slop-check-ignore-end` skip the lines between them,
  in branch, `--staged` and `--all` mode. Like `slop-check-ignore`, both markers take rule ids
  (`slop-check-ignore-file empty-catch, debug-leftover`) to skip only those rules. A marker must
  start a line or follow a comment opener, so prose that only names it does nothing. When every
  file is skipped, the text report says so instead of only "Nothing to check"
  ([#215](https://github.com/tisankanj/slop-check/pull/215),
  [@monchorox](https://github.com/monchorox)).
- Branch mode in the CLI also checks untracked files that git does not ignore, so a file an
  assistant just wrote is scored before `git add`. The GitHub Action does not, since there an
  untracked file comes from an earlier workflow step
  ([#177](https://github.com/tisankanj/slop-check/pull/177),
  [@Beehtrix](https://github.com/Beehtrix)).
- `--path <path>` (repeatable) checks only the files under a folder, a file or a glob, so each
  package in a monorepo gets its own score. `*` and `**` work as in `ignore`, and a commit
  message counts only when the commit touched a selected file
  ([#176](https://github.com/tisankanj/slop-check/pull/176),
  [@Beehtrix](https://github.com/Beehtrix)).
- `--format gitlab` prints a GitLab Code Quality report (JSON) with one entry per file finding.
  `--format` cannot be combined with `--json` or `--badge`
  ([#175](https://github.com/tisankanj/slop-check/pull/175),
  [@Beehtrix](https://github.com/Beehtrix)).

- `lint-escape` rule (low weight, on by default, skips tests) flags bare lint suppressions
  that name no rule: `eslint-disable` / `eslint-disable-next-line` / `eslint-disable-line`
  in JavaScript and TypeScript, `# noqa` and `# pylint: disable=all` in Python, `//nolint`
  in Go, `@SuppressWarnings("all")` in Java and Kotlin, and `#pragma warning disable` in C#
  ([#205](https://github.com/tisankanj/slop-check/pull/205),
  [@monchorox](https://github.com/monchorox)).
- `slop-check --explain <rule>` prints a rule's severity, default status, reason and examples
  from `docs/rules.md`, which is now included in the npm package. Action PR comments and
  inline annotations link each rule to its section in `docs/rules.md` at the running version
  tag ([#203](https://github.com/tisankanj/slop-check/pull/203),
  [@flipcyde101](https://github.com/flipcyde101)).
- `.slopcheckrc.json` supports `overrides` to turn rules on or off for matching paths using the
  same glob patterns as `ignore`. Later entries win over earlier ones and over top-level `rules`;
  commit messages are unaffected ([#211](https://github.com/tisankanj/slop-check/pull/211),
  [@flipcyde101](https://github.com/flipcyde101)).
- `--stdin` reads a unified diff from standard input without requiring a git repository
  ([#207](https://github.com/tisankanj/slop-check/pull/207),
  [@monchorox](https://github.com/monchorox)).
- `--commit-msg <file>` checks a commit message file before committing, skipping Git comment
  lines (respecting `core.commentChar` and `core.commentString`) and verbose scissors diffs,
  alongside a `slop-check-commit-msg` hook with `stages: [commit-msg]` in
  `.pre-commit-hooks.yaml` ([#212](https://github.com/tisankanj/slop-check/pull/212),
  [@flipcyde101](https://github.com/flipcyde101)).
- `focused-test` flags focused calls such as `it.only()` and `fdescribe()` in
  JavaScript and TypeScript test files ([#202](https://github.com/tisankanj/slop-check/pull/202),
  [@flipcyde101](https://github.com/flipcyde101)).
- `placeholder-test` rule (medium weight, on by default, test files only) flags a test that cannot
  fail: `expect(true).toBe(true)` and similar, an `it` or `test` with an empty body, and a
  Python `def test_...` whose whole body is `assert True` or `pass`
  ([#199](https://github.com/tisankanj/slop-check/pull/199),
  [@Beehtrix](https://github.com/Beehtrix)).
- Support for Zig (`.zig`), Solidity (`.sol`), PowerShell (`.ps1`, `.psm1`) and Julia (`.jl`) files,
  including PowerShell `<# ... #>` and nested Julia `#= ... =#` block comments
  ([#204](https://github.com/tisankanj/slop-check/pull/204),
  [@flipcyde101](https://github.com/flipcyde101)).
- `npm run calibrate` ([scripts/calibrate.js](scripts/calibrate.js)) clones pinned commits of
  express, requests, cobra and ky into `.calibrate-cache/` once and runs `slop-check --all --json`
  with every rule turned on (`em-dash` included). Prints findings per rule, per repo and per
  1,000 lines, and supports `--rule <id>` to inspect each finding with its file and line, plus
  `--json` for machine-readable output ([#213](https://github.com/tisankanj/slop-check/pull/213),
  [@flipcyde101](https://github.com/flipcyde101)).

- `--fail-on <high|medium|low>`, `failOn` in `.slopcheckrc.json` and a `fail-on` Action input fail
  the run when any finding is at or above that severity, whatever the score. The flag wins over the
  config, `--json` reports the active `failOn`, and `--max-score` still applies
  ([#200](https://github.com/tisankanj/slop-check/pull/200),
  [@Beehtrix](https://github.com/Beehtrix)).

- `debug-leftover` recognizes debug-only print messages in Java, Go, C#, Kotlin,
  Ruby, Rust and PHP ([#145](https://github.com/tisankanj/slop-check/pull/145),
  [@flipcyde101](https://github.com/flipcyde101)).

- Python docstrings are read as comments, so `disclaimer-comment`, `narration-comment` and
  `placeholder-code` check them. A docstring is a triple-quoted string right after a `def` or
  `class` header, or at the top of a module; doctest lines (`>>>` and the `...` below one) are
  not read as code, and `restating-comment` and `change-history-comment` leave docstrings alone
  ([#165](https://github.com/tisankanj/slop-check/pull/165),
  [@miscos330](https://github.com/miscos330)).
- The Action accepts `working-directory`: a folder inside the workspace that holds the repository to
  check, for a repository checked out with `actions/checkout` `path:`. A path outside the workspace
  fails the job ([#160](https://github.com/tisankanj/slop-check/pull/160),
  [@hasan2733](https://github.com/hasan2733)).
- The Action accepts `scope: all`, which checks every tracked file. A `schedule` or
  `workflow_dispatch` run has no diff, so it used to check nothing and score 0. An unknown `scope`
  fails the job ([#178](https://github.com/tisankanj/slop-check/pull/178),
  [@Beehtrix](https://github.com/Beehtrix)).
- Rule ids after `slop-check-ignore` skip only those rules on the line, as in
  `slop-check-ignore empty-catch`. A bare marker or other text still skips the whole line
  ([#201](https://github.com/tisankanj/slop-check/pull/201),
  [@Divyanshgupta2580](https://github.com/Divyanshgupta2580)).
- `placeholder-code` catches more wordings of the pasted-code placeholder, such as
  `// ... (rest of the code remains the same)`, `// Rest of the code remains unchanged` and
  `// [existing code]` ([#156](https://github.com/tisankanj/slop-check/pull/156),
  [@miscos330](https://github.com/miscos330)).
- `narration-comment` flags chat-answer openers: `Here's the updated ...`, `Hope this helps` and
  `Feel free to modify ...` ([#159](https://github.com/tisankanj/slop-check/pull/159),
  [@hasan2733](https://github.com/hasan2733)).
- The README shows how to run slop-check when an AI coding agent finishes a turn, with a `Stop`
  hook example and a small wrapper for agents that read hook failures
  ([#198](https://github.com/tisankanj/slop-check/pull/198),
  [@Beehtrix](https://github.com/Beehtrix)).

### Changed

- For JavaScript, TypeScript, Go and Python, a diff now reads the whole file around each
  change. A line added inside an existing Python docstring, or inside a block comment that
  starts on a line the change did not touch, is read as a comment, as `--all` reads it, so
  the comment rules can now flag it. In JavaScript, TypeScript and Go, a block comment that
  starts after code, such as `foo(); /*`, is followed onto the next lines
  ([#179](https://github.com/tisankanj/slop-check/pull/179),
  [@flipcyde101](https://github.com/flipcyde101)).

- `empty-catch` detects empty handlers on discarded JavaScript and TypeScript
  promise chains. It skips empty handlers on held promises, including
  `Fake.catch(function () {})` ([#111](https://github.com/tisankanj/slop-check/pull/111),
  [@flipcyde101](https://github.com/flipcyde101)).

### Fixed

- In `.jsx` and `.tsx` files, a backtick in JSX text is a character the page shows, not the
  start of a template literal, so the comments below it are read again. Template literals in
  code, in a `{...}` expression, after a type argument (`styled(Button)<Props>`) and after a
  generic arrow function (`<T,>(x: T) => `) still carry to the next line. Text that is split
  over several lines (`<p>`, the text, `</p>`) is not read yet
  ([#184](https://github.com/tisankanj/slop-check/pull/184),
  [@Beehtrix](https://github.com/Beehtrix)).
- `debug-leftover` no longer flags `dd()` or `dump()` calls inside a PHP `function dd(`
  or `function dump(` wrapper of the same name, while calls in unrelated functions or after
  the wrapper still flag. The wrapper is read from the whole file, so an edit inside an existing
  wrapper is not flagged either ([#236](https://github.com/tisankanj/slop-check/pull/236),
  [@musaaak](https://github.com/musaaak)).

- `npm run calibrate` now caches cloned repositories in
  `node_modules/.cache/slop-check-calibrate/` instead of `.calibrate-cache/`, so `node --test`
  does not pick up test files inside the cloned repositories on Node 20. An existing
  `.calibrate-cache/` folder can be deleted
  ([#228](https://github.com/tisankanj/slop-check/pull/228),
  [@musaaak](https://github.com/musaaak)).

- In the GitHub Action, `workflow_dispatch` now uses `repository.default_branch` from the event
  payload when picking the base branch, so repositories whose default branch is not `main` or
  `master` (such as `develop`) still diff against `origin/<default_branch>` when `origin/HEAD`
  is unset, and fail with a hint to use `fetch-depth: 0` or `scope: all` if that ref is missing
  from the clone ([#226](https://github.com/tisankanj/slop-check/pull/226),
  [@6Riemann9](https://github.com/6Riemann9)).

- An unknown rule id in a comma-separated `slop-check-ignore` list, such as a typo, no longer
  ends the list, so the known ids after it are still skipped. A space after that unknown word
  does end the list, so a note such as `empty-catch, the debug-leftover is fine` does not skip
  `debug-leftover` ([#223](https://github.com/tisankanj/slop-check/pull/223),
  [@pollychen-lab](https://github.com/pollychen-lab)).

- `slop-check-ignore` now reads space-separated rule ids as well as comma-separated ones
  (for example `slop-check-ignore debug-leftover empty-catch`), both on code lines and in
  commit messages. It stops at the first word that is not a known rule id, so a trailing
  note does not suppress other rules
  ([#218](https://github.com/tisankanj/slop-check/pull/218),
  [@amshivang](https://github.com/amshivang)).

- On macOS, a reader that closes stdout early no longer makes the CLI print a stack trace and
  exit 2. The run ends quietly with the exit code it already had
  ([#216](https://github.com/tisankanj/slop-check/pull/216),
  [@Riyanshverma](https://github.com/Riyanshverma)).
- The Action uses `merge_group.base_sha` on `merge_group` runs instead of falling back to a
  guessed default branch, and the README workflow example includes `merge_group`
  ([#208](https://github.com/tisankanj/slop-check/pull/208),
  [@flipcyde101](https://github.com/flipcyde101)).
- On a `push` event to a branch other than the default branch, the Action diffs against the
  default-branch merge base instead of `before`, so merging the default branch into a feature
  branch does not score teammates' lines. Pushes to the default branch still use `before`
  ([#210](https://github.com/tisankanj/slop-check/pull/210),
  [@flipcyde101](https://github.com/flipcyde101)). Such a push now scores the whole
  branch since the merge base and needs the default branch in the checkout: a shallow
  single-branch checkout, such as `fetch-depth: 2`, now fails with a `fetch-depth: 0` hint instead
  of scoring from the previous commit.
- In the GitHub Action, a new-branch `push` (all-zero `before`) or an event with no base such as
  `workflow_dispatch` fails with the `fetch-depth: 0` hint on a shallow clone when no default base
  branch is present, instead of checking nothing and passing with score 0
  ([#209](https://github.com/tisankanj/slop-check/pull/209),
  [@flipcyde101](https://github.com/flipcyde101)). A `schedule` or `workflow_dispatch`
  run with the default `scope: diff` on a shallow checkout now fails the same way; set
  `scope: all` there to check every file.

- `empty-catch` no longer flags a catch that names only a generic type whose arguments carry a
  comma, such as `catch (MyEx<A, B>)` in C# or `catch (std::pair<int, int>)` in C++. A catch
  that also names the error stays flagged ([#183](https://github.com/tisankanj/slop-check/pull/183),
  [@Beehtrix](https://github.com/Beehtrix)).

- Comment rules ignore Ruby and shell heredoc contents, including when the opener is
  on an unchanged line ([#182](https://github.com/tisankanj/slop-check/pull/182),
  [@flipcyde101](https://github.com/flipcyde101)).

- Comment rules ignore text inside JavaScript and TypeScript template literals, Go raw
  strings, and Python triple-quoted strings used as values, also when the string starts on
  a line the change did not touch ([#179](https://github.com/tisankanj/slop-check/pull/179),
  [@flipcyde101](https://github.com/flipcyde101)).

- An `ignore` pattern that repeats `**/` or `**` no longer stalls slop-check. Ten `**/` in a row
  took 27 seconds for each file 30 folders deep, and each extra one took about 4.5 times longer.
  Patterns give the same results as before, except that `**` now also matches across a line
  break in a file name ([#169](https://github.com/tisankanj/slop-check/issues/169)).
- The Action escapes text from `.slopcheckrc.json` in its warnings and errors, so a config key
  that holds a newline can no longer print a forged workflow command, such as an `::error`
  annotation, in the job log ([#169](https://github.com/tisankanj/slop-check/issues/169)).
- The Action fails with an error under `pull_request_target` when the checkout is not the pull
  request's head commit (or a merge containing it), instead of reporting a clean score of 0. The
  README shows the safe setup ([#168](https://github.com/tisankanj/slop-check/pull/168),
  [@flipcyde101](https://github.com/flipcyde101)).
- The Action's PR comment marker for `working-directory` is built from the folder's path inside the
  workspace, so `app`, `./app` and `app/` update one comment, and `.` uses the same comment as an
  empty input. The README and `action.yml` now say the input does not narrow the check to part of a
  repository ([#164](https://github.com/tisankanj/slop-check/pull/164),
  [@miscos330](https://github.com/miscos330)).
- More generated files are skipped by name: `*_pb2_grpc.py` and the Dart files `*.pb.dart`, `*.pbenum.dart`,
  `*.pbgrpc.dart` and `*.pbjson.dart`. A Go file whose header holds the generated-code marker
  (`// Code generated ... DO NOT EDIT.`) is skipped too, whatever its name, so `stringer`, `mockgen`,
  `sqlc` and `protoc-gen-go` output no longer pulls the score down
  ([#155](https://github.com/tisankanj/slop-check/pull/155),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `change-history-comment` no longer flags a past participle that describes the value
  (`// Converted to UTC before we compare`), and `disclaimer-comment` no longer flags
  advice to the caller or a fake in a test file
  ([#157](https://github.com/tisankanj/slop-check/pull/157),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `narration-comment` reads `Sure` as a chat opener only as `Sure!` or `Sure, here`, and
  `Here's the updated ...` only before a code noun such as `function` or `version`, so the
  wrapped second line of a "make sure" comment and `// Here is the complete description...`
  stay clean ([#163](https://github.com/tisankanj/slop-check/pull/163),
  [@miscos330](https://github.com/miscos330)).
- Rust unit tests are read as test code: the lines from a `#[cfg(test)]` attribute to the end of its
  item, and `tests.rs` and `test.rs` files. A `dbg!` there is no longer flagged
  ([#153](https://github.com/tisankanj/slop-check/pull/153),
  [@miscos330](https://github.com/miscos330)).
- Rust functions marked `#[test]`, or with a runner attribute such as `#[tokio::test]`, are read as
  test code ([#171](https://github.com/tisankanj/slop-check/pull/171),
  [@monchorox](https://github.com/monchorox)).
- Rust runner attributes with nested arguments, such as `#[sqlx::test(fixtures("users"))]`, or with
  arguments split over several lines, are read as test code
  ([#173](https://github.com/tisankanj/slop-check/pull/173),
  [@Beehtrix](https://github.com/Beehtrix)).
- In languages with `//` comments, a line that starts with `*` outside a `/* */` block is read as
  code, so `*out = 0 // TODO: implement` is checked and its comment is found
  ([#154](https://github.com/tisankanj/slop-check/pull/154),
  [@miscos330](https://github.com/miscos330)).
- In Rust, a comment after a lifetime such as `&'a str` is found. The `'` no longer reads as the
  start of a character literal ([#158](https://github.com/tisankanj/slop-check/pull/158),
  [@hasan2733](https://github.com/hasan2733)).

## [1.4.0] - 2026-12-09

### Added

- The Action accepts `comment: on-findings`. It creates a PR comment only when there are findings,
  and still updates a comment it posted before
  ([#130](https://github.com/tisankanj/slop-check/pull/130),
  [@KiranSinha872](https://github.com/KiranSinha872)).
- An unknown top-level key in `.slopcheckrc.json`, such as `maxscore` or `ignores`, gives a warning,
  with a "Did you mean" hint when it is close to a real key
  ([#104](https://github.com/tisankanj/slop-check/pull/104),
  [@mrityunjay5004](https://github.com/mrityunjay5004)).
- A run that fails `--max-score` says why, with a line such as `Score 25 is above the limit of 3.`,
  and the JSON report gets `maxScore` and `passed`
  ([#105](https://github.com/tisankanj/slop-check/pull/105),
  [@iyazici00](https://github.com/iyazici00)).
- slop-check reads more file types: `.cxx`, `.hh`, `.hxx`, `.gradle`, `.phtml`, `.pm`, `.rake` and
  `.tfvars`, and files named `Rakefile`, `Gemfile` and `Dockerfile.*`
  ([#112](https://github.com/tisankanj/slop-check/pull/112),
  [@ryzetv7505](https://github.com/ryzetv7505)).
- Generated files are skipped by default: `*.pb.go`, `*_pb2.py`, `*.g.dart` and `*.freezed.dart`,
  beside `*.gen.*` and `*.generated.*`. Their lines counted towards the score and their comments
  were flagged, so a change with one empty catch and two generated files scored 2, not 25
  ([#151](https://github.com/tisankanj/slop-check/pull/151),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).

### Changed

- A broken `.slopcheckrc.json` stops the run with exit code 2 in the CLI and the Action: JSON that
  does not parse, a file that is not an object, or an invalid `maxScore`. Before, slop-check printed
  a warning, dropped the setting and went on, so a `maxScore` gate could pass without being applied
  ([#118](https://github.com/tisankanj/slop-check/pull/118),
  [@Dani-Google](https://github.com/Dani-Google)).
- The GitHub Action exits 2 for invalid inputs and Git errors. A score above `max-score` still exits
  1, so the two are told apart ([#126](https://github.com/tisankanj/slop-check/pull/126),
  [@imshah-id](https://github.com/imshah-id)).
- The repository has a security policy, a code of conduct and a `funding.json`. The README shows how
  to use `--ignore`, the Action outputs and `max-score`, and says what branch mode does when it
  finds no base branch.

### Fixed

- `empty-catch` and `catch-rethrow` read C# and Java catches whose `{` is on the next line, and
  `catch-rethrow` knows the C# `throw;`. A catch that only rethrows before another catch of the same
  `try` is left alone, because it lets that error skip the broader handler
  ([#127](https://github.com/tisankanj/slop-check/pull/127),
  [@Dani-Google](https://github.com/Dani-Google)).
- A Python `except` that only re-raises before another `except` of the same `try` no longer triggers
  `catch-rethrow` ([#129](https://github.com/tisankanj/slop-check/pull/129),
  [@KiranSinha872](https://github.com/KiranSinha872)).
- `empty-catch` flags empty Go error checks that assign `err` in the `if`, such as `if err := f();
  err != nil {}` ([#110](https://github.com/tisankanj/slop-check/pull/110),
  [@Dani-Google](https://github.com/Dani-Google)).
- `empty-catch` no longer flags a catch whose name says the error is dropped on purpose: `_`,
  `_error`, `ignore` or `ignored`, including Java's `catch (IOException ignored)` and Kotlin's
  `catch (_: IOException)`. `catch (e) {}` is still flagged
  ([#123](https://github.com/tisankanj/slop-check/pull/123),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)). In Dart only the first name counts, so
  `catch (e, _) {}` is still flagged and `catch (_, stack) {}` is left alone
  ([#138](https://github.com/tisankanj/slop-check/pull/138),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `empty-catch` recognizes deliberate PHP names such as `$ignored` and `$_`, and C++ names after a
  qualified type such as `const std::exception& ignored`
  ([#136](https://github.com/tisankanj/slop-check/pull/136),
  [@tanveerchana](https://github.com/tanveerchana)).
- `empty-catch` no longer flags a C++, C# or PHP catch that names only a type, such as `catch (...)
  {}`, `catch (const std::exception&) {}` or `catch (IOException) {}`. A named catch is still
  flagged, also with no space after `&` or `*` and with a comma in a template type
  ([#143](https://github.com/tisankanj/slop-check/pull/143),
  [@Phantom6Paradise7](https://github.com/Phantom6Paradise7);
  [#146](https://github.com/tisankanj/slop-check/pull/146) and
  [#147](https://github.com/tisankanj/slop-check/pull/147),
  [@miscos330](https://github.com/miscos330)).
- `placeholder-value` recognizes more API key and credential placeholder formats
  ([#106](https://github.com/tisankanj/slop-check/pull/106),
  [@RACHITALAAD](https://github.com/RACHITALAAD)).
- `placeholder-value` no longer flags the same words inside a sentence: `placeholder="Paste in your
  API key here"` is copy the field shows the user, not a value left behind. A value that stands on
  its own (`"your-api-key-here"`, `TOKEN=YOUR_API_KEY`) is still flagged
  ([#142](https://github.com/tisankanj/slop-check/pull/142),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `placeholder-value` and `debug-leftover` skip a file inside an `example`, `examples`, `sample`,
  `samples`, `demo`, `demos` or `fixtures` folder, not only one named `*.example.*`. A runnable
  sample holds `YOUR_API_KEY` and prints on purpose. Folders under `java/`, `kotlin/`, `scala/` or
  `groovy/` are a package name, so code in a `com.example` package is still checked
  ([#150](https://github.com/tisankanj/slop-check/pull/150),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `debug-leftover`, `type-escape` and the other rules that skip tests skip the pytest layouts
  (`tests.py`, `conftest.py`, `order_tests.py`), Cypress specs (`*.cy.ts`, a `cypress/` or `e2e/`
  folder) and manual mocks in `__mocks__/`, instead of checking them as production code
  ([#124](https://github.com/tisankanj/slop-check/pull/124),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- `narration-comment` flags `I've`, `I have` and `I'll` only before an edit verb, as in `// I've
  added a cache`, and `let me` only as whole words. Comments such as `// I'll be honest, this is
  slow` and `// let members join later` are left alone
  ([#131](https://github.com/tisankanj/slop-check/pull/131) and
  [#133](https://github.com/tisankanj/slop-check/pull/133),
  [@monchorox](https://github.com/monchorox)).
- A `//` comment after a JavaScript regex literal that holds a quote, such as `t.replace(/'/g, '');
  // strip quotes`, is read as a comment ([#107](https://github.com/tisankanj/slop-check/pull/107),
  [@mndoumghar](https://github.com/mndoumghar)).
- Perl POD blocks (`=head1` down to `=cut`) and the text after `__END__` or `__DATA__` in `.pl` and
  `.pm` files count as documentation, so code rules such as `placeholder-code` skip them
  ([#117](https://github.com/tisankanj/slop-check/pull/117),
  [@monchorox](https://github.com/monchorox)).
- Ruby rescue and debug checks cover Rakefiles, Gemfiles, `.rake`, `.gemspec` and `.ru` files, and
  PHP debug checks cover `.phtml` templates
  ([#115](https://github.com/tisankanj/slop-check/pull/115),
  [@Bembaby](https://github.com/Bembaby)).
- Branch mode falls back to another base when the remote's default branch was deleted or renamed
  ([#109](https://github.com/tisankanj/slop-check/pull/109),
  [@PandaHUN777](https://github.com/PandaHUN777)).
- When branch mode finds no `main`, `master` or `origin/HEAD`, it says so on stderr and in the scope
  line instead of quietly checking only uncommitted changes
  ([#134](https://github.com/tisankanj/slop-check/pull/134),
  [@monchorox](https://github.com/monchorox)).
- Tracked symbolic links are skipped in `--all` and branch mode, so a linked file is not counted
  twice or read outside the repository ([#108](https://github.com/tisankanj/slop-check/pull/108),
  [@iyazici00](https://github.com/iyazici00)).
- A closed stdout pipe, such as `slop-check --all | head -1`, ends the run quietly with its normal
  exit code (1 if the score is above the limit) instead of a stack trace and exit 1
  ([#103](https://github.com/tisankanj/slop-check/pull/103),
  [@mrityunjay5004](https://github.com/mrityunjay5004)).
- `.slopcheckrc.json` files saved with a UTF-8 byte order mark are read
  ([#98](https://github.com/tisankanj/slop-check/pull/98),
  [@PandaHUN777](https://github.com/PandaHUN777)).
- Long Action reports keep complete lines and show the severity counts and highest-priority findings
  first. The job log still has the full report
  ([#139](https://github.com/tisankanj/slop-check/pull/139),
  [@dongheun89](https://github.com/dongheun89)).
- In the GitHub Action, a broken `.slopcheckrc.json` shows each config error as an `::error::`
  annotation in the run summary instead of only in the raw step log, and the README says which
  config problems only give a warning ([#122](https://github.com/tisankanj/slop-check/pull/122),
  [@yztutu](https://github.com/yztutu)).
- On a `push` event, a shallow checkout whose `before` commit is not in the clone fails with the
  `fetch-depth: 0` hint instead of falling back to the default base and passing without checking
  anything. A force push on a full clone still falls back
  ([#119](https://github.com/tisankanj/slop-check/pull/119),
  [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- The Action fails with a clear message when `comment` is not `true`, `false` or `on-findings`, or
  `annotations` is not `true` or `false` ([#102](https://github.com/tisankanj/slop-check/pull/102),
  [@iyazici00](https://github.com/iyazici00)).
- The Action documents its score limit fallback and reports where the active limit came from
  ([#100](https://github.com/tisankanj/slop-check/pull/100),
  [@iyazici00](https://github.com/iyazici00)).
- The README pre-commit example sets a score limit, so the hook can block commits
  ([#97](https://github.com/tisankanj/slop-check/pull/97),
  [@iyazici00](https://github.com/iyazici00)).
- The README explains that pre-commit hides a passing hook's output and shows where `verbose: true`
  goes ([#101](https://github.com/tisankanj/slop-check/pull/101),
  [@hasan2733](https://github.com/hasan2733)).

## [1.3.0] - 2026-12-06

### Added

- `debug-leftover` flags Python `print(f"{x=}")` and `print` calls whose text says
  `debug`, `here`, `test` or `>>>`, such as `print("here")` and `print("debug:", user)`
  ([#57](https://github.com/tisankanj/slop-check/pull/57), [@hasan2733](https://github.com/hasan2733)).
- The Action has `findings` and `label` outputs next to `score`
  ([#64](https://github.com/tisankanj/slop-check/pull/64), [@kalongol](https://github.com/kalongol)).
- A repeatable `--ignore <glob>` flag skips matching paths on top of the config's `ignore` list
  ([#56](https://github.com/tisankanj/slop-check/pull/56), [@90053Ayush2007](https://github.com/90053Ayush2007)).
- A workflow adds the author of each merged pull request to the README contributors list, once.
- `debug-leftover` flags Rust `dbg!`, Ruby `binding.pry`, `binding.irb` and `byebug`, and PHP
  `var_dump`, `dd` and `dump`, each only in its own language
  ([#28](https://github.com/tisankanj/slop-check/pull/28), [@Tejaa11](https://github.com/Tejaa11)).
- `CHANGELOG.md` records every release ([#29](https://github.com/tisankanj/slop-check/pull/29),
  [@chenxiaokeng666-prog](https://github.com/chenxiaokeng666-prog)).
- A GitHub release workflow runs the tests on Node.js 26, publishes stable releases to npm with
  provenance, and advances the `v1` tag after publishing.

### Changed

- The npm package leaves out `action.yml`, `src/action.js` and `src/action-main.js`, the GitHub
  Action code the CLI never loads
  ([#66](https://github.com/tisankanj/slop-check/pull/66), [@AmmarBasha2011](https://github.com/AmmarBasha2011)).
- The README links to the Action's GitHub Marketplace listing, updates contributor credits, and
  invites readers to star the repository.
- The README explains how to run slop-check, documents supported languages and language-specific
  rules, and answers common questions.

### Fixed

- `--max-score` accepts only digits: an empty value, `0x1e` and `1e1` are rejected in
  both the CLI and the Action, with the existing "whole number from 0 to 100" error
  ([#58](https://github.com/tisankanj/slop-check/pull/58), [@hasan2733](https://github.com/hasan2733)).
- A change with at least one finding scores at least 1, so `--max-score 0` no longer passes a
  large change that has a finding ([#60](https://github.com/tisankanj/slop-check/pull/60), [@Dani-Google](https://github.com/Dani-Google)).
- Folder patterns such as `docs`, `docs/`, `./docs/**` and `/docs/**` in `ignore` match the
  folder ([#65](https://github.com/tisankanj/slop-check/pull/65), [@viditsharma1405](https://github.com/viditsharma1405)).
- `placeholder-code` reads JSX comments such as `{/* ... existing code ... */}`
  ([#61](https://github.com/tisankanj/slop-check/pull/61), [@s1reyash](https://github.com/s1reyash)).
- Files under a capitalized test folder such as Symfony's `Tests/` count as test code
  ([#63](https://github.com/tisankanj/slop-check/pull/63), [@kalongol](https://github.com/kalongol)).
- The Action turns the PR comment off for `comment: False` and `comment: FALSE`, not
  just `comment: false`, so `comment` and `annotations` are read the same way
  ([#59](https://github.com/tisankanj/slop-check/pull/59), [@hasan2733](https://github.com/hasan2733)).
- The CLI rejects a base ref supplied with `--staged` or `--all` and exits with code 2
  ([#27](https://github.com/tisankanj/slop-check/pull/27),
  [@rishav-raj-genx](https://github.com/rishav-raj-genx)).
- Tests remove their temporary repositories during teardown
  ([#26](https://github.com/tisankanj/slop-check/pull/26),
  [@chenxiaokeng666-prog](https://github.com/chenxiaokeng666-prog)).

## [1.2.0] - 2026-12-06

### Added

- Added a pre-commit hook. Use `rev: v1.2.0` in `.pre-commit-config.yaml`
  ([#20](https://github.com/tisankanj/slop-check/pull/20),
  [@Prakash-codeMaker](https://github.com/Prakash-codeMaker)).

### Fixed

- The GitHub Action follows GitHub's pagination links to find its report on pull requests with more
  than 100 comments ([#6](https://github.com/tisankanj/slop-check/pull/6),
  [@flipcyde101](https://github.com/flipcyde101)).
- The Action updates only its own marked comment, preserving comments that quote the report
  ([#19](https://github.com/tisankanj/slop-check/pull/19),
  [@flipcyde101](https://github.com/flipcyde101)).
- The Action limits each GitHub API request to ten seconds
  ([#18](https://github.com/tisankanj/slop-check/pull/18), [@kr-subh](https://github.com/kr-subh)).
- Unexpected CLI failures keep their stack trace and exit with code 2
  ([#17](https://github.com/tisankanj/slop-check/pull/17),
  [@haseemajaz](https://github.com/haseemajaz)).

Workflows using `tisankanj/slop-check@v1` picked up this release automatically.

## [1.1.0] - 2026-11-30

### Added

- `empty-catch` detects empty `if err != nil` blocks in Go and leaves error returns and blocks with
  `else` alone ([#5](https://github.com/tisankanj/slop-check/pull/5)).
- `empty-catch` detects empty Ruby `rescue` blocks that omit the exception class or catch
  `StandardError` or `Exception`. Specific exception classes, rescues with comments, and inline
  `rescue nil` stay quiet ([#7](https://github.com/tisankanj/slop-check/pull/7)).
- The GitHub Action annotates up to ten findings per step on the pull request diff, starting with
  the highest weights. Set `annotations: false` to turn off annotations
  ([#8](https://github.com/tisankanj/slop-check/pull/8)).

Workflows using `tisankanj/slop-check@v1` picked up this release automatically.

Thanks to [@flipcyde101](https://github.com/flipcyde101), the project's first outside contributor,
for all three changes.

## [1.0.0] - 2026-11-19

### Added

- Released the `slop-check` CLI to scan lines added by a branch for AI leftovers and score the
  change from 0 to 100. The first release had 14 rules, with 12 enabled by default, tuned against
  Express, Requests, Cobra, and Ky.
- Added a GitHub Action that writes a job summary, keeps one pull request comment up to date, and
  can fail the check when the score exceeds `max-score`.
- Included `--all` and `--staged` scan modes, `--json` and `--badge` output, `.slopcheckrc.json`
  configuration, and `slop-check-ignore` comments.
- Published the dependency-free CLI as `@tisankan/slop-check` for Node.js 20 or later.

[Unreleased]: https://github.com/tisankanj/slop-check/compare/v1.11.0...main
[1.11.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.11.0
[1.10.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.10.0
[1.9.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.9.0
[1.8.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.8.0
[1.7.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.7.0
[1.6.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.6.0
[1.5.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.5.0
[1.4.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.4.0
[1.3.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.3.0
[1.2.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.2.0
[1.1.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.1.0
[1.0.0]: https://github.com/tisankanj/slop-check/releases/tag/v1.0.0
