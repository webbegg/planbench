import { describe, expect, it } from 'vitest'
import { createJobRegistry, JobConflictError, jobView, type JobRunner } from '../../server/agents/jobs'

function deferred<T = void>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const ev = (text: string) => ({ at: new Date().toISOString(), kind: 'status' as const, text })

describe('job registry', () => {
  it('runs a job to completion and records events and files', async () => {
    const jobs = createJobRegistry()
    const job = jobs.startJob('nb-1', async ({ emit }) => {
      emit(ev('hello'))
      return { files: ['INTENT.md'] }
    })
    expect(job.status).toBe('running')
    expect(job.notebookId).toBe('nb-1')
    await jobs.settled(job.id)
    const done = jobs.getJob(job.id)!
    expect(done.status).toBe('done')
    expect(done.files).toEqual(['INTENT.md'])
    expect(done.events[0]!.text).toBe('hello')
    expect(done.finishedAt).toBeTypeOf('string')
  })

  it('allows only one running job per notebook', async () => {
    const jobs = createJobRegistry()
    const gate = deferred()
    const runner: JobRunner = async () => {
      await gate.promise
      return { files: [] }
    }
    const first = jobs.startJob('nb-1', runner)
    expect(() => jobs.startJob('nb-1', runner)).toThrow(JobConflictError)
    try {
      jobs.startJob('nb-1', runner)
    } catch (e) {
      expect((e as JobConflictError).status).toBe(409)
    }
    // Another notebook is independent
    const other = jobs.startJob('nb-2', async () => ({ files: [] }))
    gate.resolve()
    await jobs.settled(first.id)
    await jobs.settled(other.id)
    // Once finished, a new job can start
    const second = jobs.startJob('nb-1', runner)
    await jobs.settled(second.id)
    expect(jobs.latestJob('nb-1')!.id).toBe(second.id)
  })

  it('cancel aborts the runner signal and marks the job cancelled', async () => {
    const jobs = createJobRegistry()
    let seen: AbortSignal | undefined
    const job = jobs.startJob('nb-1', ({ signal }) => {
      seen = signal
      return new Promise((_, reject) => {
        if (signal.aborted) reject(new Error('aborted'))
        signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
    })
    expect(jobs.cancelJob(job.id)).toBe(true)
    await jobs.settled(job.id)
    expect(seen!.aborted).toBe(true)
    expect(jobs.getJob(job.id)!.status).toBe('cancelled')
    expect(jobs.cancelJob(job.id)).toBe(false)
  })

  it('marks runner failures and error results as error', async () => {
    const jobs = createJobRegistry()
    const thrown = jobs.startJob('nb-1', async () => {
      throw new Error('boom')
    })
    await jobs.settled(thrown.id)
    expect(jobs.getJob(thrown.id)).toMatchObject({ status: 'error', error: 'boom' })
    expect(jobs.getJob(thrown.id)!.events.at(-1)).toMatchObject({ kind: 'error', text: 'boom' })

    const failed = jobs.startJob('nb-1', async () => ({ files: ['context/notebook.md'], error: 'no INTENT.md' }))
    await jobs.settled(failed.id)
    expect(jobs.getJob(failed.id)).toMatchObject({ status: 'error', error: 'no INTENT.md', files: ['context/notebook.md'] })
  })

  it('caps the event log', async () => {
    const jobs = createJobRegistry({ maxEvents: 2000 })
    const job = jobs.startJob('nb-1', async ({ emit }) => {
      for (let i = 0; i < 5000; i++) emit(ev(`e${i}`))
      return { files: [] }
    })
    await jobs.settled(job.id)
    const events = jobs.getJob(job.id)!.events
    expect(events).toHaveLength(2000)
    expect(events[0]!.text).toBe('e0')
    expect(events.at(-1)!.text).toMatch(/truncated/i)
  })

  it('returns undefined for unknown jobs and notebooks', () => {
    const jobs = createJobRegistry()
    expect(jobs.getJob('nope')).toBeUndefined()
    expect(jobs.latestJob('nope')).toBeUndefined()
    expect(jobs.cancelJob('nope')).toBe(false)
  })
})

describe('jobView', () => {
  it('returns events after an index and the total count', async () => {
    const jobs = createJobRegistry()
    const job = jobs.startJob('nb-1', async ({ emit }) => {
      for (let i = 0; i < 5; i++) emit(ev(`e${i}`))
      return { files: [] }
    })
    await jobs.settled(job.id)
    const full = jobView(jobs.getJob(job.id)!)
    expect(full.events.map(e => e.text)).toEqual(['e0', 'e1', 'e2', 'e3', 'e4'])
    expect(full.eventCount).toBe(5)
    const tail = jobView(jobs.getJob(job.id)!, 2)
    expect(tail.events.map(e => e.text)).toEqual(['e3', 'e4'])
    expect(tail.eventOffset).toBe(3)
    expect(jobView(jobs.getJob(job.id)!, 10).events).toEqual([])
    expect(full).not.toHaveProperty('controller')
  })
})
