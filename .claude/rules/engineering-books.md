# Engineering book rules (on-demand skills)

14 rule sets from [ciembor/agent-rules-books](https://github.com/ciembor/agent-rules-books) (MIT) are installed in `.agents/skills/` (Codex) and linked from `.claude/skills/` (Claude Code). They are advice for a specific kind of task, not always-on rules.

## Precedence

`CLAUDE.md`, `.claude/rules/`, `AGENTS.md` and the OpenSpec specs win over any book rule. In particular:

- **Mirrored files are deliberate duplication** (`src/lib/*` and `functions/src/*` pairs that must be byte-identical). Never "DRY" them away; edit both.
- Functional React components only; a book's class-based or object-oriented example does not apply.
- Keep the existing shape (Next server, `src/middleware/` services, private Cloud Functions). Do not add layers, ports, repositories or DDD tactical types because a book names them.
- No refactoring outside the current change's scope; a behavior change still needs its OpenSpec change.
- There is no test framework: verify with the `npm run check*` scripts, the build and a browser check, and say what was not verified.

## Which one to load

Load **one primary** skill for the task, a second only if it covers a different concern. Agents without a skill tool read `.agents/skills/<name>/<name>.mini.md`.

| Task | Skill |
| --- | --- |
| Everyday implementation and review | `clean-code` (or `code-complete`, not both) |
| Module, API or abstraction design | `a-philosophy-of-software-design` |
| Structure-only change | `refactoring` (or `refactoring-guru`, not both) |
| Changing code that no check covers | `working-effectively-with-legacy-code` |
| Stored data, schema or format evolution, concurrency | `designing-data-intensive-applications` |
| Remote calls, timeouts, retries, limits, deployment | `release-it` |
| Boundaries between UI, policy and infrastructure | `clean-architecture` |
| Choosing a server-side pattern | `patterns-of-enterprise-application-architecture` |
| Domain modeling | `domain-driven-design-distilled` (deeper: `domain-driven-design` or `implementing-domain-driven-design`) |
| General engineering judgment | `the-pragmatic-programmer` |

Never combine `domain-driven-design` or `implementing-domain-driven-design` with `patterns-of-enterprise-application-architecture`: their guidance conflicts.

## Updating

The installed version is pinned in `skills-lock.json`. Do not edit the installed files. To update, run `npx skills update` in the repo, then read the diff before committing: skill text is loaded as agent instructions.
