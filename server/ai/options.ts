import { z } from 'zod'
import type { TriageOption } from '../../shared/types/triage'

export const MAX_OPTIONS = 4

/** Answer options for a question (triage gaps, found questions): rendered as decision cards. */
export const optionFields = {
  options: z.array(z.object({
    label: z.string().describe('The answer in a few words (at most 6).'),
    consequence: z.string().describe('One sentence: what choosing it means for the plan.')
  })).optional().describe(`2 to ${MAX_OPTIONS} mutually exclusive answers the user can pick from. Omit when the answer is open-ended (a name, a number nobody can guess).`),
  recommendedOption: z.number().int().optional().describe('Zero-based index of the option you recommend.')
}

const key = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Trims and dedupes the options and caps them at four; fewer than two is no choice, so none are
 * kept. The recommended index follows its option through the cleanup, or is dropped.
 */
export function normalizeOptions(options: TriageOption[] | undefined, recommendedOption: number | undefined): { options?: TriageOption[], recommendedOption?: number } {
  const recommended = recommendedOption !== undefined ? options?.[recommendedOption] : undefined
  const seen = new Set<string>()
  const kept: TriageOption[] = []
  for (const option of options ?? []) {
    const label = option.label.trim()
    if (!label || seen.has(key(label))) continue
    seen.add(key(label))
    kept.push({ label, consequence: option.consequence.trim() })
  }
  const capped = kept.slice(0, MAX_OPTIONS)
  if (capped.length < 2) return {}
  const index = recommended ? capped.findIndex(o => key(o.label) === key(recommended.label)) : -1
  return { options: capped, ...(index >= 0 && { recommendedOption: index }) }
}

export const OPTIONS_INSTRUCTIONS = `   - When the answer is a choice, give 2-${MAX_OPTIONS} mutually exclusive options, each a few words plus one sentence on what choosing it means for the plan, and say which one you recommend (recommendedOption). Don't pad with filler options; omit options for open-ended answers.`
