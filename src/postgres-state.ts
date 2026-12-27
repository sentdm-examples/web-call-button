import pg from 'pg';
import type { ActivityEntry } from './activity';
import { type OnlineAgent, Presence } from './presence';
import type { State } from './state';

// The state of the app in Postgres, for several instances or for functions that share no memory. Three small tables: the agents that
// sent a heartbeat, the last routing decisions, and one counter per rate limit key. Addresses and names are not stored: an entry holds
// an id of a user, an id of a department, a call id and a sentence.

// Any constants work: they only have to be the same in every process.
const SCHEMA_LOCK = 7_204_115;
const PRESENCE_LOCK = 7_204_116;
const ACTIVITY_LIMIT = 50;
// Counters older than this are deleted. No window is longer than ten minutes.
const COUNTER_RETENTION_MS = 3_600_000;

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS web_call_presence (
    user_id TEXT PRIMARY KEY,
    department TEXT NOT NULL,
    last_seen BIGINT NOT NULL,
    last_rung BIGINT NOT NULL
  )`,
  // A table made by an earlier version has no `since`: those rows count as online since 0 and the next heartbeat does not change that, which only matters until they leave.
  `ALTER TABLE web_call_presence ADD COLUMN IF NOT EXISTS since BIGINT NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS web_call_activity (
    id BIGSERIAL PRIMARY KEY,
    at BIGINT NOT NULL,
    call_id TEXT NOT NULL,
    department TEXT NOT NULL,
    direction TEXT NOT NULL,
    outcome TEXT NOT NULL,
    detail TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS web_call_limits (
    key TEXT PRIMARY KEY,
    started BIGINT NOT NULL,
    hits INTEGER NOT NULL
  )`,
];

interface PresenceRow {
  user_id: string;
  department: string;
  last_seen: string;
  last_rung: string;
  since: string;
}

interface ActivityRow {
  at: string;
  call_id: string;
  department: string;
  direction: 'inbound' | 'outbound';
  outcome: ActivityEntry['outcome'];
  detail: string;
}

const agentOf = (row: PresenceRow): OnlineAgent => ({ userId: row.user_id, department: row.department, lastSeen: Number(row.last_seen), lastRung: Number(row.last_rung), since: Number(row.since) });

export class PostgresState implements State {
  private ready: Promise<void> | null = null;
  private calls = 0;
  private recorded = 0;

  constructor(
    private readonly pool: pg.Pool,
    private readonly presenceTtlSeconds: number,
  ) {}

  // TLS is set through the connection string (for example ?sslmode=require), and the server certificate is verified.
  static connect(url: string, presenceTtlSeconds: number, poolMax = 5): PostgresState {
    return new PostgresState(new pg.Pool({ connectionString: url, max: poolMax, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 10_000 }), presenceTtlSeconds);
  }

  // The tables are created on first use, under a lock that belongs to the transaction, so that instances starting together do not race
  // and a pooler such as PgBouncer cannot leak it.
  private schema(): Promise<void> {
    this.ready ??= (async () => {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock($1)', [SCHEMA_LOCK]);
        for (const statement of SCHEMA) await client.query(statement);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        this.ready = null;
        throw err;
      } finally {
        client.release();
      }
    })();
    return this.ready;
  }

  async withPresence<T>(now: number, work: (presence: Presence) => T): Promise<T> {
    await this.schema();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // One request at a time changes who is online, so two calls cannot pick the same agent.
      await client.query('SELECT pg_advisory_xact_lock($1)', [PRESENCE_LOCK]);
      const loaded = (await client.query<PresenceRow>('SELECT user_id, department, last_seen, last_rung, since FROM web_call_presence')).rows.map(agentOf);
      const presence = Presence.restore(this.presenceTtlSeconds, loaded);
      const result = work(presence);
      presence.purge(now);
      const after = new Map(presence.snapshot().map((agent) => [agent.userId, agent]));
      const before = new Map(loaded.map((agent) => [agent.userId, agent]));
      const gone = loaded.filter((agent) => !after.has(agent.userId)).map((agent) => agent.userId);
      if (gone.length > 0) await client.query('DELETE FROM web_call_presence WHERE user_id = ANY($1::text[])', [gone]);
      for (const agent of after.values()) {
        const known = before.get(agent.userId);
        if (known && known.department === agent.department && known.lastSeen === agent.lastSeen && known.lastRung === agent.lastRung && known.since === agent.since) continue;
        await client.query(
          `INSERT INTO web_call_presence (user_id, department, last_seen, last_rung, since) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (user_id) DO UPDATE SET department = EXCLUDED.department, last_seen = EXCLUDED.last_seen, last_rung = EXCLUDED.last_rung, since = EXCLUDED.since`,
          [agent.userId, agent.department, agent.lastSeen, agent.lastRung, agent.since],
        );
      }
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async recordActivity(entry: ActivityEntry): Promise<void> {
    await this.schema();
    // A question that Sent asks again (a retry, or a replay inside the signature window) has the call id of the first. The list keeps one entry per call: the newest decision.
    await this.pool.query(
      `WITH gone AS (DELETE FROM web_call_activity WHERE call_id = $2)
       INSERT INTO web_call_activity (at, call_id, department, direction, outcome, detail) VALUES ($1, $2, $3, $4, $5, $6)`,
      [entry.at, entry.callId, entry.department, entry.direction, entry.outcome, entry.detail],
    );
    // Older entries are deleted now and then. A list is always cut to the newest 50 when it is read.
    if (++this.recorded % 10 === 0) await this.pool.query('DELETE FROM web_call_activity WHERE id NOT IN (SELECT id FROM web_call_activity ORDER BY id DESC LIMIT $1)', [ACTIVITY_LIMIT]);
  }

  async activity(department?: string): Promise<ActivityEntry[]> {
    await this.schema();
    const { rows } = await this.pool.query<ActivityRow>(
      `SELECT at, call_id, department, direction, outcome, detail FROM (SELECT * FROM web_call_activity ORDER BY id DESC LIMIT $1) latest
       WHERE ($2::text IS NULL OR department = $2) ORDER BY id DESC`,
      [ACTIVITY_LIMIT, department ?? null],
    );
    return rows.map((row) => ({ at: Number(row.at), callId: row.call_id, department: row.department, direction: row.direction, outcome: row.outcome, detail: row.detail }));
  }

  // One statement, so two instances cannot both count the same attempt as the first.
  async allow(bucket: string, key: string, limit: number, windowMs: number, now: number): Promise<boolean> {
    await this.schema();
    const { rows } = await this.pool.query<{ hits: number }>(
      `INSERT INTO web_call_limits (key, started, hits) VALUES ($1, $2, 1)
       ON CONFLICT (key) DO UPDATE SET
         started = CASE WHEN $2 - web_call_limits.started >= $3 THEN $2 ELSE web_call_limits.started END,
         hits = CASE WHEN $2 - web_call_limits.started >= $3 THEN 1 ELSE web_call_limits.hits + 1 END
       RETURNING hits`,
      [`${bucket}:${key}`, now, windowMs],
    );
    if (++this.calls % 50 === 0) await this.pool.query('DELETE FROM web_call_limits WHERE started < $1', [now - COUNTER_RETENTION_MS]);
    return (rows[0]?.hits ?? 1) <= limit;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
