import { randomUUID } from 'node:crypto'
import type { IntentEvent } from './build'

/** In-memory registry of "Build intent" runs (single local user; lost on restart). */

export type JobStatus = 'running' | 'done' | 'error' | 'cancelled'

export interface Job {
  id: string
  notebookId: string
  status: JobStatus
  events: IntentEvent[]
  files?: string[]
  error?: string
  startedAt: string
  finishedAt?: string
}

export interface JobRunnerContext {
  signal: AbortSignal
  emit: (event: IntentEvent) => void
}

/** Resolves with the pack files; `error` marks a finished-but-failed run. */
export type JobRunner = (ctx: JobRunnerContext) => Promise<{ files: string[], error?: string }>

/** Public shape returned by the API: events after `after` plus paging info. */
export interface JobView extends Job {
  /** Index of the first returned event in the full log. */
  eventOffset: number
  /** Total number of events recorded so far. */
  eventCount: number
}

export class JobConflictError extends Error {
  readonly status = 409
  constructor(message = 'A build is already running for this notebook') {
    super(message)
    this.name = 'JobConflictError'
  }
}

interface Entry {
  job: Job
  controller: AbortController
  done: Promise<void>
}

export interface JobRegistryOptions {
  maxEvents?: number
  /** Finished jobs kept per notebook. */
  keepPerNotebook?: number
  /** Error message when a run is already going for the notebook. */
  conflictMessage?: string
}

export function createJobRegistry({ maxEvents = 2000, keepPerNotebook = 5, conflictMessage }: JobRegistryOptions = {}) {
  const entries = new Map<string, Entry>()
  const byNotebook = new Map<string, string[]>()

  function latestEntry(notebookId: string): Entry | undefined {
    const id = byNotebook.get(notebookId)?.at(-1)
    return id ? entries.get(id) : undefined
  }

  function prune(notebookId: string) {
    const ids = byNotebook.get(notebookId) ?? []
    while (ids.length > keepPerNotebook) {
      const oldest = ids[0]!
      if (entries.get(oldest)?.job.status === 'running') break
      ids.shift()
      entries.delete(oldest)
    }
  }

  function startJob(notebookId: string, runner: JobRunner): Job {
    if (latestEntry(notebookId)?.job.status === 'running') throw new JobConflictError(conflictMessage)

    const job: Job = { id: randomUUID(), notebookId, status: 'running', events: [], startedAt: new Date().toISOString() }
    const controller = new AbortController()
    const emit = (event: IntentEvent) => {
      if (job.events.length < maxEvents - 1) job.events.push(event)
      else if (job.events.length === maxEvents - 1) {
        job.events.push({ at: event.at, kind: 'status', text: `Event log truncated at ${maxEvents} events` })
      }
    }
    const finish = (status: JobStatus, error?: string) => {
      job.status = controller.signal.aborted ? 'cancelled' : status
      if (job.status !== 'cancelled' && error) job.error = error
      job.finishedAt = new Date().toISOString()
    }

    const done = Promise.resolve()
      .then(() => runner({ signal: controller.signal, emit }))
      .then(({ files, error }) => {
        job.files = files
        finish(error ? 'error' : 'done', error)
      }, (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        if (!controller.signal.aborted) emit({ at: new Date().toISOString(), kind: 'error', text: message })
        finish('error', message)
      })
      .then(() => {
        if (job.status === 'cancelled') emit({ at: new Date().toISOString(), kind: 'status', text: 'Cancelled' })
        prune(notebookId)
      })

    entries.set(job.id, { job, controller, done })
    byNotebook.set(notebookId, [...(byNotebook.get(notebookId) ?? []), job.id])
    return job
  }

  return {
    startJob,
    getJob: (id: string) => entries.get(id)?.job,
    latestJob: (notebookId: string) => latestEntry(notebookId)?.job,
    /** Aborts a running job; false when unknown or already finished. */
    cancelJob(id: string): boolean {
      const entry = entries.get(id)
      if (!entry || entry.job.status !== 'running' || entry.controller.signal.aborted) return false
      entry.controller.abort()
      return true
    },
    /** Resolves when the job has finished (for tests and shutdown). */
    settled: (id: string) => entries.get(id)?.done ?? Promise.resolve()
  }
}

export type JobRegistry = ReturnType<typeof createJobRegistry>

/** Serializable view with events after index `after` (all events when omitted). */
export function jobView(job: Job, after?: number): JobView {
  const offset = after === undefined || !Number.isInteger(after) || after < 0 ? 0 : after + 1
  return { ...job, events: job.events.slice(offset), eventOffset: offset, eventCount: job.events.length }
}

let registry: JobRegistry | undefined

/** App-wide registry used by the API routes. */
export function useIntentJobs(): JobRegistry {
  registry ??= createJobRegistry()
  return registry
}

let triageRegistry: JobRegistry | undefined

/** Triage runs (one at a time per notebook), separate from builds. */
export function useTriageJobs(): JobRegistry {
  triageRegistry ??= createJobRegistry({ keepPerNotebook: 2, conflictMessage: 'Triage is already running for this notebook' })
  return triageRegistry
}
