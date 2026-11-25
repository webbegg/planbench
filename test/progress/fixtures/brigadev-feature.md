# Intent Notebook
Objective: Notion-like notebook in artifactos-app that collects a feature's resources and builds an INTENT pack. Branch: `feat/intent-notebook`.

## Specs
- S1: "I need a visual editor like notion". Adopt the Nuxt editor template. Check: the notebook page renders UEditor; typecheck passes.
- S2: "something like a notebook". You can create, list, open and autosave several notebooks.
- S7: "track the status and the progress of the implementation". Decision: "Both: protocol + brigadev adapter".

## Tasks
- T0 [—] inline: initial commit of the starter + research doc on `main`, then branch. Status: pending.
- T1 [S1] inline: bring in the editor template (minus collaboration/image upload). Status: done (a1ab9cd, 29047e4, swrv pin). CSRF regression: RED with 5 failures → GREEN 14/14.
- T3 [S1,S2] inline: notebook list page + `/notebooks/[id]` editor page with autosave. Status: DONE. Checked: typecheck/lint, SSR 200.
- T10 [S6] delegated (context backstop): build with the Agent SDK. Status: blocked (no ANTHROPIC_API_KEY).
- T11 [S7] delegated (context backstop): progress protocol + brigadev adapter + Progress tab. Status: in progress.
- T12 [S2] inline — pending
- T13 [S2] inline — Dropped: replaced by T3
- T14 [S1] inline: something without a status

## Log
- L1 (2026-11-13): "research how to build an app"
- L2 (2026-11-13): dialog decisions: local-first now, hosted later.
- L3: Storage deviates from research.
