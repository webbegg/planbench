# planbench

A notebook to plan a feature against its repository and hand task tickets to coding agents.

[![CI](https://github.com/webbegg/planbench/actions/workflows/ci.yml/badge.svg)](https://github.com/webbegg/planbench/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Nuxt 4](https://img.shields.io/badge/Nuxt-4-00DC82?logo=nuxt&logoColor=white)](https://nuxt.com)
[![Nuxt UI](https://img.shields.io/badge/Nuxt%20UI-4-00DC82?logo=nuxt&logoColor=white)](https://ui.nuxt.com)
[![TypeScript](https://img.shields.io/badge/language-TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)

![planbench feature notebook](docs/screenshots/notebook.png)

## Why

A coding agent does better work from a reviewed plan than from a one-line prompt, but the plan has to come from somewhere: the Jira ticket, the GitHub issue, a PDF, a few notes, and the code itself. planbench is a single place to collect those resources, check them against the real repository, write the plan in stages you approve one by one, and turn the approved plan into ticket files an agent can work through. Everything is saved as markdown in the repo, so the plan and its tickets stay plain files you can read, diff and hand over.

## How it works

```text
resources → triage → research → spec → design → plan → task tickets
```

1. **Resources.** Add notes, URLs, PDFs, GitHub repos/issues/PRs and Jira issues to a notebook. Each one is kept as a markdown snapshot you can summarize and refresh.
2. **Triage.** An agent reads the linked repository (read-only) and the resources, and proposes a risk level.
3. **Research, spec, design, plan.** Normal and high-risk work goes through these four stages in order; low-risk work uses a single **Quick plan**. Each stage is a document you edit (with AI help if you want it) and approve before the next one unlocks.
4. **Task tickets.** **Create tasks** splits the approved plan's `## Tasks` into ticket files.

The output goes to `.scratch/<slug>/` in the repository, in the [mattpocock/skills](https://github.com/mattpocock/skills) local-tracker layout (a map, the stage documents and an `issues/` folder). See [Task tickets](#task-tickets) for the ticket format. Hand that folder to your coding agent.

Built on the [Nuxt UI editor template](https://github.com/nuxt-ui-templates/editor). Design research and decisions: [`docs/research/intent-notebook.md`](docs/research/intent-notebook.md).

## Features

- Several notebooks, each a rich-text editor (Nuxt UI `UEditor` on TipTap) with autosave and optional inline AI completions.
- Projects: point a notebook at a local folder, or clone a repository from a URL.
- Resource adapters for plain notes, web pages, PDFs, GitHub (repo, issue, PR) and Jira Cloud issues, with per-resource summaries and refresh.
- A repo-aware triage agent and per-stage chat that read your repository through a read-only tool policy ([Agent tool policy](#agent-tool-policy)).
- Clarifying questions per notebook, with tickets you can answer or defer.
- A staged pipeline with risk levels (low, normal, high) and approval gating between stages.
- Task tickets generated from the plan, with `Blocked by` derived from each task's `Depends on:` line.
- A **Progress** tab combining ticket statuses, repo commits and brigadev feature docs ([Track implementation progress](#track-implementation-progress)).
- AI authentication through an API key or, for personal use, your local Claude Code login ([AI auth](#ai-auth)).
- Local-first security: loopback-only host check and CSRF guard ([Security model](#security-model-local-first)).

## Screenshots

![Implementation plan with task ticket progress](docs/screenshots/plan.png)

The approved implementation plan next to the **Progress** tab, which tracks the task tickets generated from it.

![Repo-aware triage](docs/screenshots/triage.png)

**Triage** reads the linked repository and the resources, recommends a planning depth and raises open questions you can answer or defer.

## Quick start

Requires Node.js 24 (see `engines` in `package.json`) and [pnpm](https://pnpm.io).

```bash
pnpm install
cp .env.example .env   # set ANTHROPIC_API_KEY (or see "AI auth" below)
pnpm dev               # http://localhost:3000
```

Plain URLs and PDFs need no configuration. GitHub and Jira sources need the tokens listed below.

## Configuration

Copy `.env.example` to `.env`. Every variable is optional except as noted.

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Anthropic key for completions, summaries, questions, triage and chat. Without it (and with `NUXT_AI_AUTH=auto`) AI is off. |
| `NUXT_AI_AUTH` | `auto` | How AI calls authenticate: `auto`, `api-key`, `claude-code` or `none`. See [AI auth](#ai-auth). |
| `NUXT_AI_CLAUDE_CODE_PATH` | the Agent SDK's bundled binary | Path to an installed `claude`, used by `NUXT_AI_AUTH=claude-code`. |
| `NUXT_AI_FAST_MODEL` | `claude-haiku-5-5` | Model for inline completions and summaries. |
| `NUXT_AI_MODEL` | `claude-sonnet-5-5` | Model for clarifying questions and stage chat. |
| `NUXT_AI_AGENT_MODEL` | `claude-opus-5-5` | Claude Agent SDK model for the triage agent. |
| `NUXT_GITHUB_TOKEN` (or `GITHUB_TOKEN`) | none | GitHub repo, issue and PR sources. Needed for private repos and higher rate limits. `GITHUB_TOKEN` is the fallback when `NUXT_GITHUB_TOKEN` is empty. |
| `NUXT_JIRA_SITE` | none | Your Jira Cloud site, e.g. `acme.atlassian.net`. When set, credentials are only sent to this host. |
| `NUXT_JIRA_EMAIL`, `NUXT_JIRA_API_TOKEN` | none | Jira issue sources ([create an API token](https://id.atlassian.com/manage-profile/security/api-tokens)). |
| `NUXT_ALLOWED_HOSTS` | none (loopback only) | Comma-separated hostnames accepted besides `localhost`, `127.0.0.1` and `[::1]`. Setting it disables `claude-code` auth and, in `auto` mode, folder browsing. |
| `NUXT_PROGRESS_BRIGADEV_ROOT` | `~/.brigadev` | Folder the Progress tab accepts brigadev feature docs from. |
| `NUXT_PROJECTS_CLONE_ROOT` | `~/.planbench/repos` | Folder that "Clone from URL" clones repositories into. |
| `NUXT_PROJECTS_BROWSE` | `auto` | Folder autocomplete in "Add project": `auto` (on only while `NUXT_ALLOWED_HOSTS` is empty), `on` or `off`. |
| `HOST` | all interfaces | Production server only (Nitro): the interface to bind. Use `127.0.0.1`. |

## AI auth

`NUXT_AI_AUTH` picks how the server authenticates its AI calls. `GET /api/ai/status` returns the active mode (`{ auth, completions, reason? }`), and the header shows a badge when it is not `api-key`.

| `NUXT_AI_AUTH` | Auth | Inline completions | Summaries, questions, triage, chat |
|---|---|---|---|
| `auto` (default) | `ANTHROPIC_API_KEY` if set, otherwise AI is off | with the key | with the key |
| `api-key` | `ANTHROPIC_API_KEY` (off without it) | yes | yes |
| `claude-code` | your local Claude Code login | no (503) | yes |
| `none` | AI is off: AI routes answer 503 | no | no |

`claude-code` is opt-in: `auto` never falls back to it. It runs each request through the unmodified Claude Code binary bundled with the Agent SDK, which signs in with its own login (run `claude` once and log in). Set `NUXT_AI_CLAUDE_CODE_PATH` to the path of an installed `claude` (for example the output of `command -v claude`) to use that binary instead. Summaries and questions run as one tool-less turn in an empty temporary directory, with no settings, MCP servers or saved session.

Policy for `claude-code`:

- **Personal use only.** A Claude subscription covers your own use; do not use this mode to serve other people.
- **The app never touches your credentials.** It does not read, copy, store, log or forward any Claude login or token; only the Claude Code binary does.
- **Not available when hosted or shared.** If `NUXT_ALLOWED_HOSTS` is set (the app is reachable beyond loopback), `claude-code` is refused and AI is off, with a message saying why. Use an API key there.

## Task tickets

Once the **Implementation plan** (or the **Quick plan** for low-risk work) is approved, click **Create tasks** in the header. Each task in the plan's `## Tasks` section (`### T1: title` blocks, or `- **T1:** …` bullets in a quick plan) becomes a ticket in `.scratch/<slug>/issues/`:

```markdown
# T2: Validate payments

Type: task
Status: open
Task: T2
Blocked by: 04
Source: plan
Map: [map](../map.md)

## Task

<the task block, verbatim>
```

`Blocked by` lists the tickets of the tasks named in the task's `Depends on:` line. Hand `.scratch/<slug>/` to your coding agent: it reads the map, spec, design and plan, works the tickets, and sets each ticket's `Status:` as it goes. Clicking again after editing the plan rewrites the tickets nobody has started (`Status: open`, no answer or comments); tickets already started, and tickets a person wrote (`Task: Tn` without `Source: plan`), are kept.

### Agent tool policy

The triage agent and the repo-aware chat read your real repository, so every tool call goes through a policy (`server/agents/agent-policy.ts`). It is enforced both as `canUseTool` and as a `PreToolUse` hook, so permission rules in the repo's `.claude/settings.json` cannot pre-approve anything it denies.

| Tools | Rule |
|---|---|
| `Read`, `Glob`, `Grep`, `LS`, `NotebookRead`, `TodoWrite` | Allowed for paths inside the repo only. Symlinks are resolved, glob patterns cannot be absolute or contain `..`, and files that commonly hold secrets are not readable: `.env` / `.env.*` (`.env.example` is), `.envrc`, `*.env`, `.dev.vars`, `.npmrc`, `.yarnrc.yml`, `.netrc`, `.pypirc`, keys and certificates (`*.pem`, `*.key`, `id_rsa`, …) and anything under `.git/`. |
| `Write`, `Edit`, `MultiEdit` | Denied: the agents only read. The app itself writes the `.scratch/` files. |
| MCP tools | No MCP server is configured, and `.mcp.json` / user servers are not loaded. (`mcp__github__get_*`, `list_*` and `search_*` would be the only ones the policy allows.) |
| Everything else (`Bash`, `WebFetch`, `WebSearch`, `Task`, `NotebookEdit`, other MCP tools) | Denied. |

No Claude Code settings are loaded (`settingSources: []`), so hooks, allow rules and MCP servers defined in the target repo's `.claude/` or `.mcp.json` never run. The agent reads `CLAUDE.md` / `AGENTS.md` as plain files.

## Track implementation progress

The notebook's **Progress** tab shows how the implementation is going: tasks grouped by status, a done/total bar (dropped tasks are not counted), and the repo's commits since the notebook was created, tagged with the task ids their subjects mention (`T3`). It refreshes every 5 s while the tab is open and the browser tab is visible.

It reads two sources:

- **Tickets**: the `Type: task` tickets in `.scratch/<slug>/issues/`. `Status:` is read as pending (`open`, `todo`, `ready`), in progress (`claimed`, `in-progress`, `wip`, `review`), done (`resolved`, `done`, `closed`), blocked (`blocked`, `needs-info`) or dropped (`dropped`, `wontfix`, `cancelled`). An unknown status shows as pending with a warning, and an unfinished task waiting on another unfinished ticket says so.
- **Brigadev**: a brigadev feature doc (`~/.brigadev/<project>/tasks/<feature>.md`), set in the tab. Its `## Tasks` lines (`- T1 [S1] inline: text. Status: done (evidence)`) and `## Log` are mapped onto the same view. Only `.md` files whose real path is inside `~/.brigadev/` are accepted.

## Security model (local-first)

Notebooks and projects are saved in `.data/planbench/`. A data folder from before the project was renamed is moved there the first time the server starts, unless `.data/planbench/` already has data.

planbench is a single-user app that runs on your machine. It reads your tokens and writes files into the repos you point it at.

- Every request must use a loopback `Host` (`localhost`, `127.0.0.1`, `[::1]`), which blocks DNS rebinding. Add more with `NUXT_ALLOWED_HOSTS=a,b`.
- Mutating requests must carry the `x-planbench-request: 1` header and a same-host `Origin`. This is the CSRF guard.
- The production server listens on every interface unless you bind it, so run it on loopback only:

```bash
pnpm build
HOST=127.0.0.1 node .output/server/index.mjs
```

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` | Dev server |
| `pnpm build` | Production build into `.output/` |
| `pnpm preview` | Preview the production build locally |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | Type check (`nuxt typecheck`) |
| `pnpm test` | Unit tests (`vitest run`) |
| `pnpm postinstall` | Runs `nuxt prepare` automatically after install |

## Testing

```bash
pnpm test
```

The unit tests (vitest, in `test/`) cover the stage pipeline, notebook and project stores, source adapters, the agent tool policy, the CSRF guard, ticket generation and progress tracking. CI runs lint, typecheck and the tests on every push.

## License

[MIT](LICENSE). Copyright (c) 2026 Marcos Juan; the Nuxt UI editor template this builds on is Copyright (c) 2025 Nuxt UI Templates.
