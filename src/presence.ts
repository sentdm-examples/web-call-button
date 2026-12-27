// Who is online. An agent's desk page sends a heartbeat every few seconds while the agent's browser is registered with Sent.
// An agent whose last heartbeat is older than the time to live counts as offline, which covers a closed tab or a lost network.
// Sent does not store presence, so this is the app's own knowledge. This class holds it in memory. A store (src/state.ts) keeps it in the memory of one process or in Postgres, and runs the same logic over it.

export interface OnlineAgent {
  userId: string;
  department: string;
  lastSeen: number;
  // When the callback last sent a call to this agent. The agent who has waited longest is rung first.
  lastRung: number;
  // When this agent went online in this department. Agents who were never rung are taken in the order they came online.
  since: number;
}

export class Presence {
  private readonly agents = new Map<string, OnlineAgent>();
  private readonly ttlMs: number;

  constructor(ttlSeconds: number) {
    this.ttlMs = ttlSeconds * 1000;
  }

  // A presence that holds these agents already, for a store that keeps them elsewhere.
  static restore(ttlSeconds: number, agents: OnlineAgent[]): Presence {
    const presence = new Presence(ttlSeconds);
    for (const agent of agents) presence.agents.set(agent.userId, { ...agent });
    return presence;
  }

  snapshot(): OnlineAgent[] {
    return [...this.agents.values()].map((agent) => ({ ...agent }));
  }

  heartbeat(userId: string, department: string, now: number): void {
    const known = this.agents.get(userId);
    this.agents.set(userId, { userId, department, lastSeen: now, lastRung: known?.lastRung ?? 0, since: known && known.department === department ? known.since : now });
  }

  remove(userId: string): void {
    this.agents.delete(userId);
  }

  purge(now: number): void {
    for (const [id, agent] of this.agents) if (now - agent.lastSeen > this.ttlMs) this.agents.delete(id);
  }

  online(department: string, now: number): OnlineAgent[] {
    this.purge(now);
    return [...this.agents.values()].filter((agent) => agent.department === department).sort((a, b) => a.lastRung - b.lastRung || a.since - b.since || a.userId.localeCompare(b.userId));
  }

  // Takes the agent who has waited longest and records that this agent was rung.
  pick(department: string, now: number): OnlineAgent | null {
    const first = this.online(department, now)[0];
    if (!first) return null;
    first.lastRung = now;
    return first;
  }
}
