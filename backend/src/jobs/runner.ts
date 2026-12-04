import { logger } from '../config/logger'

/**
 * Minimal in-process job queue with bounded concurrency. Job state that matters (status, attempts,
 * errors) is persisted by the job itself, so after a restart queued/running analyses are re-enqueued
 * (see recoverAnalyses). The interface is deliberately BullMQ-shaped (enqueue by id) so Redis can
 * replace it when it is available, without changing callers.
 */
export class JobRunner {
  private queue: Array<{ id: string; fn: () => Promise<void> }> = []
  private active = 0
  private waiters: Array<() => void> = []
  constructor(private concurrency = 2) {}

  enqueue(id: string, fn: () => Promise<void>) {
    this.queue.push({ id, fn })
    queueMicrotask(() => this.pump())
  }

  private pump() {
    while (this.active < this.concurrency && this.queue.length) {
      const job = this.queue.shift()!
      this.active++
      job.fn()
        .catch((err) => logger.error({ err, jobId: job.id }, 'job crashed'))
        .finally(() => {
          this.active--
          this.pump()
          if (this.active === 0 && this.queue.length === 0) this.waiters.splice(0).forEach((w) => w())
        })
    }
  }

  /** Resolves when no job is running or queued (used by tests and graceful shutdown). */
  idle(): Promise<void> {
    if (this.active === 0 && this.queue.length === 0) return Promise.resolve()
    return new Promise((r) => this.waiters.push(r))
  }
}

export const jobs = new JobRunner(2)
