// The last routing decisions, newest first, for the agent desk. It holds no phone number and no name.

export interface ActivityEntry {
  at: number;
  callId: string;
  department: string;
  direction: 'inbound' | 'outbound';
  outcome: 'agent' | 'fallback' | 'rejected';
  detail: string;
}

export class ActivityLog {
  private entries: ActivityEntry[] = [];

  constructor(private readonly limit = 50) {}

  record(entry: ActivityEntry): void {
    this.entries = [entry, ...this.entries.filter((e) => e.callId !== entry.callId)].slice(0, this.limit);
  }

  list(department?: string): ActivityEntry[] {
    return department ? this.entries.filter((e) => e.department === department) : [...this.entries];
  }
}
