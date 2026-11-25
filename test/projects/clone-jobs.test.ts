import { describe, expect, it } from 'vitest'
import { CloneError } from '../../server/projects/clone'
import { createCloneJobs } from '../../server/projects/clone-jobs'

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const input = { remoteUrl: 'https://github.com/acme/shop.git', name: 'shop', dest: '/r/github.com/acme/shop' }

describe('clone jobs', () => {
  it('tracks progress and finishes with the project id', async () => {
    const clock = 0
    const jobs = createCloneJobs({ now: () => clock })
    const gate = deferred<string>()
    const job = jobs.start(input, async ({ onProgress }) => {
      onProgress({ stage: 'receiving', percent: 40 })
      return gate.promise
    })
    await Promise.resolve()
    expect(jobs.get(job.id)).toMatchObject({ status: 'running', name: 'shop', progress: { stage: 'receiving', percent: 40 }, stalled: false })
    gate.resolve('p1')
    await jobs.settled(job.id)
    expect(jobs.get(job.id)).toMatchObject({ status: 'done', projectId: 'p1' })
  })

  it('marks a clone stalled after 20 s without output', async () => {
    let clock = 0
    const jobs = createCloneJobs({ now: () => clock })
    const job = jobs.start(input, () => new Promise(() => {}))
    clock = 19_000
    expect(jobs.get(job.id)?.stalled).toBe(false)
    clock = 21_000
    expect(jobs.get(job.id)?.stalled).toBe(true)
  })

  it('allows one clone per destination and cancels through the signal', async () => {
    const jobs = createCloneJobs()
    let signal!: AbortSignal
    const job = jobs.start(input, (ctx) => {
      signal = ctx.signal
      return new Promise((_, reject) => ctx.signal.addEventListener('abort', () => reject(new CloneError('Clone cancelled', 499, 'cancelled'))))
    })
    expect(() => jobs.start(input, async () => 'x')).toThrow(/already being cloned/)
    // Same folder on a case-insensitive filesystem (macOS)
    expect(() => jobs.start({ ...input, dest: '/r/github.com/Acme/Shop' }, async () => 'x')).toThrow(/already being cloned/)
    expect(jobs.cancel(job.id)).toBe(true)
    await jobs.settled(job.id)
    expect(signal.aborted).toBe(true)
    expect(jobs.get(job.id)).toMatchObject({ status: 'cancelled' })
    expect(jobs.cancel(job.id)).toBe(false)
  })

  it('keeps the failure message and reason', async () => {
    const jobs = createCloneJobs()
    const job = jobs.start(input, async () => {
      throw new CloneError('Authentication failed', 502, 'auth')
    })
    await jobs.settled(job.id)
    expect(jobs.get(job.id)).toMatchObject({ status: 'error', error: 'Authentication failed', reason: 'auth' })
  })
})
