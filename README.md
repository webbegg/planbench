# artifactos

A Notion-like notebook to collect a feature's resources (notes, URLs/PDFs, GitHub, Jira) and build an **INTENT pack**: a folder of markdown files that gives a coding agent the context to plan and start implementing.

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

Models can be overridden with `NUXT_AI_FAST_MODEL` (completions, summaries), `NUXT_AI_MODEL` (clarifying questions) and `NUXT_AI_AGENT_MODEL` (the "Build intent" agent, default `claude-opus-5-5`).

## AI auth

`NUXT_AI_AUTH` picks how the server authenticates its AI calls. `GET /api/ai/status` returns the active mode (`{ auth, completions, reason? }`), and the header shows a badge when it is not `api-key`.

| `NUXT_AI_AUTH` | Auth | Inline completions | Summaries, questions, Build intent |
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

## Build intent

Set a **Target repository** (absolute path) in the notebook settings, then click **Build intent** in the header.

1. The current notes are saved, and artifactos writes `intent/<slug>/context/` into the repo: `notebook.md`, `sources.md` and one `sources/<id>.md` snapshot per resource. These files are overwritten on every build.
2. A [Claude Agent SDK](https://docs.claude.com/en/api/agent-sdk/overview) agent runs with `cwd` = the repo. It reads the repo's `CLAUDE.md` / `AGENTS.md`, explores the code and writes `INTENT.md`, `spec.md`, `decisions.md`, `open-questions.md`, `context/codebase.md` and optionally `plan.md`.
3. The slideover shows live progress (polled every 1.5 s) and lets you cancel the run and preview the generated files. A run that ends without `INTENT.md` is marked as failed.

The agent needs `ANTHROPIC_API_KEY` or `NUXT_AI_AUTH=claude-code` (see [AI auth](#ai-auth)); when AI is off the endpoint answers 503. Build history is in memory and is lost when the server restarts. Only one build per notebook runs at a time.

### Agent tool policy

The agent works in your real repository, so every tool call goes through a policy (`server/intent/agent-policy.ts`). It is enforced both as `canUseTool` and as a `PreToolUse` hook, so permission rules in the repo's `.claude/settings.json` cannot pre-approve anything it denies.

| Tools | Rule |
|---|---|
| `Read`, `Glob`, `Grep`, `LS`, `NotebookRead`, `TodoWrite` | Allowed for paths inside the repo only. Symlinks are resolved, glob patterns cannot be absolute or contain `..`, and `.env` / `.env.*` files are not readable (`.env.example` is). |
| `Write`, `Edit`, `MultiEdit` | Allowed only inside `intent/<slug>/`, and never on `context/notebook.md`, `context/sources.md`, `context/.generated` or `context/sources/`. |
| `mcp__github__*` | Only `get_*`, `list_*` and `search_*`. The GitHub MCP server (`https://api.githubcopilot.com/mcp/`) is configured only when `NUXT_GITHUB_TOKEN` / `GITHUB_TOKEN` is set. Other MCP servers (`.mcp.json`, user config) are not loaded. |
| Everything else (`Bash`, `WebFetch`, `WebSearch`, `Task`, `NotebookEdit`, other MCP tools) | Denied. |

No Claude Code settings are loaded (`settingSources: []`), so hooks, allow rules and MCP servers defined in the target repo's `.claude/` or `.mcp.json` never run. The agent reads `CLAUDE.md` / `AGENTS.md` as plain files.

## Track implementation progress

The notebook's **Progress** tab shows how the implementation is going: tasks grouped by status, a done/total bar (dropped tasks are not counted), the log, and the repo's commits since the notebook was created, tagged with the task ids their subjects mention (`T3`). It refreshes every 5 s while the tab is open and the browser tab is visible.

It reads two sources:

- **Protocol**: `intent/<slug>/progress.md` in the target repo. The build agent creates it, and `INTENT.md` tells the implementing harness to keep it updated. Any harness can follow the format:

  ```markdown
  # Progress: <feature title>
  <!-- artifactos-progress v1 -->
  ## Tasks
  | id | task | status | spec | evidence |
  | --- | --- | --- | --- | --- |
  | T1 | Short task title | pending | S1 | commit abc123 / PR #12 / test output |
  ## Log
  - 2026-11-13T10:00Z T1 started
  ```

  `status` is `pending`, `in_progress`, `done`, `blocked` or `dropped` (case-insensitive; `in progress` and `wip` are read as `in_progress`, `todo` as `pending`). An unknown status shows as pending with a warning. Write a literal `|` inside a cell as `\|`.
- **Brigadev**: a brigadev feature doc (`~/.brigadev/<project>/tasks/<feature>.md`), set in the tab. Its `## Tasks` lines (`- T1 [S1] inline: text. Status: done (evidence)`) and `## Log` are mapped onto the same view. Only `.md` files whose real path is inside `~/.brigadev/` are accepted.

## Security model (local-first)

artifactos is a single-user app that runs on your machine. It reads your tokens and writes files into the repos you point it at.

- Every request must use a loopback `Host` (`localhost`, `127.0.0.1`, `[::1]`), which blocks DNS rebinding. Add more with `NUXT_ALLOWED_HOSTS=a,b`.
- Mutating requests must carry the `x-artifactos-request: 1` header and a same-host `Origin`. This is the CSRF guard.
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
