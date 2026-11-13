# artifactos

A Notion-like notebook to collect a feature's resources (notes, URLs/PDFs, GitHub, Jira) and build an **INTENT pack**: a folder of markdown files that gives a coding agent the context to plan and start implementing.

Built on the [Nuxt UI editor template](https://github.com/nuxt-ui-templates/editor). Research and decisions: [`docs/research/intent-notebook.md`](docs/research/intent-notebook.md).

## Setup

```bash
pnpm install
cp .env.example .env   # set ANTHROPIC_API_KEY
pnpm dev               # http://localhost:3000
```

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
