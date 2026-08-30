/**
 * MoySklad enforces ~45 requests per 3 seconds and a maximum of 5 concurrent
 * requests per account. Breaching either returns 429. We stay under both.
 */
const MAX_CONCURRENT = 5;
const WINDOW_MS = 3_000;
const MAX_PER_WINDOW = 40; // headroom under the documented 45

export class RateLimiter {
  private active = 0;
  private recent: number[] = [];
  private queue: Array<() => void> = [];
  private timer?: NodeJS.Timeout;

  acquire(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
      this.drain();
    });
  }

  release(): void {
    this.active--;
    this.drain();
  }

  private drain(): void {
    if (this.queue.length === 0) return;

    const now = Date.now();
    this.recent = this.recent.filter((t) => now - t < WINDOW_MS);

    if (this.active >= MAX_CONCURRENT || this.recent.length >= MAX_PER_WINDOW) {
      const wait = this.recent.length
        ? WINDOW_MS - (now - this.recent[0]) + 10
        : 50;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.drain(), Math.max(wait, 10));
      return;
    }

    this.active++;
    this.recent.push(now);
    this.queue.shift()!();
    this.drain();
  }
}
