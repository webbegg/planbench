/** One turn of a stage's side chat, persisted per notebook and stage. */
export interface StageChatMessage {
  id: string
  role: 'user' | 'assistant'
  /** User text, or the raw assistant reply including `<edit>` blocks (see `shared/utils/stage-edits.ts`). */
  content: string
  at: string
  /** Markdown the user attached from the editor selection ("Add selection to chat"). */
  selection?: string
  /** Assistant only: fingerprint of the stage version the edits were proposed against. */
  baseFingerprint?: string
}

export type ContextChipKind = 'brief' | 'upstream' | 'stage' | 'sources' | 'selection' | 'downstream'

/** One piece of context the chat sends (or deliberately withholds) for a stage. */
export interface ContextChip {
  kind: ContextChipKind
  label: string
  included: boolean
  /** Rough size, chars / 4. */
  tokens: number
  note?: string
}

export interface StageChatResponse {
  messages: StageChatMessage[]
  chips: ContextChip[]
}

/** A proposed change to the stage markdown: replace the exact `find` text; empty `find` appends. */
export interface StageEdit {
  find: string
  replace: string
}
