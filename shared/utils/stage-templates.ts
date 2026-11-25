import type { StageKey } from '../types/stages'

/**
 * Starting structure for each stage, taken from the artifact shapes in the PLAN
 * module. The blockquotes are guidance and can be deleted once a section is written.
 */
export const STAGE_TEMPLATES: Record<StageKey, string> = {
  research: `# Research

> What is true, what do we believe, and what is still unknown? Do not propose the final solution or write requirements.

## Problem

Who or what is affected, and which outcome is wanted. Separate the desired outcome from claims about the system and from suggested solutions.

## Findings and evidence

> Keep each claim next to its evidence, and say where the evidence stops.

- **Fact:**
  - **Evidence:** (file, test, schema or source, at a pinned revision)
  - **Limit:**

## Constraints and trust boundaries

- **Constraint:**
  - **Evidence:**
  - **Consequence:**

## Risk signals and their consequences

- **Signal:**
  - **Consequence:** what later stages must do more rigorously

## Contradictions and unresolved questions

- **Open question:**
  - **Impact:**
  - **Owner:**
  - **Status:** blocking / non-blocking for Specification

## Inputs for Specification

- Verified current behavior:
- Fixed constraints:
- Known actors:
- Risk areas that need normative coverage:
- Decisions still requiring a human:
`,
  spec: `# Specification

> What must be true for any conforming solution to be correct? No architecture, files, libraries or task order.

Based on: Research (approved version).

## Scope

- **Included:**
- **Excluded:**
- **Actors:**
- **Definitions:** only terms whose ambiguity would change the contract

## Invariants

- **INV-001:**

## Requirements

> Condition + trigger + required behavior + observable result. Use MUST / MUST NOT; use MAY only when either behavior is acceptable.

- **REQ-001:**

## States and lifecycle

Valid states, permitted and forbidden transitions, terminal states, repetition.

## Failure, compatibility and security

Only what this feature creates: partial success, retries, authority, privacy, audit, old and new versions coexisting.

## Acceptance criteria

- **AC-001:** Given …, when …, then …
  - **Proves:** REQ-001

## Traceability

| ID | Proved by | Gap |
| --- | --- | --- |
| REQ-001 | AC-001 | |

## Blockers

Material behavior that is still undecided, with its owner.
`,
  design: `# Technical design

> Which technical solution satisfies the approved Specification? Do not redefine INV, REQ or AC. If behavior must change, go back to Specification.

Based on: Research and Specification (approved versions).

## Current system

What exists today, with evidence.

## Proposed design

Components, what each one owns, and what each one must not decide.

## Shared decisions

The choices every implementer must keep consistent, and the approved rule each one protects.

## Walkthrough

The normal case from the first action to the final result, then the cases most likely to break the design: duplicates, overlap, failure halfway, revoked permissions.

## Mapping to the specification

| ID | Mechanism | Owner | Exercised by |
| --- | --- | --- | --- |
| INV-001 | | | |

## Data, migration and recovery

How old and new versions coexist, rollback or forward repair, and what operators need to see.

## Alternatives and trade-offs

Only genuine alternatives, plus the main downside of the chosen approach.
`,
  plan: `# Implementation plan

> Bounded tasks that a fresh coding agent can execute and prove without the planning conversation. Split by behavior and proof, not by layer.

Based on: Specification, then Technical design (approved versions).

## Tasks

### T1:

- **Outcome:**
- **Owns:** (including the INV, REQ and AC it maps)
- **Depends on:**
- **Must not change:**
- **Done when:**
- **Verify with:** (commands checked in the repository)
- **PR evidence:**

## Dependencies and parallel work

\`\`\`text
T1 → T2
\`\`\`

## Integration order

How the tasks combine, and why each intermediate state still works.

## Integrated proof

| ID | Task | Proof after integration |
| --- | --- | --- |
| AC-001 | T1 | |
`,
  quick: `# Quick plan

> Low-risk change. One short document, but keep each stage's responsibility visible.

## Facts

What is true today, with evidence.

## Contract

- **REQ-001:**
- **AC-001:** Given …, when …, then …

## Approach

The mechanism, and anything it must not change.

## Tasks

- **T1:** Done when:
`
}
