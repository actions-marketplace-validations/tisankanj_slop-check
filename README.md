# slop-check

[![slop score](https://img.shields.io/badge/slop_score-0-brightgreen)](https://github.com/tisankanj/slop-check)
[![ci](https://github.com/tisankanj/slop-check/actions/workflows/ci.yml/badge.svg)](https://github.com/tisankanj/slop-check/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@tisankan/slop-check)](https://www.npmjs.com/package/@tisankan/slop-check)
[![socket](https://socket.dev/api/badge/npm/package/@tisankan/slop-check)](https://socket.dev/npm/package/@tisankan/slop-check)
[![marketplace](https://img.shields.io/badge/marketplace-slop--check-blue?logo=github)](https://github.com/marketplace/actions/slop-check)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![sponsor](https://img.shields.io/badge/sponsor-tisankanj-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/tisankanj)

**Catch AI slop in your diff before your reviewer does.**

slop-check is a free, zero-dependency linter for the leftovers of AI-generated
code. AI writes code fast, and it leaves things behind: swallowed errors,
`// ... existing code ...` pasted from a chat, comments that narrate the edit,
`as any`, debug logs. slop-check reads only the lines your git diff adds, flags
those leftovers with a one-line reason, and gives the change one number: the
slop score.

Run it as a command line tool, a GitHub Action or a pre-commit hook. It works the
same whether the code came from Claude Code, Cursor, GitHub Copilot, ChatGPT or a
person.

![slop-check output on a 16-line change: 10 findings, slop score 100, Pure slop](docs/demo.png)

<details>
<summary>The 16 lines behind this screenshot</summary>

```ts
import { db } from './db';

// Get user by id
export async function getUserById(id: string) {
  try {
    const user = await db.users.find(id);
    console.log('user:', user);
    return user;
  } catch (error) {}
}

// Updated to use the new cache API
export function saveUser(user: any) {
  // ... existing code ...
  console.log('✅ User saved');
}

// In a real application you would rotate this key
const apiKey = 'your-api-key-here';
```

Commit message: `feat: supercharge user caching`. <!-- slop-check-ignore -->

</details>

If slop-check is useful to you, a star helps other developers find it. To support the
work, you can sponsor it on [GitHub Sponsors](https://github.com/sponsors/tisankanj)
or [Buy Me a Coffee](https://buymeacoffee.com/tisankanj).

## Try it

Run it inside any git repo, on any branch. No config, no dependencies, no API keys.

```bash
npx @tisankan/slop-check
```

It compares your branch with `main` (or `master`, or `origin/HEAD`) and includes
uncommitted changes, and new files that git does not ignore, even before you `git add` them.
If it finds none of these bases, it says so on stderr and checks only uncommitted
changes. Pass the base to check the branch: `slop-check trunk`.
Needs Node.js 20 or newer. To install it once: `npm i -g @tisankan/slop-check`,
then run `slop-check`.

```bash
npx @tisankan/slop-check --all       # every tracked file
npx @tisankan/slop-check --staged    # staged changes, for a git hook
npx @tisankan/slop-check develop     # compare with another base
npx @tisankan/slop-check main..feat  # check a commit range without checking out feat
```

## What's your repo's slop score?

```bash
npx @tisankan/slop-check --all --badge
```

That prints a badge for your README, like the one at the top of this page:

```markdown
[![slop score](https://img.shields.io/badge/slop_score-0-brightgreen)](https://github.com/tisankanj/slop-check)
```

| Score | Label |
| --- | --- |
| 0 | Hand-written |
| 1 to 10 | Mostly human |
| 11 to 30 | Needs a once-over |
| 31 to 60 | Sloppy |
| 61 to 100 | Pure slop |

The score is slop points per 100 added lines, capped at 100. A high finding is
worth 5 points, a medium one 3, a low one 1. Changes under 20 lines count as 20,
so one small slip does not score like a disaster. Any change with a finding scores
at least 1, so `--max-score 0` always catches it.

## GitHub Action: check every pull request

```yaml
# .github/workflows/slop-check.yml
name: slop-check
on: [pull_request, merge_group]

permissions:
  contents: read
  pull-requests: write

jobs:
  slop-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: tisankanj/slop-check@v1
        with:
          max-score: 30
```

The action writes the report to the job summary, prints inline annotations on
the diff, and keeps one comment on the pull request up to date. It is also listed
on the [GitHub Marketplace](https://github.com/marketplace/actions/slop-check).

| Input | Default | What it does |
| --- | --- | --- |
| `paths` | empty | Path or glob inside the repository to check, one per line or comma separated. Relative paths are read from `working-directory`, giving each package in a monorepo its own score and `max-score`. Brace lists such as `{a,b}` and a leading `!` are not supported and fail the job. Empty checks the whole repository. |
| `scope` | `diff` | What to check. `diff` checks the changes since the base, as on a pull request. `all` checks every tracked file, which a `schedule` or `workflow_dispatch` run needs, since there is no diff there. |
| `baseline` | empty | With `scope: all`, hide findings recorded in this file relative to the repository root. An empty input uses `baseline` from `.slopcheckrc.json`. A missing file or a path outside the repository fails the job. Needs v1.8.0 or later. |
| `max-score` | empty | Fail the job when the score is above this whole number from 0 to 100. An empty input uses `maxScore` from `.slopcheckrc.json` if set. With neither limit set, scores do not fail the job. |
| `fail-on` | empty | Fail the job when any finding is at or above this severity: `high`, `medium` or `low`, whatever the score. An empty input uses `failOn` from `.slopcheckrc.json` if set. Any other value fails the job. |
| `working-directory` | empty | Folder inside the workspace that holds the repository to check, for a repository checked out with `actions/checkout` `path:`. It does not narrow the check to part of a repository: the whole repository that holds the folder is checked. A path outside the workspace fails the job. |
| `config` | empty | Path inside the repository to a config file to read instead of `.slopcheckrc.json`, with the same meaning as `--config`. Relative paths are read from `working-directory`. A missing file or a path outside the repository fails the job. Needs v1.11.0 or later. |
| `sarif-file` | empty | Write the results as a SARIF report to this path, for [code scanning](#github-code-scanning-sarif). The path is relative to the workspace, not to `working-directory`, and its folder must exist. A path outside the workspace fails the job. Notebook findings are not in the report. Needs v1.8.0 or later. |
| `comment` | `true` | Post one PR comment and update it on every push. Use `on-findings` to skip creating a comment on clean PRs while updating earlier reports, or `false` to disable comments. Takes `true`, `false` or `on-findings`, in any case; any other value fails the job. |
| `annotations` | `true` | Show up to 8 high findings as errors, 10 medium as warnings and 10 low as notices on the diff. Notebook findings get no annotation. The log reports any truncation. Only `max-score` and `fail-on` can fail the step for findings. Takes `true` or `false`, in any case; any other value fails the job. |
| `pull-request-text` | `false` | Check the pull request title and description with the commit message rules. Lines inside code fences and HTML comments are skipped. `paths` does not limit it. Takes `true` or `false`, in any case; any other value fails the job. Needs v1.11.0 or later. |
| `github-token` | `github.token` | Token used for the comment. |

To check an edited title or description, add `edited` to the workflow's `pull_request` types:
`types: [opened, synchronize, reopened, edited]`.

Outputs: `score`, `findings` (the number of findings), `label` (for example
`Mostly human`) and, when `sarif-file` is set, `sarif-file` (the absolute path of the report).
Since v1.9.0: `high`, `medium` and `low` (the number of findings of each level, without `"warn"` rules) and `passed`
(`true` or `false`, after `max-score` and `fail-on`). Since v1.12.0: `suppressed` (findings that `slop-check-ignore`
markers hid), `suppressed-files` (files that a `slop-check-ignore-file` marker skipped) and `baselined` (findings that
the baseline hid, empty without a baseline). Give the step an `id`, such as `id: slop`, to
read them in later steps as `${{ steps.slop.outputs.score }}`. A later step runs after a failed check only
with a condition such as `if: always() && steps.slop.outputs.high > 0`. After a usage or Git error the outputs
are empty. Pull requests from forks get a read-only token, so they get the job summary but no comment.

If a self-hosted runner needs an HTTP proxy, set `HTTP_PROXY`/`HTTPS_PROXY` as
appropriate, and set `NODE_USE_ENV_PROXY: '1'` in the slop-check step's `env`.
The Action runs on Node.js 24; its `fetch` only uses those proxy variables when
that setting is enabled. Comment failures still leave the report in the job
summary and do not change the score or severity gates. Comment requests retry up
to two times on 5xx (waiting 1 and then 3 seconds) and on rate limits with a
valid `retry-after` of at most 30 seconds. It stops when the server requires a
longer wait or the primary rate limit is exhausted. A POST that timed out or
got a 5xx is checked for the comment before it is sent again.

The PR comment keeps the last score in a hidden line, so after a push it shows `, was 45`
when the score changed. The job summary does not change.

The Action links each file finding in the comment and job summary to its line at the checked
commit. Links are omitted when `working-directory` is set.

On `push`, a branch other than the default branch is compared with its merge base with
the default branch, so every push scores the whole branch, not only the new commits.
That needs the default branch in the checkout: use `actions/checkout` with
`fetch-depth: 0`. A push to the default branch is compared with the commit before the push;
on a first push or after a force push, when that commit is absent, the Action stops with
exit 2 and asks for `scope: all` instead of passing with nothing checked.

On a pull request, when the diff changes `.slopcheckrc.json` or a file it extends, the Action
prints a warning and adds one line to the comment and job summary. The score and gates do not change.

### Under `pull_request_target`

Some teams use `pull_request_target` so fork PRs get a token that can comment. That event runs
from the base branch, and `actions/checkout` checks the base branch out by default, so there would
be nothing to check. slop-check stops with an error in that case instead of reporting a clean PR.
Check out the PR head commit:

```yaml
on: pull_request_target

permissions:
  contents: read
  pull-requests: write

jobs:
  slop-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          ref: ${{ github.event.pull_request.head.sha }}
          fetch-depth: 0
          persist-credentials: false
          # Lets checkout v7 read a fork. Safe only while no step runs code from the PR.
          allow-unsafe-pr-checkout: true
      - uses: tisankanj/slop-check@v1
```

`actions/checkout@v7` refuses to check out a fork under `pull_request_target` unless `allow-unsafe-pr-checkout`
is `true`. The refusal guards against a real attack: the job has a token that can write and can read the
repository's secrets, so code from a fork that runs in it can use both. With the input set, nothing stops that
any more except the steps you write.

slop-check only reads files and never runs the PR's code. Do not add steps to this workflow that build, test,
install or run anything from the PR. Put those in a separate `pull_request` workflow. GitHub's
[guide to `pull_request_target`](https://gh.io/securely-using-pull_request_target) has more on the risk. If you do
not need a comment on fork PRs, use the `pull_request` event and none of this applies.

The Action exits 1 when the score exceeds the configured limit and 2 for
invalid inputs, Git errors, or a broken `.slopcheckrc.json`. When a run stops with exit 2, the job
summary shows the error. If a slop-check comment already exists for the same folder and paths, it is
updated to say the run could not check the change; no new comment is created, and `comment: false`
posts nothing. A wrong input value stops the run before it reads the folder, so the comment stays as it is.

## Rules: what slop-check flags

| Rule | Weight | Catches |
| --- | --- | --- |
| `empty-catch` | high | `catch (e) {}`, `except: pass`, `if err != nil {}` and empty Ruby, PowerShell or Swift catch-all handlers |
| `focused-test` | high | Focused JavaScript and TypeScript tests (`it.only()`, `fit()`), RSpec examples and groups (`:focus`, `fdescribe`), and Ginkgo calls (`FIt`, `FDescribe`) |
| `placeholder-code` | high | `// ... existing code ...`, `// code unchanged`, `// TODO: implement`, Kotlin `TODO()` and C# `throw new NotImplementedException()` outside test files |
| `edit-marker` | high | `<<<<<<< SEARCH`, `>>>>>>> REPLACE`, `*** Begin Patch`, `*** Update File: ` |
| `source-code-fence` | high | Markdown backtick fence on the first or last non-blank line of a code file |
| `chat-citation` | high | `:contentReference[oaicite:2]`, `【4†source】`, `turn0search3` <!-- slop-check-ignore chat-citation --> |
| `placeholder-test` | medium | `expect(true).toBe(true)`, `it('...', () => {})`, `assert True`, `assertTrue(true)`, `assert!(true)`, `XCTAssertTrue(true)` |
| `catch-rethrow` | medium | A catch block that only rethrows |
| `debug-leftover` | medium | `debugger`, `console.log('user:', user)`, `breakpoint()`, `ipdb.set_trace()`, `dbg!`, `binding.pry`, `binding.break`, `var_dump()`, `print(f"{x=}")` |
| `type-escape` | medium | `as any`, `: any`, `Promise<any>`, `as unknown as T`, `@ts-ignore`, `@ts-nocheck`, bare `# type: ignore` |
| `lint-escape` | low | Bare `eslint-disable`, `# noqa`, `# flake8: noqa`, `# ruff: noqa`, `# pylint: disable=all`, `//nolint`, `@SuppressWarnings("all")`, `@Suppress("ALL")`, `#pragma warning disable`, `# rubocop:disable all`, `// swiftlint:disable all`, `# mypy: ignore-errors`, `#![allow(warnings)]`, `#[allow(clippy::all)]`, `phpcs:disable`, `@phpstan-ignore-line` |
| `change-history-comment` | medium | `// Updated to use ...`, `// Added error handling` |
| `narration-comment` | medium | `// Let me ...`, `// I've added ...`, `// As requested` |
| `chat-reply-markdown` | medium | `Certainly! Here is the updated README:`, `I hope this helps!` in a Markdown line, outside code fences |
| `sandbox-path` | medium | `sandbox:/mnt/data/report.csv`, `'/mnt/data/report.csv'`, `'/mnt/user-data/outputs/...'` <!-- slop-check-ignore sandbox-path --> |
| `disclaimer-comment` | medium | `// In a real application you would ...`, `// This is a placeholder` outside tests |
| `placeholder-value` | medium | `'your-api-key-here'`, `YOUR_API_KEY`, `REPLACE_ME`, unquoted YAML placeholders, and Markdown template blanks |
| `secret-fallback` | medium | `process.env.JWT_SECRET \|\| 'secret'`, `os.environ.get('SECRET_KEY', 'x')`, `ENV.fetch('API_TOKEN', 'x')` in JS, TS, Vue, Svelte, Python and Ruby |
| `restating-comment` | low | `// get user by id` above `getUserById(id)` |
| `commented-out-code` | low | Two or more comment lines in a row that are all code |
| `emoji-in-code` | low | Emoji in log calls and at the start of comments |
| `buzzword` | low | Brochure phrases in comments, docs and commit messages |
| `em-dash` | low | The em dash character. **Off by default.** |
| `chat-reply-commit` | medium | Chat replies such as `Here's a commit message` or `I hope this helps!` at the start of a commit message line |
| `ai-attribution` | high | Tool credit lines in commits. **Off by default.** |

Every rule, with bad and good examples: [docs/rules.md](docs/rules.md).

## Supported languages

slop-check checks these languages and file types:

| Comment style | Languages |
| --- | --- |
| `//` | JavaScript, TypeScript, Java, Kotlin, Scala, Go, Rust, Swift, Dart, C, C++ (also `.ipp`, `.tpp`, `.inl`, `.cppm`, `.ixx`, `.c++`, `.h++`, `.ino`), Objective-C and Objective-C++ (.m, .mm), C# (also `.csx`), PHP (also `#`, except `#[Attribute]`, and `{{-- --}}` in `.blade.php`), Groovy (including `Jenkinsfile`), Zig, Solidity, SCSS, Less, F#, GLSL, HLSL, WGSL, Metal, Protobuf, Prisma, Bicep |
| `/* */` | CSS |
| `<!-- -->`, plus `<script>` and `<style>` blocks | HTML, Vue, Svelte, Astro |
| `#` | Python (also `.pyw` and `.pyi`), Ruby (including the build files below), Shell (sh, bash, zsh, ksh, `.bashrc`, `.zshrc`, `.zshenv`), PowerShell (`.ps1`, `.psm1`, `.psd1`), YAML, TOML, Terraform and HCL (also `//` and `/* */`), R, Perl, Elixir, Julia, Dockerfile, Containerfile, Makefile (.mk), Nim, Crystal, GDScript, fish, GraphQL, CMake, Bazel and Starlark (`BUILD`, `WORKSPACE`, `.bazel`, `.bzl`, `.star`) |
| `--` | SQL (also `/* */`, except `/*+ */` hints), Lua, Haskell |
| Extensionless scripts | Files without an extension whose first line is a `#!` shebang for `sh`, `bash`, `zsh`, `node`, `python`, `python3`, `ruby`, `perl`, `fish` or `pwsh` (with or without `env`) |
| Text | Markdown (`.md`, `.markdown`), MDX and plain text (buzzwords, chat citations (`chat-citation`) and sandbox paths (`sandbox-path`), plus template placeholders and chat replies (`chat-reply-markdown`) in Markdown) |
| Code cells | Jupyter notebooks (`.ipynb`) |

In HTML, Vue and Svelte files, a `<script>` block is read as JavaScript (TypeScript with
`lang="ts"`) and a `<style>` block as CSS (SCSS or Less with `lang="scss"` or `lang="less"`).
In Astro files, the frontmatter between the first two `---` lines and `<script>` blocks are read
as TypeScript, and `<style>` blocks as CSS.
Text and tags on the page are content, so only their `<!-- -->` comments are read.
The block a change sits in is found from the whole file. With `--stdin` only the diff's added
lines are seen, so a change inside a `<script>` or `<style>` block is read as script or style
only when the diff adds its opening tag too.

A few rules need to understand the code itself. `empty-catch` knows
`catch (e) {}` in JavaScript, TypeScript, Java, Kotlin, C#, C++, Dart and PHP,
empty handlers on discarded promise chains in JavaScript and TypeScript,
Python `except`, Go `if err != nil {}`, Ruby `rescue`, and broad PowerShell and
Swift `catch` blocks. `type-escape` covers TypeScript and Python. `debug-leftover` also knows Rust `dbg!`, Ruby
`binding.pry`, `binding.irb`, `binding.break`, `binding.b` and `byebug`, PHP `var_dump`, `dd` and `dump`, and
Python `pdb.set_trace()`, `ipdb.set_trace()`, `pudb.set_trace()`, `print(f"{x=}")` and `print("here")`.
It also flags plain print calls with debug-only messages in Java, Go, C#, Kotlin, Ruby, Rust and PHP.
Ruby checks also cover `Rakefile`, `Gemfile`, `Vagrantfile`, `Podfile`, `Fastfile`,
`Appfile`, `Brewfile`, `Guardfile`, `.rake`, `.gemspec` and `.ru`
files, and PHP checks also cover `.phtml` templates. Files in other languages
are skipped.

For Jupyter notebooks (`.ipynb`), the CLI checks every code cell with `--all` or `--staged`, and only
the code cells whose source changed when it checks a branch or a range. The GitHub Action does the same:
every code cell with `scope: all`, and the changed ones with `scope: diff`. A notebook that was renamed and
run again in the same change can count as new. `--path` works in all of them.
It uses the kernel language, defaulting to Python if none is recorded. A cell that starts with `%%javascript`,
`%%js`, `%%bash`, `%%sh`, `%%sql`, `%%ruby`, `%%perl` or `%%python` is read in that language, and a `%%writefile`
cell in the language of its file. `%%time`, `%%timeit`, `%%prun` and `%%capture` keep the kernel language. A cell
with another magic, or a file type that slop-check does not read, is skipped. Text, Markdown and `--json`
reports use one-based cell and cell-local line numbers. `slop-check-ignore-file` in any code cell counts
for the whole notebook. Markdown, cell output, and notebook metadata are not linted, and no cell is
executed. The same 1 MiB source-file limit applies to notebooks.
Stdin diffs and the `github`, `sarif` and `gitlab` formats do not check notebooks. The Action lists
notebook findings in the job log, the job summary and the PR comment, and counts them in the score. It
gives them no annotation and no SARIF result, because a cell line is not a line of the `.ipynb` file.

## Quiet on human code

Before release, every rule ran against express, requests, cobra and ky: about
83,000 lines of code written by people. Any rule that fired on normal human code
more than once in ten was narrowed or switched off. On those four repos the
default rules now report 23 findings in total, almost all of them real restating
comments and real casts such as `as any`.

To repeat that run on the pinned commits, run `npm run calibrate` from a clone
of this repo (or `npm run calibrate -- --rule <id>` to inspect each finding).
See [scripts/calibrate.js](scripts/calibrate.js) and
[CONTRIBUTING.md](CONTRIBUTING.md#adding-or-changing-a-rule).

If slop-check flags something a careful person wrote on purpose, that is a bug.
Please [open an issue](https://github.com/tisankanj/slop-check/issues) with the line.

## Anti-slop, not anti-AI

slop-check does not try to guess whether AI wrote your code, and it does not care.
It flags leftovers a reviewer would ask you to remove, whoever typed them. That is
also why AI credit lines in commits are off by default: many teams require them.

## Config

Optional `.slopcheckrc.json` in the repo root. Command line flags win over it. A broken config (bad JSON, a non-object, an invalid `base`, `baseline`, `maxScore`, `failOn` or `customRules`, or a missing, invalid, out-of-repo or looping `extends` file) is a usage error: slop-check exits `2` instead of running with defaults. Unknown keys, unknown rule names, and a wrong type for `rules`, `ignore` or `overrides` only give a warning.

Run `slop-check --init` to create a starter file in the repository root. It never replaces an existing one.

```json
{
  "$schema": "https://raw.githubusercontent.com/tisankanj/slop-check/v1.11.0/schema/slopcheckrc.schema.json",
  "rules": { "em-dash": "on", "buzzword": "warn", "restating-comment": "off" },
  "ignore": ["docs/legacy/**", "**/*.generated.ts"],
  "overrides": [
    { "files": ["docs/**"], "rules": { "em-dash": "off" } },
    { "files": ["tools/dev-server/**"], "rules": { "debug-leftover": "off" } }
  ],
  "maxScore": 30,
  "failOn": "high"
}
```

The `$schema` line is optional. It gives completion and typo warnings in editors that read JSON
Schema, and it works from v1.6.0 on.

`base` names the branch to compare with when no base or range is given on the command line, for a team
that does not merge into `main`: `"base": "develop"`. When there is no local `develop`, `origin/develop`
is used. A name that does not exist exits `2`. In the Action, a pull request keeps its own base. `base`
needs v1.12.0 or later.

Each rule in `rules` or `overrides` accepts `"on"`, `"off"` or `"warn"`. Setting a rule to
`"warn"` keeps it running and reports its findings (marked `[warn]` in text, `"level": "warn"` in
JSON, `note` in SARIF, `info` in GitLab, and `::notice` in GitHub Actions), without counting them
toward the score, `--max-score` or `--fail-on`. In the Action, the same holds for `max-score` and
`fail-on`, and `comment: on-findings` still posts a comment for a warning. `"warn"` needs v1.11.0 or later.

`ignore` supports `**`, `*` and `?` glob patterns. You can use folder names such as
`docs` or `docs/` to ignore a folder and its contents at any depth, or explicit
patterns such as `./docs/**` and `/docs/**`. A leading `/` or `./` anchors a name or
folder to the repo root, so `/docs/`, `./docs/`, `/index.js` and `./index.js`
match only at the root while `index.js` matches at any depth. A folder path with
a slash, such as `src/legacy` or `src/*`,
matches that folder and every file under it. A leading `!` in `ignore` takes matching
paths back out of the built-in ignore list and earlier `ignore` entries, for example
`"ignore": ["!tools/build/**"]`. That also brings back a `node_modules` folder inside it.
The leading `!` needs v1.11.0 or later. Brace lists are not supported and produce a warning in
config patterns. `[` and `]` match themselves, so a route folder such as `app/[slug]/**`
works as written, but `[abc]` ranges are not supported.

`overrides` sets rules to `"on"`, `"off"` or `"warn"` for matching paths without ignoring the
rest of the rules on those files. Each entry takes `files` (using the same glob
patterns as `ignore`) and `rules`. Later entries win over earlier ones, and every
matching entry wins over the top-level `rules`. Commit messages have no path, so
`overrides` never applies to them.

`customRules` defines project-specific regular expression rules without forking slop-check:

```json
{
  "customRules": [
    {
      "id": "no-fixme",
      "pattern": "\\bFIXME\\b",
      "message": "FIXME left in the change.",
      "weight": "medium",
      "files": ["src/**"],
      "in": "comment"
    }
  ]
}
```

Each entry needs `id` (lowercase letters, digits and hyphens, not matching a built-in rule),
`pattern` (a JavaScript regular expression) and `message`. `weight` (`"high"`, `"medium"` or
`"low"`, default `"medium"`), `files` (the same glob list as `overrides`) and `in` (`"code"`,
`"comment"` or `"commit"`) are optional. Without `in`, a custom rule checks every added line of
matching files; `"code"` skips comments and docstrings, `"comment"` checks comment text only, and
`"commit"` checks commit messages and pull request text. Custom rules work with
`slop-check-ignore` markers, `rules`, `overrides`, `--fail-on`, `--rule`, `--list-rules`,
`--print-config`, `extends` and every report format.

A pull request can change the config, so a slow `pattern` must not hang the run. A pattern with nested
repeats, such as `(a+)+$`, is refused when the config is read. Any other pattern that needs more than
one second on one line stops the run. Both exit `2`. Custom rules skip lines over 1,000 characters.
A clashing or duplicate `id`, a pattern that does not compile, and a `message` that is missing or has a
line break exit `2` too. `customRules` needs v1.12.0 or later.

On the command line, `--ignore <glob>` adds a pattern on top of this list. Repeat
it to add more: `npx @tisankan/slop-check --ignore docs --ignore "**/*.generated.ts"`.
A leading `!` works here too.

To share settings between config files in a repository, add `"extends": "./base.json"` or a list such as
`"extends": ["./base.json", "./strict.json"]` (needs v1.10.0 or later). Paths are read relative to the config file and must
stay inside the repository. Later base files win over earlier ones, and the local file wins key by key. `rules` merge
rule by rule, and `ignore` and `overrides` lists are joined. Warnings name the file they come from. A missing or
broken base file, a path outside the repository, a loop, or more than 100 base files exits `2`.

To use other settings for one run, name another file: `slop-check --all --config ci/strict.json`. The path is
read from the folder you run the command in. The file is read in place of the `.slopcheckrc.json` in the root, and
the two are not merged. Its globs and its `baseline` path stay relative to the repository root. A missing file is a
usage error. `--list-rules --config <file>` shows which rules the file turns on. Needs v1.9.0 or later. The Action's
`config` input does the same, with relative paths read from `working-directory`.

Files over 1 MiB are skipped in `--all` and untracked scans, and the report names how many.
Dependencies, build output, lockfiles, minified files and generated code (`*.pb.go`, `*_pb2.py`, `*_pb2_grpc.py` and their `.pyi` stubs, `*.g.dart`, `*.freezed.dart`, `*.pb.dart`, `*.pbenum.dart`, `*.pbgrpc.dart`, `*.pbjson.dart`) are skipped already.
Files that `.gitattributes` marks `linguist-generated` or `linguist-vendored` (bare or `=true`) are skipped as well. `=false` on a narrower pattern takes a file back out of that mark, but not out of the built-in list above. `--stdin` does not read `.gitattributes`. In the GitHub Action a pull request check needs Git 2.40 or later for this; with an older Git the marked files are still checked.
A Go file whose header holds the [generated-code marker](https://go.dev/s/generatedcode) (`// Code generated ... DO NOT EDIT.`) is skipped too, whatever its name.
In every other language a file is skipped when a `//`, `/* */` or `#` comment at its top is that line, or is `@generated`, alone or as in `@generated by protoc-gen-es`.
The same applies when a header comment line starts with `This file is auto-generated.`, `This file is automatically generated`, `Generated by the protocol buffer compiler.  DO NOT EDIT!`, `<auto-generated>` or `<auto-generated />`.
Mentions in the middle of a sentence or after the first line of code do not count.
Add `slop-check-ignore` anywhere on a line to skip that line, or list rule ids after it (`slop-check-ignore empty-catch` or `slop-check-ignore empty-catch, restating-comment`) to skip only those rules. Separate rule ids with commas or spaces. Any other text after the marker (such as `slop-check-ignore: test fixture`) still skips the whole line.
Put `slop-check-ignore-next-line` on the line above to skip only the next line, or list rule ids after it (`slop-check-ignore-next-line empty-catch`) to skip only those rules on the next line.
Add `slop-check-ignore-file` anywhere in a file to skip the whole file, or wrap a section in `slop-check-ignore-start` and `slop-check-ignore-end` to skip the lines between them. They all work in branch, `--staged` and `--all` mode, and the file and block markers read a rule list the same way: `slop-check-ignore-file empty-catch, debug-leftover` skips only those two rules in the file, and `slop-check-ignore-start empty-catch` skips only that rule down to the matching `slop-check-ignore-end`.
In Markdown and MDX code fences, file and block markers are examples. A line or next-line marker still works inside the fence. An ignore block outside the fence covers the example too. With `--stdin` a fence can start above the diff, so every marker counts there.

A next-line, file or block marker must start a line or follow a comment opener (`//`, `/*`, `*`, `#`, `--`, `<!--`), so prose that only names it does nothing, and `slop-check-ignore-startup` is not a marker. A longer string that holds a comment opener and then the marker still counts. Blocks do not nest: a second `-start` inside a block does nothing, and the first `-end` closes the block. A `-start` with no `-end` skips the rest of the file. The markers are read from the whole file, so a marker on an unchanged line counts; with `--stdin` only the diff's added lines are seen. When a file is skipped and nothing else is left to check, the report says how many files the marker skipped.

A marker that hides a finding is counted in the report: `Markers hid 2 findings.` appears in the text and Markdown reports, and `--json` has the count in `suppressed`. A file marker with rule ids counts the findings it hides the same way. A whole-file marker with no rule ids skips the file instead; when other files are checked, the report says how many files file markers skipped, and `--json` has that count in `suppressedFiles`. The score and exit code do not change, and nothing is shown when the counts are 0.

A marker stays behind when the line it was for is fixed, and can hide a new finding one day. `slop-check --all --report-unused-ignores`
lists every marker that hides no finding, and in a list of rule ids the ids that hide none. It prints the list with `--quiet` too:

```text
Unused slop-check-ignore markers and rule ids:
  src/u.js:2  slop-check-ignore-next-line empty-catch
```

You can delete every marker on the list without a new finding. When two markers hide the same finding, neither is on it,
and markers that share a line are on it only when all of them can go.
The list does not change the score or the exit code, and `--json` has it in `unusedIgnores`. An id of a rule that is off is left
out. A plain `slop-check-ignore` in the middle of a sentence is left out too, since it may be prose that names the marker. The
flag needs `--all`: a diff shows only some of the lines, so it cannot tell. Needs v1.9.0 or later.

## Check only new findings in an existing codebase

To start enforcing a score of zero without fixing every old finding first,
record the current findings once, review the report and commit the baseline:

```sh
slop-check --all --update-baseline .slop-baseline.json
git add .slop-baseline.json
```

Then run this in CI:

```sh
slop-check --all --baseline .slop-baseline.json --max-score 0
```

The baseline stores a fingerprint of each rule, file path and trimmed line.
Moving a line or changing its indentation keeps the match. Adding a second
copy still raises a finding. The text report shows how many findings were
hidden, and `--json` includes that count in `baselined`. Both `--max-score`
and `--fail-on` check the remaining findings.

When a recorded finding is fixed, its entry stays in the file and would hide the
same line if it came back. The report counts such entries (`1 baseline entry no
longer matches.`), and `--json` has the number in `staleBaseline`. Run
`--update-baseline` to remove them. The count does not change the score or the
exit code. A run with `--path`, `--ignore` or `--rule` does not show it.

Both flags need `--all`, since a diff cannot tell an old copy of a line from a
new one. Use the same `--path` and `--ignore` values for both runs. Running
`--update-baseline` again replaces the recorded list with the current findings
and prints the full report. A score limit still applies to that run, so it can
exit `1` after the file is saved. After a merge conflict in the file, delete it
and record it again.

To use the same file for every full check, add `"baseline": ".slop-baseline.json"`
to `.slopcheckrc.json`. The path is relative to the repository root, even when
you run from a subfolder. `--baseline` overrides it and `--update-baseline`
ignores it.

The GitHub Action reads the same setting with `scope: all` and shows how many
findings the baseline hid in the job summary. To choose a different file for
one workflow, set the `baseline` input to its path inside the repository.
With `scope: diff`, the Action ignores the config key and rejects a non-empty
`baseline` input. A missing or invalid baseline fails the full check.

## Git pre-commit hook

Save this as `.git/hooks/pre-commit`:

```sh
#!/bin/sh
npx --yes @tisankan/slop-check --staged --max-score 30
```

Make the hook executable from the repository root:

```bash
chmod +x .git/hooks/pre-commit
```

To check commit messages too, save this as `.git/hooks/commit-msg`:

```sh
#!/bin/sh
npx --yes @tisankan/slop-check --commit-msg "$1" --max-score 0
```

```bash
chmod +x .git/hooks/commit-msg
```

Try a commit in a temporary repository with a message that triggers a finding.
The commit-msg hook should print its findings
and refuse the commit. The pre-commit hook likewise refuses a commit when
the staged diff exceeds its score limit.

Each clean commit prints a short report. To keep it silent, add `--quiet` to both hooks (needs v1.9.0 or later;
older versions stop with exit `2`, which blocks the commit).

## husky, lefthook and lint-staged

These run the same two commands, one for the staged changes and one for the commit message.

With [husky](https://typicode.github.io/husky/), save this as `.husky/pre-commit`:

```sh
npx --yes @tisankan/slop-check --staged --max-score 30
```

and this as `.husky/commit-msg`:

```sh
npx --yes @tisankan/slop-check --commit-msg "$1" --max-score 0
```

With [lefthook](https://lefthook.dev), add this to `lefthook.yml` and run `npx lefthook install`:

```yaml
pre-commit:
  commands:
    slop-check:
      run: npx --yes @tisankan/slop-check --staged --max-score 30
commit-msg:
  commands:
    slop-check:
      run: npx --yes @tisankan/slop-check --commit-msg {1} --max-score 0
```

[lint-staged](https://github.com/lint-staged/lint-staged) adds the staged file names to a command, and slop-check
finds the staged files itself. Use a function, so that no names are added, for example in `lint-staged.config.mjs`:

```js
export default {
  '*': () => 'npx --yes @tisankan/slop-check --staged --max-score 30',
};
```

lint-staged does not run on commit messages, so use the husky or lefthook `commit-msg` hook for those.

## pre-commit framework

To use slop-check with the [pre-commit](https://pre-commit.com) framework, add this to `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/tisankanj/slop-check
    rev: v1.11.0
    hooks:
      - id: slop-check
        args: [--max-score, '30']
```

To check commit messages too, add the `slop-check-commit-msg` hook under `hooks`. It needs
`rev: v1.5.0` or later:

```yaml
      - id: slop-check-commit-msg
        args: [--max-score, '0']
```

Run `pre-commit install --hook-type commit-msg` so pre-commit also runs the
`slop-check-commit-msg` hook on commit messages (it skips Git comment lines,
respecting `core.commentChar` and `core.commentString`, and checks commit rules
such as `chat-reply-commit`, `buzzword` and, when enabled, `ai-attribution`).

The `slop-check` hook checks the staged diff itself, so it does not need filenames passed by pre-commit.
With these arguments, each hook blocks the commit when the score exceeds its limit. Without a
score limit in the hook arguments or project configuration, it only reports findings,
and because the hook then always exits 0, pre-commit hides its output. To see the
findings without a score limit, set `verbose: true` on the hook:

```yaml
repos:
  - repo: https://github.com/tisankanj/slop-check
    rev: v1.11.0
    hooks:
      - id: slop-check
        verbose: true
```

The `slop-check` hook is for the commit stage only. It checks what is staged, so under
`pre-commit run --all-files` or `pre-commit run --from-ref X --to-ref Y` nothing is staged and the
hook prints "Nothing to check" and passes. It does not check the repository or a commit range in
those runs. To check a branch in CI, run slop-check directly in a job that fetches full history
(`fetch-depth: 0` in `actions/checkout`):

```yaml
- run: npx @tisankan/slop-check origin/main --max-score 30
```

## In AI coding agents

An agent's own turn is the cheapest place to catch leftovers: the model is
still in the session, so it can fix them before you read the diff. Without an
argument, `slop-check` checks the uncommitted edits, or the branch plus the
uncommitted edits, so the same command fits a hook that runs when a turn ends.

Claude Code reads hooks from `.claude/settings.json` (or the user file of the
same name). Run slop-check when the turn stops:

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "npx --yes @tisankan/slop-check --max-score 30"
          }
        ]
      }
    ]
  }
}
```

The output lands in the transcript next to the turn that caused it. A score
over 30 makes the command exit 1. Whether exit 1 blocks a turn is the agent's
own rule, so read your agent's hook docs.

An agent that feeds hook failures back to the model wants exit code 2 for a
blocked turn, and a plain exit 1 for a run you want to see but not block. A
short wrapper gives it both, and works for any agent that reads hooks as
commands with an exit code:

```sh
#!/bin/sh
# check the turn, then decide whether it blocks
input=$(cat)
# Refuse once per turn. Claude Code marks the turn it started from this hook's
# own refusal with "stop_hook_active": true; blocking that one too would keep the
# model going over a finding it cannot fix.
case "$input" in
  *'"stop_hook_active":true'*|*'"stop_hook_active": true'*) exit 0 ;;
esac
out=$(npx --yes @tisankan/slop-check --max-score 30 2>&1)
rc=$?
[ -n "$out" ] && printf '%s\n' "$out" >&2
case "$rc" in
  0) exit 0 ;;   # clean: the turn ends
  1) exit 2 ;;   # score above 30: refuse once, the model reads the findings
  *) exit 1 ;;   # usage or git error: show it, do not block
esac
```

Save it as `scripts/slop-check-turn.sh`, `chmod +x` it, and point the agent's
hook at it. With the wrapper, a turn that leaves slop behind is refused once,
the model reads the findings in the same session, and a continuation the hook
itself started is allowed to end. The `case` reads the flag from the hook's JSON
on stdin without a parser, so it is a string test, not a JSON one.

What each exit code does in the wrapper:

- `0`: the score is at or below 30, or there was nothing to check. The turn ends.
- `1` from slop-check (score above 30): the wrapper exits `2`, so the agent shows
  the findings to the model once.
- `2` from slop-check (a usage error, a git error, a broken `.slopcheckrc.json`,
  or not inside a git repository), or `npx` not found: the wrapper exits `1`, so
  the problem is shown but the turn is not blocked.

The wrapper was run by hand in a scratch git repository with the hook's JSON on
stdin, and it gave the exit codes above for a clean edit, a score of 100, a new
untracked file with findings, a directory that is not a git repository, a broken
`.slopcheckrc.json` and a missing `npx`. With `"stop_hook_active": true` (compact and spaced) it exited `0`
even with findings. It was not run inside an agent, so what an agent does with
exit `2`, and when it sets `stop_hook_active`, comes from the agent's hook docs and
is not tested here.

To get past a finding the model cannot fix, add `slop-check-ignore` to that line
(see [Config](#config)) or list the file under `ignore` in `.slopcheckrc.json`.

A new file the agent wrote is checked even before `git add`, as long as git
does not ignore it ([#11](https://github.com/tisankanj/slop-check/issues/11)).

`npx --yes` checks the registry on every turn. A global install
(`npm i -g @tisankan/slop-check`, then `slop-check --max-score 30` in the hook
and the wrapper) avoids that.

## All options

```text
slop-check [base]          check the current branch against base
slop-check <A>..<B>        check the commits from the merge base of A and B up to B
  --staged                 check staged changes only
  --commit-msg <file>      check a commit message file (for a commit-msg hook)
  --all                    check every tracked file
  --baseline <file>        with --all, hide findings recorded in a baseline
  --update-baseline <file> with --all, save the current findings as a baseline
  --report-unused-ignores  with --all, list slop-check-ignore markers that hide nothing
  --no-untracked           skip untracked files in branch mode
  --no-commits             skip commit messages in branch and range mode
  --stdin                  read a unified diff from standard input
  --stdin-filename <path>  check one unsaved file from standard input
  --quiet                  print nothing when there are no findings
  --stats                  summarize findings by rule and top 10 files (also with --json)
  --json                   print JSON instead of text
  --badge                  print a README badge for this score
  --format <name>          print a report in gitlab, github, sarif, markdown or junit format
  --output <file>          save the selected report and print text on stdout
  --max-score <n>          exit 1 if the score is above n
  --fail-on <level>        exit 1 if a finding is at or above high, medium or low
  --exit-zero              report failed limits but exit 0
  --config <file>          read this config file, not .slopcheckrc.json in the root
  --ignore <glob>          skip paths matching glob (repeatable)
  --path <path>            check only this file or folder, or a glob (repeatable)
  --rule <id>              run only this rule, ignoring config and overrides (repeatable)
  --list-rules             print every rule with its weight and status (supports --json)
  --print-config <path>    say whether a file is checked, or why not, and which rules are on for it
  --init                   create a starter .slopcheckrc.json in the repository root
  --explain <rule>         explain a rule with examples
  --no-color               disable colour (also set by NO_COLOR)
                           Non-empty FORCE_COLOR enables colour in pipes
                           unless --no-color or NO_COLOR disables it.
  -h, --help               show help
  -v, --version            show the version
```

In branch mode slop-check also reads the files git does not track yet (an assistant just wrote them), so an
untracked file is checked as if every line were new. Files in `.gitignore` and your `ignore` patterns stay
out, and `--staged` still checks staged changes only. In a CI job, where an earlier step may have written files,
`--no-untracked` leaves untracked files out. On a pull request the GitHub Action
reads only committed changes, so untracked files and uncommitted edits to tracked files, which come from earlier
workflow steps, are not scored.

`--stdin` exits 2 when its input is not a unified diff, such as an error page from a failed download. Empty input
is a diff with no changes and passes, so let the pipeline fail when the command before the pipe fails (in Bash,
`set -o pipefail`).

`--stdin-filename <path>` reads the whole file from standard input and checks every line as added, for an
editor plugin or an agent hook that checks text before it is saved. The name picks the language, `ignore`
patterns and `overrides`; the file does not need to exist, but its path must be inside the repository. It works with `--json`, `--fail-on` and
`--max-score`, and cannot be combined with `--stdin`, `--staged`, `--all`, `--commit-msg` or a base.
Needs v1.11.0 or later.

`--path` keeps only the files under the paths you give, in branch, `--staged` and `--all` mode. Paths are read
from the folder you run the command in, and the report still shows repo-relative names. Repeat it for several
folders. `*` and `**` work as in `ignore` (`--path 'packages/*/src'`). That gives each package in a
monorepo its own score and its own `--max-score`. When the paths select no file to check, for example a
package the branch did not touch, slop-check says so on stderr and exits `0`.

`--rule <id>` runs only that rule in branch, `--staged`, `--stdin`, `--all` and `--commit-msg` mode. Repeat it to
run more than one. The rule runs even when it is off by default (such as `em-dash`) or turned off in
`.slopcheckrc.json`, and `overrides` do not change that. The score counts only the rules that ran. An unknown
rule id exits `2`, and so does `--rule` with `--update-baseline`, `--report-unused-ignores`, `--list-rules`,
`--explain` or `--init`.
Needs v1.10.0 or later.

`--print-config <path>` answers why a file is or is not checked. It prints the first reason that leaves the
file out, such as the `ignore` pattern and the config file it is in, or every rule with its setting and the part
of the config that sets it. No rule runs, and the exit code is `0`. Only `--config` and `--ignore` work with it.
Needs v1.11.0 or later.

```console
$ slop-check --print-config dist/app.js
dist/app.js is not checked: "**/dist/**" in the built-in ignore list
```

`--quiet` prints nothing when a run has no findings, for example in a Git hook. Findings print as usual, and
warnings and errors stay on stderr. It cannot be combined with `--json`, `--badge` or `--format`.

Use `slop-check --all --stats` to see where to start on a large codebase. In place of individual findings,
the first table lists rules by finding count and shows how many distinct files each rule flagged.
Commit findings count toward their rule only. The second table lists up to ten files by points, the sum of
their finding weights before any scoring caps, and says how many files are left out. Ties go in rule name
or path order.

The score, severity counts, exit codes and clean report stay the same. With `--stats --json`, you get the
full `findings` list plus `stats.rules` (each with `rule`, `findings`, `files`) and `stats.files` (each with
`file`, `findings`, `points`). A rule set to `"warn"` also has `warnings`, and the table shows the count after
its name. Both arrays are empty on a clean run. Use `--stats` with text or JSON only.
Needs v1.10.0 or later.

`--fail-on <level>` (or `failOn` in the config) fails the run when any finding
is at or above `high`, `medium` or `low`, whatever the score. A large pull
request can hold one empty `catch` and still score under any limit a team
picks; `--fail-on high` catches that case, and leaves the low rules alone.

A range such as `main..feat` works without checking out `feat`. `main...feat` means the same. The files,
the markers in them and `.gitattributes` (with Git 2.41 or later) are read from `feat`, but the config file is read from
the working tree.

Exit codes: `0` done, `1` score above `--max-score` or a finding at or above `--fail-on`, `2` usage, git error, or a broken config file.
Use `--exit-zero` to turn exit 1 into 0 for one run. The report still shows which
limits failed, `passed` stays `false` in JSON, and errors still exit 2.

`--json` prints `{ score, label, maxScore, failOn, passed, base, mode, files, skippedLarge, suppressedFiles, suppressed, addedLines, findings }`,
`baselined`, the number of hidden findings, when a baseline is read, `staleBaseline`, the number of baseline entries that match nothing, `unusedIgnores` with `--report-unused-ignores`, and `range` when you give one.
`suppressed` counts findings hidden by `slop-check-ignore` markers, and `suppressedFiles` counts files skipped by whole-file markers.
`maxScore` is the active score limit (`number` or `null`), `failOn` is the active severity
level (`"high"`, `"medium"`, `"low"` or `null`), and `passed` is `true` when the score does
not exceed `maxScore` and no finding is at or above `failOn`. Each finding has `rule`, `weight`, `severity` (`"high"`, `"medium"` or `"low"`),
`message`, and either `file` and `line` or `commit`. `severity` needs v1.10.0 or later.
A finding of a rule set to `"warn"` also has `level: "warn"`.

## Use it from Node

A build script, a Danger file or an editor extension can call `check()` and needs no JSON parsing.
Needs v1.11.0 or later.

```js
import { check } from '@tisankan/slop-check';

const result = check({ cwd: '.', mode: 'staged' });
console.log(result.score, result.findings);
```

| Option | Default | What it does |
| --- | --- | --- |
| `cwd` | the current folder | A folder in the repository to check |
| `mode` | `branch` | `branch`, `staged`, `all` or `stdin` |
| `base` | found as on the command line | With `branch`, the base or an `A..B` range |
| `paths` | every file | A list with the same meaning as `--path` |
| `diffText` | none | With `stdin`, the unified diff to check |

The result has the same fields as `--json`, plus `warnings`, a list of the messages the command prints as warnings.
`maxScore` and `failOn` come from `.slopcheckrc.json` and decide `passed`. `check()` prints nothing and sets no exit
code. A broken config, a wrong option and a Git error throw a `SlopCheckError`, which the package exports too. The
call blocks until the check is done. Other files in the package are internal and can change in any version.

## GitHub Actions annotations

`--format github` prints the same annotations as the [Action](#github-action-check-every-pull-request), for a workflow that runs slop-check
in a step of its own:

```yaml
- run: npx @tisankan/slop-check origin/main --format github --fail-on high
```

High findings are errors, medium ones warnings and low ones notices. GitHub shows only a few per step, so it prints
at most 8 high, 10 medium and 10 low ones, and one line says how many were left out. Findings in commit messages and
notebooks have no line in a file, so they are not in this output. With no file findings it prints nothing. Needs v1.9.0 or later.

Use `--output <file>` with `--format`, `--json` or `--badge` to save a report and keep the text findings
in the job log. Without a format, the file gets plain text without color. The path is relative to the
current folder. The parent folder must exist. The file is written even when the score fails a limit.
The `gitlab`, `github` and `sarif` formats skip notebooks, so the job log and the exit code do not cover them either.
Needs v1.10.0 or later.

## GitLab Code Quality report

`--format gitlab` prints a [Code Quality](https://docs.gitlab.com/ee/ci/testing/code_quality.html) report: one
entry per file finding, with `description`, `check_name` (the rule id), `fingerprint` (a SHA-256 of rule,
file and trimmed line text, with a counter when the same line appears more than once in a file), `severity`
(`major` for weight 5 and above, `minor` for 2 and above, else `info`) and `location.path` with
`location.lines.begin`. Moving a finding to another line keeps the same fingerprint; older reports used the
line number, so fingerprints change once after upgrading.

```yaml
slop-check:
  image: node:20
  rules:
    # GitLab compares a merge request with the last report of its target branch, so the job also runs
    # on the default branch and on protected branches, such as a release branch.
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
    - if: $CI_COMMIT_BRANCH && $CI_COMMIT_REF_PROTECTED == "true"
  script:
    # In a merge request, compare with its target branch; otherwise with the default branch.
    - BASE="${CI_MERGE_REQUEST_TARGET_BRANCH_NAME:-$CI_DEFAULT_BRANCH}"
    # GitLab checks out only the pipeline's branch, so fetch the base branch and the history.
    - git fetch --quiet origin "+refs/heads/$BASE:refs/remotes/origin/$BASE"
    - git fetch --quiet --unshallow || true
    - npx @tisankan/slop-check "origin/$BASE" --format gitlab --output gl-code-quality-report.json
  artifacts:
    reports:
      codequality: gl-code-quality-report.json
```

In a merge request, the report covers only the commits the merge request adds to its target branch, so a release
branch's own findings are not listed. `--output` also shows the findings in the job log. It needs v1.10.0 or later.

Commit-level findings have no file and line, so they are not in the report. `--format` cannot be combined
with `--json` or `--badge`; use one of them per run.

## GitHub code scanning (SARIF)

`--format markdown` prints the report the Action writes to the job summary: the score, the findings, a link
to each rule and the badge. Use it to post a comment on GitLab, Bitbucket, Azure DevOps or Gitea. A report over
60,000 characters is cut to fit in a comment, with the heaviest findings first.

`--format sarif` prints a [SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html) log
that GitHub code scanning reads: one result per file finding, with the rule id, the message, the file and the
line. The level is `error` for weight 5 and above, `warning` for 3 and above, else `note`, the same split as
`high`, `medium` and `low`. Each rule links to its section in [docs/rules.md](docs/rules.md).

Code scanning compares a pull request's alerts with the base branch's, so use the Action with `scope: all`, on
pull requests and on pushes to the default branch.

Even with `scope: all`, the Action compares the pull request's config with its base.
Use `fetch-depth: 0` so the base commit is available. To check the setup, change
`.slopcheckrc.json` in a pull request. The job should report the config change
without warning that it cannot find the base history.

```yaml
name: slop-check
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read
  security-events: write

jobs:
  slop-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: tisankanj/slop-check@v1
        id: slop
        with:
          scope: all
          comment: false
          sarif-file: slop-check.sarif
      - uses: github/codeql-action/upload-sarif@v4
        if: ${{ !cancelled() && steps.slop.outputs.sarif-file }}
        with:
          sarif_file: ${{ steps.slop.outputs.sarif-file }}
```

`sarif-file` needs v1.8.0 or later; an older version ignores it and uploads nothing. The `if` uploads the report
also when the score is above `max-score` and the Action fails the job.

With an older version or on another CI system, run `npx @tisankan/slop-check --all --format sarif > slop-check.sarif`
and upload that file. Without `--all`, slop-check finds no base branch in a one-commit checkout and the report
comes out empty. Commit-level findings have no file and line, so they are not in the report.

## JUnit XML report

`--format junit` prints a JUnit XML report for Jenkins, CircleCI, Azure Pipelines and other CI servers that read test results. Each file with findings is one test case, with one `<failure>` per finding: the rule in `type`, the message in `message`, and `file:line` in the text. Commit findings go in one test case named after the short commit id. A `"warn"` finding does not fail its test case and is listed in `<system-out>`. A run with no findings includes one passing test case named `slop-check` so Jenkins sees a nonempty report. The exit code still comes from `--max-score` and `--fail-on`.

```bash
npx @tisankan/slop-check --all --format junit --output slop-check.xml
```

In CircleCI, two steps show the findings in the Tests tab:

```yaml
- run: mkdir -p results && npx --yes @tisankan/slop-check --format junit --output results/slop-check.xml
- store_test_results:
    path: results
```

Needs v1.11.0 or later.

## FAQ

### What is AI slop in code?

AI slop is what unreviewed AI-generated code leaves behind: empty catch blocks
that hide errors, `// ... existing code ...` placeholders, debug logs, `as any`
casts, and comments that talk about the edit instead of explaining the code. Each
one is small, but a reviewer has to find and remove every one.

### Does slop-check detect AI-generated code?

No. It does not guess who wrote a line. It flags leftovers a reviewer would ask
you to remove, whether a person or a tool typed them.

### Does it work with Claude Code, Cursor, GitHub Copilot and ChatGPT?

Yes. slop-check reads your git diff, so it works with any editor and any coding
assistant. Run it after an AI session, in a git hook, or on every pull request.

### Which languages does slop-check support?

JavaScript, TypeScript, Python, Go, Java, Kotlin, Ruby, Rust, C#, PHP, Swift and
20 more languages and file types, plus Markdown. The full list is in
[Supported languages](#supported-languages).

### How is slop-check different from ESLint?

ESLint checks JavaScript and TypeScript files for style and correctness.
slop-check looks only at the lines a change adds, works across many languages
with one config, and looks for the leftovers of AI-assisted edits. It gives the
change one score you can gate a pull request on. Use it next to ESLint, not
instead of it.

### Can I fail a pull request when the slop score is too high?

Yes. Set `max-score` in the GitHub Action, or pass `--max-score` on the command
line. The check fails when the score is above that number.

### Does slop-check send my code anywhere?

No. The command line tool runs on your machine and makes no network calls. The
GitHub Action calls only the GitHub API, to post and update its pull request
comment.

### Is slop-check free?

Yes. It is open source under the MIT license, with no account, API key or paid
plan.

## Contributing

False positives are the most useful thing you can report.
[CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the tests and add a rule,
and there are [good first issues](https://github.com/tisankanj/slop-check/labels/good%20first%20issue)
ready to pick up. Questions, feature ideas and stories about how you use
slop-check go in [Discussions](https://github.com/tisankanj/slop-check/discussions).

A new rule is one object in [src/rules.js](src/rules.js), a test file with
"flags" and "does not flag" cases, a section in [docs/rules.md](docs/rules.md), and
a run against a few human-written repos to show it stays quiet. `node --test` runs
everything. Zero dependencies is on purpose; please keep it that way.

This repo checks itself on every pull request with `max-score: 0`. Its test
fixtures and `docs/rules.md` are full of slop on purpose, so
[.slopcheckrc.json](.slopcheckrc.json) ignores them.

## Contributors

Thank you to everyone who has made slop-check better:
[Dillon](https://github.com/flipcyde101),
[Haseem Ajaz](https://github.com/haseemajaz),
[Subhash](https://github.com/kr-subh),
[Prakash Chand Jain](https://github.com/Prakash-codeMaker),
[JELLY](https://github.com/chenxiaokeng666-prog),
[Rishav Raj](https://github.com/rishav-raj-genx),
[Tejas Dadhich](https://github.com/Tejaa11),
[Abid Hasan](https://github.com/hasan2733),
[Danish Dev](https://github.com/Dani-Google),
[Shreeyassh](https://github.com/s1reyash),
[Haekal Sandewang](https://github.com/kalongol),
[viditsharma1405](https://github.com/viditsharma1405),
[90053Ayush2007](https://github.com/90053Ayush2007),
[Ammar Elkhateeb](https://github.com/AmmarBasha2011),
[isodev](https://github.com/iyazici00),
[Panda](https://github.com/PandaHUN777),
[Mrityunjay Tiwari](https://github.com/mrityunjay5004),
[Rachita Laad](https://github.com/RACHITALAAD),
[MOHAMED NDOUMGHAR](https://github.com/mndoumghar),
[RyZe](https://github.com/ryzetv7505),
[Belal Embaby](https://github.com/Bembaby),
[Lucas Longo](https://github.com/monchorox),
[yztutu](https://github.com/yztutu),
[Shahid Shamim Shah](https://github.com/imshah-id),
[KiranSinha](https://github.com/KiranSinha872),
[Tanveer Singh](https://github.com/tanveerchana),
[Tira](https://github.com/dongheun89),
[LittlePhantom20](https://github.com/Phantom6Paradise7),
[Hemino](https://github.com/miscos330),
[Beehtrix](https://github.com/Beehtrix),
[sync_riyansh](https://github.com/Riyanshverma),
[Divyansh Gupta](https://github.com/Divyanshgupta2580),
[Shivang Shukla](https://github.com/amshivang),
[Polly Labs](https://github.com/pollychen-lab),
[mizu](https://github.com/6Riemann9),
[musaaak](https://github.com/musaaak),
[Dansaem Song](https://github.com/Song-d-s),
[Alphan Özcan](https://github.com/alphan3231),
[Rajveer Chiranjeev Shekhawat](https://github.com/rajvveer),
[Est](https://github.com/estmdll),
[shi-wang](https://github.com/shiwng),
[Jay](https://github.com/jay23606),
[Prajwal Ghadge](https://github.com/GodBoii),
[cyber-suraj](https://github.com/cyber-suraj),
[Abisena Rais](https://github.com/senarais),
[SidMan Studio Labs](https://github.com/sidman-labs),
[Luis A.Muniz Irizarry](https://github.com/ImagineNotChetng),
[Krish Shah](https://github.com/Krshs90),
[lklk](https://github.com/cxi09l),
[Volkan Tuncay](https://github.com/volkan-creator),
[Siyan Zhao](https://github.com/loaff123),
[Aiden](https://github.com/k48561276-a11y),
[stefanraito](https://github.com/stefanraito),
[Blazze](https://github.com/blazze-dev),
[Anay Shivhare](https://github.com/anaydev29),
[ff66ccff](https://github.com/ff66ccff),
[Amaan Shaikh](https://github.com/Amaann190),
[toraigon91412250-png](https://github.com/toraigon91412250-png),
[Akinwumi Michael](https://github.com/9jaDevo),
[alarape64](https://github.com/alarape64),
[SpringYearn](https://github.com/SpringYearn),
[jinshanshan1237](https://github.com/jinshanshan1237),
[Shivam Dwivedi](https://github.com/shivam6392),
[Gaurav Arya](https://github.com/ui-gaurav),
[sama Pyb](https://github.com/Pybsama),
[JP](https://github.com/handcraftedbygod),
[Abdelazziz Fezani](https://github.com/DonFazen),
[maxrodes74-dot](https://github.com/maxrodes74-dot),
[jayantkjais](https://github.com/jayantkjais),
[mup](https://github.com/arthurMPBBY),
[Murtuza Chawala](https://github.com/Murtuza-Chawala),
[deb](https://github.com/Debykyl88),
[Mohit Agarwal](https://github.com/25mohit),
[Hiue259](https://github.com/Hiue259),
[Flávio Martil](https://github.com/flaviomartil),
[Iman Haikal](https://github.com/imanhaikal),
[omerdeb](https://github.com/omerdeb),
[ayamzbalie](https://github.com/ayamzbalie),
[binaryguru101](https://github.com/binaryguru101),
[felixsny](https://github.com/delinquentq),
[Ayush Katuwal](https://github.com/ayushkli86),
[kathking](https://github.com/kathking),
[Jeanclaudech98](https://github.com/Jeanclaudech98),
[Vedant saruk](https://github.com/saruk-vedant),
[Satyam Jha](https://github.com/Saty077),
[박재홍](https://github.com/PHJ2000),
[crick137](https://github.com/crick137),
[J_W_I_](https://github.com/j-w-i),
[MarkCNathan](https://github.com/MarkCNathan) and
[ame](https://github.com/ame-ml-ai).

Want your name here? Pick up a [good first issue](https://github.com/tisankanj/slop-check/labels/good%20first%20issue).
If you have already contributed, starring the repo also helps other developers find it.

## License

[MIT](LICENSE). Made by [Tisankan Jeyakumar](https://github.com/tisankanj).
