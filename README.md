# artifactos

A Notion-like notebook to collect a feature's resources (notes, URLs/PDFs, GitHub, Jira) and build an **INTENT pack**: a folder of markdown files that gives a coding agent the context to plan and start implementing.

Built on the [Nuxt UI editor template](https://github.com/nuxt-ui-templates/editor). Research and decisions: [`docs/research/intent-notebook.md`](docs/research/intent-notebook.md).

## Setup

```bash
pnpm install
cp .env.example .env   # set ANTHROPIC_API_KEY
pnpm dev               # http://localhost:3000
```

Source adapters read these optional variables from `.env`:

| Variable | Used for |
|---|---|
| `NUXT_GITHUB_TOKEN` (or `GITHUB_TOKEN`) | GitHub repo, issue and PR sources. Needed for private repos and higher rate limits. |
| `NUXT_JIRA_SITE` | Your Jira Cloud site, e.g. `acme.atlassian.net`. When set, credentials are only sent to this host. |
| `NUXT_JIRA_EMAIL`, `NUXT_JIRA_API_TOKEN` | Jira issue sources ([create an API token](https://id.atlassian.com/manage-profile/security/api-tokens)). |

Plain URLs and PDFs need no configuration.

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
