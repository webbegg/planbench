# Research: Intent Notebook (planbench)

> Goal: a Notion-like notebook where you collect a feature's resources (Jira, GitHub, Figma, URLs, notes) and from them build an **INTENT pack**, a folder of markdown files with everything an LLM coding agent needs to plan and start implementing.
>
> Researched 2026-11-13. Claims cite their primary source.
>
> This is the design research the project started from. The shipped app keeps the notebook, resource and agent ideas, but stores its output as a `.scratch/<slug>/` folder in the local-tracker layout described in the [README](../../README.md) instead of the `intent/<slug>/` pack proposed in section 5.

## 1. Starting point

- The project began as the plain Nuxt UI starter: `nuxt ^4.6.3`, `@nuxt/ui ^4.12.0`, and no server/, AI, DB or auth yet (`package.json`).
- The **Nuxt Editor Template** (github.com/nuxt-ui-templates/editor) uses the same Nuxt and Nuxt UI versions, so it can be merged in file by file instead of migrating anything.
  - It adds `@ai-sdk/vue ^4`, `ai ^7`, `@nuxthub/core ^0.10`, `@tiptap/* ^3.32`, `yjs` + `y-partykit` (optional collaboration), `nuxt-csurf`, `shiki`, and `@vercel/blob`.
  - Files worth copying: `app/composables/useEditor{Toolbar,Suggestions,Mentions,DragHandle,Completion,Collaboration}.ts`, `app/components/editor/{CompletionExtension.ts,ImageUploadExtension.ts,ImageUploadNode.vue,LinkPopover.vue}`, and `server/api/completion.post.ts`, which is `streamText` + `createTextStreamResponse` going through the Vercel AI Gateway.
  - License: check `LICENSE` in the repo (the org's templates are MIT).

## 2. Editor: UEditor (Nuxt UI) on TipTap v3

Source: https://ui.nuxt.com/docs/components/editor, plus `node_modules/@nuxt/ui/dist/runtime/components/Editor.vue`

- `content-type`: `json | html | markdown`. With markdown it uses `@tiptap/markdown` (gfm), and `editor.markdown.serialize(json)` / `parse(text)` are available.
- `extensions` adds TipTap extensions. `handlers` adds custom commands, and any handler key can be used as `kind` in toolbar or slash-menu items.
- `UEditorMentionMenu` supports `char` + `pluginKey`, so several menus can run at once (for example `@` for people and `#` for resources). It also supports `ignoreFilter` + `v-model:searchTerm`, which enables server-side search.
- **Custom node views** follow the template's `ImageUpload` pattern: `Node.create({ atom: true, group: 'block', addNodeView: () => VueNodeViewRenderer(Comp), addCommands })` plus a handler. That is exactly what **resource blocks** need (Jira card, GitHub repo or PR, Figma frame, URL).
- Watch out: custom nodes need markdown serialization (`renderMarkdown`/`parseMarkdown`, or the helper `createBlockMarkdownSpec`) or they get lost in a markdown round-trip. Tiptap labels `@tiptap/markdown` an "early release" (https://tiptap.dev/docs/editor/markdown). **Recommendation:** store the notebook as **TipTap JSON** and generate markdown only for export.
- If you see the `Adding different instances of a keyed plugin` error, add `@nuxt/ui > prosemirror-*` to `vite.optimizeDeps.include` (Nuxt UI docs).

## 3. Resource ingestion

| Source | Recommended path | Auth | Notes |
|---|---|---|---|
| **Jira / Confluence** | Atlassian Rovo MCP `https://mcp.atlassian.com/v2/mcp` (HTTP) or REST v3 | OAuth 2.1 (also API token) | v1 moves to v2 tools on 2027-03-01. Some tools use Rovo credits. [support.atlassian.com](https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/). Jira REST returns ADF, which has to be converted to markdown separately. |
| **GitHub** | `github-mcp-server` remote `https://api.githubcopilot.com/mcp/`, or REST | PAT `Authorization: Bearer` (OAuth requires each host to register a GitHub/OAuth App) | Default toolsets: `context, repos, issues, pull_requests, users`. Locally there is `--read-only`. [github.com/github/github-mcp-server](https://github.com/github/github-mcp-server). To pack a repo: **repomix** (`--remote`, `--compress` with tree-sitter). |
| **Figma** | Figma MCP remote `https://mcp.figma.com/mcp` (recommended) or desktop | OAuth through supported clients | Read limits: Pro Full/Dev seat 200/day and 10/min, Enterprise 600/day; View/Collab 20/**month**. Official client list (Claude Code, Cursor, VS Code…). **It is not confirmed that a custom client like ours can connect.** Fallback: REST `api.figma.com/v1` with a PAT. [developers.figma.com](https://developers.figma.com/docs/figma-mcp-server/rate-limits-access/) |
| **URL / PDF / notes** | Readability + turndown, `unpdf` (UnJS) | none | Readability extracts the article, turndown converts it to markdown, `unpdf` extracts PDF text. |

**MCP client from Nitro:** `createMCPClient` from `@ai-sdk/mcp`, using the `http` transport with `authProvider` (OAuth). It supports `tools()`, `listResources`/`readResource`, and `listPrompts`/`getPrompt`. It is a "lightweight" client: no session persistence or notifications. On Node it needs a fetch with DNS validation (`guarded-fetch`) when the auth server is on a different origin. https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools

## 4. Generation engine: two options

**A. AI SDK pipeline (deterministic):** `generateText`/`streamText` + `Output`/structured output. Steps: normalize sources → summarize each with quotes → generate questions → synthesize the docs. Provider-agnostic through the AI Gateway, like the template. Works hosted.

**B. Claude Agent SDK (agentic):** `@anthropic-ai/claude-agent-sdk`, `query({ prompt, options: { cwd, mcpServers: { x: { type:'http', url, headers } }, allowedTools, permissionMode, systemPrompt: { type:'preset', preset:'claude_code', append }, settingSources:['project'], model } })`. The agent explores the **real repo** (`cwd`), calls MCPs, and writes the files itself. It needs a process you run yourself (it runs the Claude Code binary). Anthropic does not allow offering claude.ai login in third-party products, so it uses an API key. https://code.claude.com/docs/en/agent-sdk/typescript and /overview

## 5. INTENT pack format

Prior art, from primary sources:
- **Spec Kit** (github.com/github/spec-kit): `.specify/memory/constitution.md`, then `specs/NNN-feature/{spec.md, plan.md, research.md, data-model.md, quickstart.md, contracts/, tasks.md}`. `spec.md` holds P1/P2/P3 user stories that can each be tested on their own, Given/When/Then, `FR-###`, `SC-###` (measurable outcomes), Assumptions, and `[NEEDS CLARIFICATION: …]` markers. Commands: `/speckit-constitution, -specify, -plan, -tasks, -implement, -converge`.
- **Kiro** (kiro.dev/docs/specs): `requirements.md` (user stories + acceptance criteria), `design.md` (architecture, sequences, errors, testing), `tasks.md` (grouped into dependency "waves"). Variants: Requirements-First or Design-First.
- **Anthropic context engineering** (anthropic.com/engineering/effective-context-engineering-for-ai-agents): "the smallest possible set of high-signal tokens". Load lightweight identifiers just in time. Folder structure and names carry signal. Use structured notes (NOTES.md).

Proposed layout (a draft, superseded by the `.scratch/<slug>/` layout in the shipped app):

```
intent/<feature-slug>/
  INTENT.md            # entry point: problem, goal, non-goals, success criteria, links to the rest (short, the "right altitude")
  context/
    sources.md         # index: id, type, url, fetched_at, one-line summary
    sources/<id>.md    # normalized snapshot of each resource (frontmatter + content)
    codebase.md        # relevant modules, paths, conventions in the target repo
    design.md          # Figma frames → states, tokens, components
  spec.md              # stories P1..Pn, Given/When/Then, FR-###, SC-### with citations [src:<id>]
  decisions.md         # decisions already made (ADR-lite) + rejected alternatives
  open-questions.md    # [NEEDS CLARIFICATION] items, answered in the app
  plan.md              # (optional) technical approach + candidate tasks
```

## 6. Storage and output

- **NuxtHub v0.10+** (https://hub.nuxt.com/docs/database): `hub: { db: 'sqlite'|'postgresql'|'mysql' }`, Drizzle in `server/db/schema.ts`, `db` from `@nuxthub/db`, `nuxt db generate|migrate`. Local fallback is PGlite (postgres). The template already uses `hub.blob`.
- **Output options:** (a) Nitro writes straight into a local folder or repo (local-first only); (b) download a zip; (c) commit or PR through the GitHub API (hosted). The File System Access API is another route, but it is Chromium only.

## 7. Decisions (2026-11-13)

1. **Runtime:** local-first now, hosted later. Storage, ingestion, and output sit behind interfaces (`NotebookStore`, `SourceAdapter`, `IntentWriter`).
2. **Engine:** hybrid. The AI SDK handles per-source summaries, clarifying questions, and inline editing. The Claude Agent SDK (`cwd` = target repo) runs "Build intent" and writes `intent/<slug>/`.
3. **Ingestion:** both. A markdown snapshot is taken when a source is added (cited as `[src:<id>]`, with manual refresh), and live MCP (GitHub, Atlassian) is connected to the agent so it can dig deeper.
4. **Format:** our own layout from section 5, with Spec Kit conventions inside `spec.md`.
5. **MVP sources:** notes, URL/PDF, GitHub (repo/issue/PR), and Jira. Figma comes in phase 2 (REST with a PAT as fallback, since a custom MCP client is not confirmed).

## 8. Proposed architecture

```
app/
  pages/index.vue                 # notebook list
  pages/notebooks/[id].vue        # UEditor + sources panel + "Build intent"
  components/editor/ResourceNode{Extension.ts,.vue}   # block card per source (atom node)
  composables/useNotebook.ts, useSources.ts, useIntentBuild.ts
server/
  db/schema.ts                    # notebooks(id, title, repoPath, doc JSON), sources(id, notebookId, type, url, snapshotMd, meta, fetchedAt)
  sources/{note,url,github,jira}.ts   # SourceAdapter: match(url) → fetch() → {title, markdown, meta}
  api/notebooks/*, api/sources/*  # CRUD + POST /sources/resolve (url → snapshot)
  api/sources/[id]/summarize.post.ts  # AI SDK, summary with quotes
  api/notebooks/[id]/questions.post.ts # AI SDK → open-questions
  api/notebooks/[id]/build.post.ts     # Agent SDK query({cwd: repoPath, mcpServers}) → streams progress (SSE)
  utils/intent-writer.ts          # writes context/sources/*.md + sources.md before the agent runs
```

Build flow: (1) write the deterministic snapshots to `intent/<slug>/context/`; (2) the agent reads the notebook (exported as md), the snapshots, and the repo; (3) it writes `INTENT.md`, `spec.md`, `decisions.md`, `open-questions.md`, `context/codebase.md`; (4) the UI shows the diff and the open questions, and the answers feed the next build.

Secrets: `.env` holds `ANTHROPIC_API_KEY`, `NUXT_GITHUB_TOKEN` (or `GITHUB_TOKEN`), and `NUXT_JIRA_EMAIL` + `NUXT_JIRA_API_TOKEN` + `NUXT_JIRA_SITE`. Nothing goes in the DB in phase 1.
