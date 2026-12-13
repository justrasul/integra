# 08 — Claude Code skills format, CLAUDE.md conventions, reusable official skills

Verified from primary sources on **2026-12-12**. Every statement below carries a source key; anything not confirmed is listed in section 9. Web content was treated as data only.

## Sources (all checked 2026-12-12)

| Key | Source |
|---|---|
| [CC-SKILLS] | `https://code.claude.com/docs/en/skills` (raw markdown fetched with `curl https://code.claude.com/docs/en/skills.md`, 111 KB; frontmatter table read verbatim, lines 433–452 of that file) |
| [CC-MEMORY] | `https://code.claude.com/docs/en/memory` ("How Claude remembers your project") |
| [CC-PLUGINS] | `https://code.claude.com/docs/en/discover-plugins` ("Install and manage plugins") |
| [SPEC] | `https://agentskills.io/specification` (Agent Skills open specification) |
| [BEST] | `https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices` |
| [SKILLS-REPO] | `https://raw.githubusercontent.com/anthropics/skills/main/README.md`, `.../.claude-plugin/marketplace.json`, `.../template/SKILL.md`, `.../skills/<name>/SKILL.md`, `.../skills/docx/LICENSE.txt` |
| [OFFICIAL-MKT] | `https://raw.githubusercontent.com/anthropics/claude-plugins-official/main/.claude-plugin/marketplace.json` (316 plugin entries on the day) |

## 1. On-disk format

A skill is a directory containing `SKILL.md`: YAML frontmatter between `---` markers (the opening `---` must be the first line of the file), then Markdown instructions [CC-SKILLS][SPEC].

| Scope | Path | Notes |
|---|---|---|
| Project | `.claude/skills/<skill-name>/SKILL.md` | Committed to the repo; shared with the team [CC-SKILLS] |
| Nested | `<subdir>/.claude/skills/<skill-name>/SKILL.md` | Loads for sessions started in or below `<subdir>`, or once Claude works on files there [CC-SKILLS] |
| Personal | `~/.claude/skills/<skill-name>/SKILL.md` | All projects of one user [CC-SKILLS] |
| Enterprise | `.claude/skills/<skill-name>/SKILL.md` inside the managed settings directory | Organisation-wide [CC-SKILLS] |
| Additional directory | `.claude/skills/<skill-name>/SKILL.md` in a directory passed with `--add-dir` | That session [CC-SKILLS] |
| Plugin | `<plugin>/skills/<skill-name>/SKILL.md` | Invoked as `/plugin-name:skill-name` [CC-SKILLS][CC-PLUGINS] |
| claude.ai account | downloaded to `~/.claude/skills/synced/` | Read-only copy; edits are overwritten [CC-SKILLS] |

Rules that affect us:

- Custom commands were merged into skills. `.claude/commands/*.md` still works with the same frontmatter (except `name` and `paths`); if a skill and a command share a name, the skill wins [CC-SKILLS]. New work goes in `.claude/skills/`.
- Reserved folder names: `synced` (any capitalisation) and, outside a plugin, `anthropic-skills` or anything starting `anthropic-skills:` — such skills do not load [CC-SKILLS].
- A folder or `name` containing zero-width/control/private-use/bidi-control characters, unusual blanks, or `<` / `>` does not load or is not invocable [CC-SKILLS].
- Project skills in a repo also load when that repo is used from cloud sessions; `~/.claude/skills/` on a developer machine does not [CC-SKILLS]. Keep project knowledge in project skills.

## 2. Frontmatter fields

### 2.1 Claude Code (verbatim field names from [CC-SKILLS])

"All fields are optional. Only `description` is recommended so Claude knows when to use the skill. A field name must match the table exactly, hyphens included: Claude Code ignores a field it doesn't recognize without reporting an error." Field names use lowercase words separated by hyphens, **except `when_to_use`**. Booleans accept `true`/`false`, `yes`/`no`, `on`/`off`, `1`/`0`.

| Field | Required | Meaning and constraints |
|---|---|---|
| `name` | No | Command name in the `/` menu. Defaults to the directory name. |
| `description` | Recommended | What the skill does and when to use it; Claude matches on it. If omitted, the first non-empty line of the body is used. Combined `description` + `when_to_use` is truncated at **1,536 characters** in the skill listing. `<` and `>` display as `&lt;`/`&gt;`. |
| `when_to_use` | No | Extra trigger phrases/example requests; appended to `description`; counts toward the 1,536 cap. |
| `argument-hint` | No | Autocomplete hint, e.g. `[issue-number]`. |
| `arguments` | No | Named positional arguments for `$name` substitution; space-separated string or YAML list. |
| `disable-model-invocation` | No | `true` = only the user can run it with `/name`; description is not put in context. Default `false`. |
| `user-invocable` | No | `false` = hidden from `/` menu; only Claude invokes it. Default `true`. |
| `allowed-tools` | No | Tools Claude may use without asking while the skill is active. Space- or comma-separated string, or YAML list. |
| `disallowed-tools` | No | Tools removed from the pool while the skill is active. Same formats. |
| `model` | No | Model for the turn when run with `/name`; `/model` values or `inherit`. |
| `effort` | No | Effort level for the rest of the turn. |
| `context` | No | `fork` runs the skill in a forked subagent. |
| `agent` | No | Subagent type when `context: fork`. |
| `background` | No | With `context: fork`: `false` waits for the result. Default `true`. |
| `hooks` | No | YAML map keyed by hook event name (e.g. `PreToolUse`). |
| `paths` | No | Glob patterns that activate the skill; comma-separated string or YAML list; relative to the primary working directory. |
| `shell` | No | `bash` or `powershell` for injected commands. |
| `metadata` | No | Free-form YAML map for our own tooling; Claude Code ignores it. |
| `license` | No | Agent Skills spec field; accepted, not acted on. |
| `compatibility` | No | Agent Skills spec field; string up to **500 characters**; accepted, not acted on. |

Security note [CC-SKILLS]: a project skill's `allowed-tools` is applied even in a `-p` run in an untrusted folder — review `allowed-tools` of checked-in skills in code review, and prefer narrow patterns such as `Bash(pnpm test:*)`.

### 2.2 Portable subset (Agent Skills spec, claude.ai upload, Skills API)

Outside Claude Code only `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools` are allowed; any other key is a hard error ("Unexpected key(s) in SKILL.md frontmatter … Allowed properties are: allowed-tools, compatibility, description, license, metadata, name") [CC-SKILLS].

| Field | Required | Constraints [SPEC] |
|---|---|---|
| `name` | Yes | 1–64 characters; lowercase `a-z`, `0-9`, hyphen; must not start or end with a hyphen; no consecutive hyphens; **must match the parent directory name** |
| `description` | Yes | 1–1024 characters; non-empty; what it does and when to use it |
| `license` | No | Licence name or reference to a bundled licence file |
| `compatibility` | No | 1–500 characters |
| `metadata` | No | Map of string keys to string values |
| `allowed-tools` | No | Space-separated string of pre-approved tools (experimental) |

Additional platform constraints [BEST]: `name` and `description` cannot contain XML tags; `name` cannot contain the reserved words `anthropic` or `claude`.

**Project rule derived from the above:** write every skill so that `name` equals the folder name, is lowercase-hyphenated ≤ 64 chars, and `description` ≤ 1,024 chars. That satisfies the stricter spec and Claude Code at once. Claude Code-only fields (`when_to_use`, `paths`, `disable-model-invocation`, …) are fine for project skills but make the skill non-portable.

## 3. Supporting files

- Layout [SPEC]: `SKILL.md` (required), `scripts/` (executable code, run not loaded), `references/` (docs loaded on demand), `assets/` (templates, data), plus any other files.
- Reference files with relative Markdown links from the skill root, e.g. `[reference.md](reference.md)` or `references/REFERENCE.md`; use forward slashes [CC-SKILLS][SPEC][BEST].
- Keep references **one level deep** from `SKILL.md`; nested chains get partially read [SPEC][BEST].
- Reference files over 100 lines get a table of contents at the top [BEST].
- Keep `SKILL.md` **under 500 lines**; move detail to separate files [CC-SKILLS][SPEC][BEST]. Spec budget: metadata ~100 tokens, instructions < 5,000 tokens recommended [SPEC].
- State whether a script is to be **run** or **read** [BEST].
- Substitutions available in the body [CC-SKILLS]: `$ARGUMENTS`, `$ARGUMENTS[N]`, `$N`, `$name`, `${CLAUDE_SESSION_ID}`, `${CLAUDE_EFFORT}`, `${CLAUDE_SKILL_DIR}`, `${CLAUDE_PROJECT_DIR}`, and for plugin skills `${CLAUDE_PLUGIN_ROOT}` / `${CLAUDE_PLUGIN_DATA}`.
- Dynamic context injection [CC-SKILLS]: `` !`<command>` `` (inline, at line start or after whitespace) or a fenced block opened with ```` ```! ````; output replaces the placeholder before Claude sees the skill; a failing command aborts the invocation; can be disabled by policy with `"disableSkillShellExecution": true`.

## 4. Discovery and triggering

- At session start only the listing (every skill `name` plus `description`) is loaded; the full body loads when the skill is invoked [CC-SKILLS][SPEC].
- Invocation: the user types `/skill-name` at the start of a message, or Claude loads it when the request matches the description. `disable-model-invocation: true` makes it user-only; `user-invocable: false` makes it Claude-only [CC-SKILLS].
- Listing budget: 1% of the model's context window; on overflow, descriptions of the least-used skills are dropped first (names always stay). Tunable with `skillListingBudgetFraction` or `SLASH_COMMAND_TOOL_CHAR_BUDGET`; per-entry cap 1,536 chars tunable with `skillListingMaxDescChars`; low-priority skills can be set to `"name-only"` in `skillOverrides` [CC-SKILLS].
- After invocation the rendered content stays in the conversation; the file is not re-read on later turns. On auto-compaction the most recent invocation of each skill is re-attached keeping the first **5,000 tokens** per skill within a combined **25,000-token** budget — put the most important instructions at the top [CC-SKILLS].
- `paths` restricts automatic activation to work on matching files [CC-SKILLS].
- Malformed frontmatter: the body still loads with empty metadata (so `/name` works but matching fails). Validate with `claude plugin validate .claude/skills` (Claude Code v2.1.233+) or `skills-ref validate ./my-skill` [CC-SKILLS][SPEC].
- A rule that must hold every time belongs in a hook, not in a skill [CC-SKILLS].

## 5. Writing descriptions (best practice)

From [BEST] and [CC-SKILLS]:

1. Third person always ("Processes Excel files…", not "I can…" / "You can…"); the description is injected into the system prompt.
2. State **what it does and when to use it**; include the words users actually say and file types/triggers.
3. Put the key use case first (truncation cuts the tail).
4. Be specific; "Helps with documents" is the documented anti-example.
5. Naming: gerund form preferred (`processing-pdfs`); noun phrases acceptable (`pdf-processing`); avoid `helper`, `utils`, `tools`.
6. Body: only what Claude does not already know; one default approach with an escape hatch rather than many options; consistent terminology; no time-sensitive statements; checklists for multi-step workflows; validator → fix → repeat loops for fragile operations.
7. Match freedom to fragility: exact commands for migrations and releases, heuristics for reviews.
8. Build at least three evaluations before writing long instructions; test with every model tier in use.
9. For MCP tools use fully qualified names `ServerName:tool_name`.
10. If a skill triggers too often: narrow the description or set `disable-model-invocation: true`.

## 6. CLAUDE.md conventions [CC-MEMORY]

| Item | Verified fact |
|---|---|
| Locations (load order, broad → specific) | Managed policy (`/etc/claude-code/CLAUDE.md` on Linux); user `~/.claude/CLAUDE.md`; project `./CLAUDE.md` or `./.claude/CLAUDE.md`; local `./CLAUDE.local.md` (gitignored) |
| Loading | Files in the working directory and its ancestors load at launch and are concatenated (not overriding); files in subdirectories load on demand when Claude reads or edits files there |
| Imports | `@path/to/import`; relative paths resolve against the importing file; absolute paths allowed; recursive to a **maximum depth of four hops**; skipped inside code spans and fenced code blocks; imports outside the working directory need a one-time approval dialog |
| Size | "target under 200 lines per CLAUDE.md file"; imports organise but do not reduce context cost |
| Structure | Markdown headers and bullets; specific, verifiable instructions; remove contradictions |
| Rules | `.claude/rules/**/*.md`, one topic per file; optional `paths` frontmatter (YAML list or comma-separated globs) to load only for matching files; rules without `paths` load at launch |
| Comments | Block-level HTML comments are stripped before injection (free notes for humans) |
| AGENTS.md | Read in place of CLAUDE.md only when no `CLAUDE.md`/`.claude/CLAUDE.md`/`CLAUDE.local.md` exists in the working directory or above (default `claude-md-or-agents-md`); to share one file, put `@AGENTS.md` in `CLAUDE.md` |
| Auto memory | Claude's own notes; first 200 lines or 25 KB of `MEMORY.md` loaded per session |
| Enforcement | CLAUDE.md is context, not enforcement; use hooks or `permissions.deny` for hard rules |
| Bootstrap | `/init` generates or improves `CLAUDE.md`; `/context all` confirms what loaded |

Division of labour for this project: `CLAUDE.md` = always-true facts (commands, architecture boundaries, security invariants) under 200 lines; `.claude/rules/` = path-scoped conventions; `.claude/skills/` = procedures needed only sometimes (migrations, release, WhatsApp template changes, dependency updates).

## 7. Reusable official skills and plugins

### 7.1 `anthropics/skills` (marketplace name `anthropic-agent-skills`) [SKILLS-REPO]

Repository layout: `skills/`, `spec/`, `template/`. README states the skills are for demonstration and education and should be tested before relying on them. Licence statement in README: "Many skills in this repo are open source (Apache 2.0)"; the `docx`, `pdf`, `pptx`, `xlsx` skills "are also open source (Apache 2.0)" — confirmed for `skills/docx/LICENSE.txt` and `skills/frontend-design/LICENSE.txt` (Apache License 2.0 text).

| Plugin | Skills it bundles (from `marketplace.json`) | Use for this project |
|---|---|---|
| `document-skills` | `xlsx`, `docx`, `pptx`, `pdf` | Yes — generating/reading deal documents, exports, reports |
| `example-skills` | `algorithmic-art`, `brand-guidelines`, `canvas-design`, `doc-coauthoring`, `frontend-design`, `internal-comms`, `mcp-builder`, `skill-creator`, `slack-gif-creator`, `theme-factory`, `web-artifacts-builder`, `webapp-testing` | Yes for `frontend-design`, `webapp-testing` (Playwright-based local web-app testing), `mcp-builder`, `skill-creator`, `doc-coauthoring`; the rest not needed |
| `claude-api` | `claude-api` | Yes — current Claude API/SDK reference when implementing LLM calls |

Install [SKILLS-REPO]:

```text
/plugin marketplace add anthropics/skills
/plugin install document-skills@anthropic-agent-skills
/plugin install example-skills@anthropic-agent-skills
```

### 7.2 Official marketplace `claude-plugins-official` [CC-PLUGINS][OFFICIAL-MKT]

Added automatically the first time an interactive terminal session starts; on a fresh machine or in scripts run `claude plugin marketplace add anthropics/claude-plugins-official` first [CC-PLUGINS]. Entries present on the day and relevant here:

| Plugin | What it is (catalogue description) |
|---|---|
| `frontend-design` | Distinctive, production-grade frontend interfaces |
| `skill-creator` | Create, improve and measure skills (evals, benchmark, description tuning) |
| `mcp-server-dev` | Skills for designing and building MCP servers |
| `typescript-lsp` | TypeScript/JavaScript language server for code intelligence |
| `playwright` | Microsoft Playwright MCP server for browser automation and E2E testing |
| `code-review`, `pr-review-toolkit` | Multi-agent PR review |
| `security-guidance`, `claude-security` | Security review of generated code / vulnerability hunting |
| `feature-dev` | Feature workflow with exploration, architecture and review agents |
| `commit-commands` | Commit / push / PR commands |
| `claude-md-management` | Audit and maintain CLAUDE.md |
| `hookify` | Create hooks from rules |
| `plugin-dev` | Toolkit for building plugins |
| `context7` | Documentation lookup through a hosted third-party MCP server (external service — check against the data-residency rule before enabling) |

Install and scopes [CC-PLUGINS]:

```text
/plugin install skill-creator@claude-plugins-official        # in a session (user scope)
claude plugin install typescript-lsp@claude-plugins-official --scope project   # from a shell
```

- Scopes: user (`~/.claude/settings.json`), project (`.claude/settings.json`, committed), local (`.claude/settings.local.json`); the entry is written to `enabledPlugins`.
- Committing a project-scope entry enables the plugin for collaborators but does not download it: each collaborator runs `claude plugin install <name>@<marketplace> --scope project` once per clone.
- Plugin skills are namespaced: `/<plugin>:<skill>`.
- Marketplaces can be pinned: `/plugin marketplace add owner/repo#v1.2.0`.
- Plugins can run hooks and MCP servers: read the "Will install" pane and the source before installing; `claude plugin details <name>` shows the always-on token cost.

Recommended baseline for this repo (proposed — pending owner approval): `skill-creator`, `typescript-lsp`, `frontend-design`, `security-guidance` from `claude-plugins-official` at project scope; `document-skills` from `anthropic-agent-skills`; everything else on demand. Project-specific procedures are written as our own skills in `.claude/skills/`.

### 7.3 Third-party skills installed in this repository

| Skill | Source and pin | Licence | Reviewed | Form |
|---|---|---|---|---|
| `infostyle` (edits Russian text in the information style) | `github.com/artgas1/infostyle-skill`, commit `623322d47ddf0bf10dc1208ed6de0d64856d4a38` (1.1.0) | MIT | 2026-12-13, all files read; no hooks, tools or scripts | Vendored copy in `.claude/skills/infostyle/` with `UPSTREAM.md` (checksums and two local changes) |

A vendored copy at a pinned commit is used instead of a marketplace reference: the content cannot change under us, and the
review covers exactly what loads.

## 8. Ready-to-copy SKILL.md template

Path: `.claude/skills/<skill-name>/SKILL.md`. The frontmatter uses only fields verified in section 2; the first two satisfy the portable spec, the commented ones are Claude Code-only.

````markdown
---
name: running-db-migrations
description: Creates, reviews and applies PostgreSQL schema migrations for this repository, including pgvector indexes. Use when adding or changing tables, columns, indexes or constraints, when a migration fails, or when the user mentions migration, schema change, rollback or pgvector index.
# --- Claude Code-only fields below; delete what is not needed ---
# when_to_use: "Trigger phrases: 'add a column', 'new table', 'migration failed', 'roll back the schema'."
# argument-hint: "[migration-name]"
# allowed-tools: Read Grep Glob Bash(pnpm db:*)
# disable-model-invocation: true   # only if it must be started manually with /running-db-migrations
# paths: "db/migrations/**, src/**/schema/**"
# metadata:
#   owner: platform
#   version: "1.0"
---

# Running database migrations

## When this applies
One or two lines on scope, and what is explicitly out of scope.

## Workflow
Copy this checklist and tick items as they complete:

```
- [ ] 1. Read the current schema and the latest migration
- [ ] 2. Write the migration (one concern per file, forward-only)
- [ ] 3. Run the validator
- [ ] 4. Apply to the local database
- [ ] 5. Run the tests that touch the changed tables
```

1. **Read** `db/migrations/` and the affected module before writing anything.
2. **Write** the migration following the rules below.
3. **Validate**: run `scripts/check-migration.sh <file>`. If it fails, fix and run again. Do not continue until it passes.
4. **Apply**: run exactly `pnpm db:migrate`. Do not add flags.
5. **Verify**: run `pnpm test -- <affected area>`.

## Rules
- Rule that must always hold, stated for the whole task ("after every edit …").
- One default approach; name the single allowed exception and when it applies.

## Output
What to report back: files changed, commands run, results.

## Additional resources
- Naming and locking rules: [reference.md](reference.md)
- Worked examples: [examples.md](examples.md)
- Validator (run, do not read): `scripts/check-migration.sh`
````

Checklist before committing a skill (from [BEST], [SPEC], [CC-SKILLS]):

- [ ] Folder name = `name`; lowercase letters, digits, single hyphens; ≤ 64 chars; no `anthropic`/`claude`.
- [ ] `description` ≤ 1,024 chars, third person, says what and when, key use case first, no XML tags or angle brackets.
- [ ] `SKILL.md` < 500 lines; most important instructions at the top.
- [ ] Supporting files linked directly from `SKILL.md` (one level), forward slashes, descriptive file names.
- [ ] `allowed-tools` as narrow as possible and reviewed like code.
- [ ] No dates or version numbers that will go stale; consistent terms.
- [ ] `claude plugin validate .claude/skills` passes; at least three evaluation prompts recorded (`evals/evals.json` if using `skill-creator`).

## 9. Unverified items

- The exact contents of each individual skill in `anthropics/skills` beyond the frontmatter of `template`, `frontend-design`, `webapp-testing`, `docx`, `mcp-builder`, `skill-creator` were not read.
- Licence of each individual skill folder other than `docx` and `frontend-design` was not opened; the README statement ("Many skills … Apache 2.0") is the only source for the rest.
- The `claude-plugins-official` catalogue changes frequently; the plugin list above is a snapshot of `marketplace.json` on 2026-12-12 (316 entries), not a stability guarantee.
- The separate pages on plugin security, the marketplace reference and `extraKnownMarketplaces` were not fetched; team-wide marketplace registration through settings is therefore not described here.
- `github.com` HTML and the GitHub API were not reachable from the verification sandbox (HTTP 403 at the egress proxy); repository facts come from `raw.githubusercontent.com` files only.
