import { ActivityLog, type ActivityEntry } from './activity';
import { Presence } from './presence';
import { RateLimiter } from './rate-limit';

// What the app remembers between requests: who is online, the last routing decisions and the rate limit counters. One interface, two
// stores. MemoryState keeps it in the memory of one process, which is right for `npm run dev`, the demo and one server. PostgresState
// (src/postgres-state.ts) keeps it in a database, which is needed where requests run on several instances or in functions that share
// nothing, such as Vercel. Both run the same logic over the same classes, and the same tests run against both.
export interface State {
  // Runs `work` over the agents that are online, as one step that no other request interleaves with, and keeps what it changed.
  withPresence<T>(now: number, work: (presence: Presence) => T): Promise<T>;
  recordActivity(entry: ActivityEntry): Promise<void>;
  activity(department?: string): Promise<ActivityEntry[]>;
  // True when this attempt is allowed: at most `limit` per `windowMs` for the key of the bucket.
  allow(bucket: string, key: string, limit: number, windowMs: number, now: number): Promise<boolean>;
  close(): Promise<void>;
}

export class MemoryState implements State {
  private readonly limiters = new Map<string, RateLimiter>();

  constructor(
    readonly presence: Presence,
    readonly log: ActivityLog = new ActivityLog(),
  ) {}

  async withPresence<T>(now: number, work: (presence: Presence) => T): Promise<T> {
    const result = work(this.presence);
    this.presence.purge(now);
    return result;
  }

  async recordActivity(entry: ActivityEntry): Promise<void> {
    this.log.record(entry);
  }

  async activity(department?: string): Promise<ActivityEntry[]> {
    return this.log.list(department);
  }

  async allow(bucket: string, key: string, limit: number, windowMs: number, now: number): Promise<boolean> {
    const id = `${bucket}:${limit}:${windowMs}`;
    let limiter = this.limiters.get(id);
    if (!limiter) {
      limiter = new RateLimiter(limit, windowMs);
      this.limiters.set(id, limiter);
    }
    return limiter.take(key, now);
  }

  async close(): Promise<void> {}
}
