# Invoice Export
Objective: Add CSV export for invoices in acme-app. Branch: `feat/invoice-export`.

## Specs
- S1: "Users can export invoices as CSV". Check: the export button downloads a valid file.
- S2: "Export respects the active filters". You can combine date and status filters.
- S7: "Show the progress of a long export". Decision: "Stream the file and report progress".

## Tasks
- T0 [—] inline: create the feature branch. Status: pending.
- T1 [S1] inline: add the CSV serializer (minus streaming support). Status: done (a1ab9cd, 29047e4, lockfile pin). Regression test: RED with 5 failures → GREEN 14/14.
- T3 [S1,S2] inline: export button + `/invoices/export` endpoint with filters. Status: DONE. Checked: typecheck/lint, endpoint 200.
- T10 [S6] delegated (context backstop): build the streaming exporter. Status: blocked (no API key).
- T11 [S7] delegated (context backstop): progress indicator in the UI. Status: in progress.
- T12 [S2] inline — pending
- T13 [S2] inline — Dropped: replaced by T3
- T14 [S1] inline: something without a status

## Log
- L1 (2026-01-10): "start the invoice export"
- L2 (2026-01-10): decisions: CSV first, XLSX later.
- L3: Serializer deviates from the first sketch.
