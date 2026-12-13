# Upstream record for the `infostyle` skill

Third-party skill, vendored as a pinned copy (rule 18 of `docs/DEPENDENCIES.md`). The skill text is Russian because it edits
Russian text; this record and the local additions are English.

| Item | Value |
|---|---|
| Source | `https://github.com/artgas1/infostyle-skill`, path `skills/infostyle/` |
| Pinned commit | `623322d47ddf0bf10dc1208ed6de0d64856d4a38` (release 1.1.0, committed 2026-03-30) |
| Licence | MIT; copyright notice kept in `LICENSE` |
| Vendored on | 2026-12-13 |
| Reviewed | All six files read in full on 2026-12-13 before vendoring. No hooks, no `allowed-tools`, no scripts, no network access; instructions only. The upstream `eval/` folder (test cases and a Python scorer) was not vendored. |

## Upstream checksums (SHA-256, at the pinned commit)

| File | SHA-256 |
|---|---|
| `skills/infostyle/SKILL.md` | `42930e4b32a13b67b60b17d90d91d731acaa06175173cc77a3dc93d0b3d68306` |
| `skills/infostyle/references/examples.md` | `3346e080e76923f4e2686d9c147486203774878f39b3950f6613964d14dda701` |
| `skills/infostyle/references/manipulation-patterns.md` | `27c90c02746c72c53f103bfa2a05ec815892021aafeae56a36176518ee2ec072` |
| `skills/infostyle/references/scoring.md` | `bb35e3051787e1e8305eca6072a9d0a2f43cf62cbd7dbae8dac7f38a4d1d7043` |
| `skills/infostyle/references/stop-words.md` | `1b95c41ad0dd0148d23ff78b24776ef254bc76884118ffa6752aa877f0931d11` |
| `skills/infostyle/references/text-types.md` | `77b79bfb01a85b37a20a0b6cec85b3650a26245ba94ab2fde8862dd10e7d4627` |
| `LICENSE` | `851723c8f388e306ef039a711b69c4a1dc3c1b4972d6f2191cf7bffb752c884c` |

## Local changes

1. `SKILL.md`: the section "Project overrides (TEMA)" is appended at the end. The text above it is unchanged.
2. `references/text-types.md`: one headline example that named a real public figure is replaced with a neutral one
   (CLAUDE.md rule 6).

The other four files are byte-identical to the pinned commit. To update: diff the new upstream release against the pinned commit,
review every changed line, re-apply the two local changes, and update this record.
