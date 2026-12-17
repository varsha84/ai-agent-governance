import { createHash } from "node:crypto";

/**
 * A company-wide result reused for `ttlMs`, keyed by the exact set of agents so a newly connected
 * agent still shows at once. Requests that arrive while it is being worked out share that one run:
 * the dashboard polls every 2 s from every open tab, and a cold page load asks for several lists at
 * once, so without sharing each request started its own full scan of the events table. A failure
 * isn't kept: the next request tries again.
 */
export class SharedResult<T> {
  private entries = new Map<string, { at: number; value: Promise<T> }>();

  constructor(private readonly ttlMs: number) {}

  async get(ids: string[], compute: () => Promise<T>): Promise<T> {
    const key = createHash("sha1")
      .update([...ids].sort().join(","))
      .digest("hex");
    const hit = this.entries.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.value;
    // A few entries (with and without sample data); old keys are dropped as the company changes.
    if (this.entries.size >= 4) this.entries.clear();
    const entry = { at: Date.now(), value: compute() };
    this.entries.set(key, entry);
    try {
      const value = await entry.value;
      // The time to live counts from when the answer arrived.
      entry.at = Date.now();
      return value;
    } catch (err) {
      if (this.entries.get(key) === entry) this.entries.delete(key);
      throw err;
    }
  }
}
