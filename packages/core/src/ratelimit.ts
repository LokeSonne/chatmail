/**
 * Token bucket for API quota units.
 *
 * Gmail allows 15,000 quota units per user per minute (messages.get costs 5).
 * We stay well under it, and spread requests out instead of bursting.
 */
export class RateLimiter {
  private tokens: number;
  private last: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  /** Waits until `cost` units are available, then spends them. Callers are served in order. */
  take(cost: number): Promise<void> {
    const run = this.queue.then(async () => {
      for (;;) {
        this.refill();
        if (this.tokens >= cost) {
          this.tokens -= cost;
          return;
        }
        await this.sleep(Math.ceil(((cost - this.tokens) / this.refillPerSecond) * 1000));
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private refill() {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.refillPerSecond);
    this.last = t;
  }
}

/** Gmail API quota cost per method (https://developers.google.com/gmail/api/reference/quota). */
export const GMAIL_COST = {
  profile: 1,
  list: 5,
  get: 5,
  history: 2,
  send: 100,
  modify: 5,
  batchModify: 50,
  watch: 100,
} as const;

/** Default Gmail budget: 9,000 units a minute (60% of the 15,000 limit), bursts of up to 500. */
export function gmailLimiter(): RateLimiter {
  return new RateLimiter(500, 150);
}
