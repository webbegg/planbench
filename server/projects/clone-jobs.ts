import { randomUUID } from 'node:crypto'
import type { CloneJobView, CloneProgress } from '../../shared/types/project'
import { CloneError } from './clone'

/** No git output for this long marks a running clone as stalled. */
export const STALL_MS = 20_000
const KEEP_FINISHED = 20

export interface CloneJobInput {
  remoteUrl: string
  name: string
  dest: string
}

export interface CloneJobContext {
  signal: AbortSignal
  onProgress: (progress: CloneProgress) => void
}

/** Clones and registers the project; resolves with its id. */
export type CloneJobRunner = (ctx: CloneJobContext) => Promise<string>

interface Entry {
  job: Omit<CloneJobView, 'stalled'>
  lastOutputAt: number
  controller: AbortController
  done: Promise<void>
}

/**
 * In-memory registry of background clones (single local user; lost on restart). One running clone
 * per destination; the UI polls `get` for stage, percent and the stalled flag, and can cancel.
 */
export function createCloneJobs({ now = Date.now, stallMs = STALL_MS }: { now?: () => number, stallMs?: number } = {}) {
  const entries = new Map<string, Entry>()

  function prune() {
    const finished = [...entries.values()].filter(e => e.job.status !== 'running')
    for (const e of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) entries.delete(e.job.id)
  }

  function start(input: CloneJobInput, runner: CloneJobRunner): CloneJobView {
    // Compared case-insensitively: on macOS `Acme/Shop` and `acme/shop` are the same folder
    const dest = input.dest.toLowerCase()
    if ([...entries.values()].some(e => e.job.status === 'running' && e.job.dest.toLowerCase() === dest)) {
      throw new CloneError('This repository is already being cloned', 409)
    }
    const controller = new AbortController()
    const entry: Entry = {
      job: { id: randomUUID(), ...input, status: 'running', startedAt: new Date(now()).toISOString() },
      lastOutputAt: now(),
      controller,
      done: Promise.resolve()
    }
    const finish = (patch: Partial<Entry['job']>) => {
      Object.assign(entry.job, patch, { finishedAt: new Date(now()).toISOString() })
      prune()
    }
    // Started synchronously, so a cancel right after `start` reaches a runner already listening
    const running = (async () => runner({
      signal: controller.signal,
      onProgress: (progress) => {
        entry.job.progress = progress
        entry.lastOutputAt = now()
      }
    }))()
    entry.done = running
      .then(
        projectId => finish({ status: 'done', projectId }),
        (error: unknown) => {
          if (controller.signal.aborted) return finish({ status: 'cancelled', reason: 'cancelled' })
          finish({
            status: 'error',
            error: error instanceof Error ? error.message : String(error),
            ...(error instanceof CloneError && error.reason && { reason: error.reason })
          })
        }
      )
    entries.set(entry.job.id, entry)
    return view(entry)
  }

  function view(entry: Entry): CloneJobView {
    return { ...entry.job, stalled: entry.job.status === 'running' && now() - entry.lastOutputAt > stallMs }
  }

  return {
    start,
    get: (id: string) => {
      const entry = entries.get(id)
      return entry && view(entry)
    },
    /** Aborts a running clone (git is killed and the partial folder removed); false otherwise. */
    cancel(id: string) {
      const entry = entries.get(id)
      if (!entry || entry.job.status !== 'running' || entry.controller.signal.aborted) return false
      entry.controller.abort()
      return true
    },
    /** Resolves when the job has finished (tests). */
    settled: (id: string) => entries.get(id)?.done ?? Promise.resolve()
  }
}

export type CloneJobs = ReturnType<typeof createCloneJobs>
