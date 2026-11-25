# planbench

A Notion-like notebook to plan a feature in a repository: collect its resources (notes, URLs/PDFs, GitHub, Jira), triage it against the code, write the research, spec, design and plan stages, and split the approved plan into task tickets a coding agent works through. Everything lives in the repo's `.scratch/<slug>/` folder, in the [mattpocock/skills](https://github.com/mattpocock/skills) local-tracker layout.

Built on the [Nuxt UI editor template](https://github.com/nuxt-ui-templates/editor). Research and decisions: [`docs/research/intent-notebook.md`](docs/research/intent-notebook.md).

## Setup

```bash
pnpm install
cp .env.example .env   # set ANTHROPIC_API_KEY (or see "AI auth" below)
pnpm dev               # http://localhost:3000
```

Source adapters read these optional variables from `.env`:

| Variable | Used for |
|---|---|
| `NUXT_GITHUB_TOKEN` (or `GITHUB_TOKEN`) | GitHub repo, issue and PR sources. Needed for private repos and higher rate limits. |
| `NUXT_JIRA_SITE` | Your Jira Cloud site, e.g. `acme.atlassian.net`. When set, credentials are only sent to this host. |
| `NUXT_JIRA_EMAIL`, `NUXT_JIRA_API_TOKEN` | Jira issue sources ([create an API token](https://id.atlassian.com/manage-profile/security/api-tokens)). |

Plain URLs and PDFs need no configuration.

Models can be overridden with `NUXT_AI_FAST_MODEL` (completions, summaries), `NUXT_AI_MODEL` (clarifying questions) and `NUXT_AI_AGENT_MODEL` (the triage agent, default `claude-opus-5-5`).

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

The triage agent and the repo-aware chat read your real repository, so every tool call goes through a policy (`server/intent/agent-policy.ts`). It is enforced both as `canUseTool` and as a `PreToolUse` hook, so permission rules in the repo's `.claude/settings.json` cannot pre-approve anything it denies.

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

Notebooks and projects are saved in `.data/planbench/`. A folder from before the rename (`.data/artifactos/`) is moved there the first time the server starts, unless `.data/planbench/` already has data.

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
| `pnpm test` | Unit tests (vitest) |
| `pnpm typecheck` | Type check |
| `pnpm lint` | ESLint |
