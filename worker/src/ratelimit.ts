// In-isolate fixed-window counters. Cloudflare runs many isolates, so this is approximate per location,
// which is enough to stop one scanner from flooding D1 writes. The hard cap per message lives in D1
// (Config.maxEventsPerMessagePerHour), so the total is bounded even across isolates.

export class WindowCounter {
  private buckets = new Map<string, { start: number; count: number }>();
  constructor(private windowMs: number, private maxKeys = 5000) {}

  /** Adds one hit and returns the count in the current window. */
  hit(key: string, now: number): number {
    let b = this.buckets.get(key);
    if (!b || now - b.start >= this.windowMs) {
      if (this.buckets.size >= this.maxKeys) this.sweep(now);
      b = { start: now, count: 0 };
      this.buckets.set(key, b);
    }
    b.count += 1;
    return b.count;
  }

  peek(key: string, now: number): number {
    const b = this.buckets.get(key);
    if (!b || now - b.start >= this.windowMs) return 0;
    return b.count;
  }

  private sweep(now: number) {
    for (const [k, b] of this.buckets) if (now - b.start >= this.windowMs) this.buckets.delete(k);
    if (this.buckets.size >= this.maxKeys) this.buckets.clear();
  }
}
