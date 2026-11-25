import type { H3Event } from 'h3'
import type { ZodType } from 'zod'
import type { StageKey } from '../../shared/types/stages'
import type { StageChatResponse } from '../../shared/types/stage-chat'
import { isStageKey, stagesFor, STAGE_INFO } from '../../shared/utils/stages'
import { buildStageChatContext } from '../ai/stage-chat'
import { readConstitution } from '../ai/repo-chat'
import type { NotebookStore } from './notebook-store'

let store: NotebookStore | undefined

/** App-wide notebook store on the `artifactos` storage mount (fs in `.data/artifactos` by default). */
export function useNotebookStore() {
  store ??= createNotebookStore(useStorage('artifactos'), {
    brigadevRoot: useRuntimeConfig().progress.brigadevRoot || undefined,
    cloneRoot: useRuntimeConfig().projects.cloneRoot || undefined
  })
  return store
}

/** Maps store validation/lookup errors to HTTP errors. */
export async function withStoreErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof NotebookError) {
      throw createError({ status: error.status, message: error.message })
    }
    throw error
  }
}

/** `stage` route param, 400 when it is not a known stage key. */
export function getStageParam(event: H3Event): StageKey {
  const stage = getRouterParam(event, 'stage')
  if (!isStageKey(stage)) throw createError({ status: 400, message: 'Unknown stage' })
  return stage
}

/** Public view of a notebook's planning stages. */
export async function stagesResponse(id: string) {
  const { risk, states } = await withStoreErrors(() => useNotebookStore().stages(id))
  return { risk, states }
}

/** Everything a stage chat needs about a notebook; 400 when the stage is not in its pipeline. */
export async function loadStageChat(id: string, stage: StageKey) {
  const store = useNotebookStore()
  return withStoreErrors(async () => {
    const [notebook, ctx, sources, issues] = await Promise.all([store.require(id), store.stages(id), store.listSources(id), store.issues(id)])
    if (!stagesFor(ctx.risk).includes(stage)) {
      throw new NotebookError(`${STAGE_INFO[stage].label} is not part of the ${ctx.risk}-risk pipeline`)
    }
    const project = notebook.projectId ? await store.getProject(notebook.projectId) : undefined
    const repo = project && { repoPath: project.repoPath, name: project.name, files: await readConstitution(project.repoPath) }
    return { store, notebook, sources, issues, repo, risk: ctx.risk, states: ctx.states, state: ctx.states.find(s => s.key === stage)! }
  })
}

/** A stage's chat thread plus the context chips (computed without a selection). */
export async function stageChatResponse(id: string, stage: StageKey, { readRepo = true } = {}): Promise<StageChatResponse> {
  const { store, notebook, sources, issues, repo, risk, states } = await loadStageChat(id, stage)
  const { chips } = buildStageChatContext({ notebook, stage, risk, states, sources, issues, ...(repo && { repo: { ...repo, canRead: readRepo } }) })
  return { messages: await store.chatMessages(id, stage), chips }
}

export function readBodyWith<T>(event: H3Event, schema: ZodType<T>) {
  return readValidatedBody(event, body => schema.parse(body))
}
