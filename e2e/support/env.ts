// The ports of the offline demo the suite starts. They are fixed so a person can open the same address while a test runs.
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3210);
export const MOCK_PORT = Number(process.env.E2E_MOCK_PORT ?? 4210);
export const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
export const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
export const PASSPHRASE = 'demo-passphrase';

// E2E_TIMEOUT_FACTOR multiplies every timeout of the suite, for a machine that is busy with other work. CI leaves it at 1.
export const FACTOR = Number(process.env.E2E_TIMEOUT_FACTOR ?? 1);
// The options of an assertion that is allowed `ms` milliseconds.
export const within = (ms: number) => ({ timeout: ms * FACTOR });

// The accounts of the demo. There are no others, so tests that change shared state (presence, phone behaviors) run in the exclusive project.
export const CUSTOMERS = ['maya', 'omar'] as const;
export const AGENTS = ['sam', 'dana', 'theo'] as const;
export const USERS = [...CUSTOMERS, ...AGENTS] as const;
export type UserId = (typeof USERS)[number];
export type CustomerId = (typeof CUSTOMERS)[number];
export type AgentId = (typeof AGENTS)[number];

export const DISPLAY: Record<UserId, string> = { maya: 'Maya Lindqvist', omar: 'Omar Haddad', sam: 'Sam Whitaker', dana: 'Dana Okafor', theo: 'Theo Brandt' };

export type DepartmentId = 'sales' | 'support' | 'billing';
export interface DepartmentInfo {
  id: DepartmentId;
  label: string;
  number: string;
  fallbackPhone: string | null;
  agent: AgentId;
}

// The departments of the demo (scripts/demo-data.ts). The numbers are fictional.
export const DEPARTMENTS: Record<DepartmentId, DepartmentInfo> = {
  sales: { id: 'sales', label: 'Sales', number: '+12125550110', fallbackPhone: '+12125550111', agent: 'sam' },
  support: { id: 'support', label: 'Support', number: '+12125550120', fallbackPhone: '+12125550121', agent: 'dana' },
  billing: { id: 'billing', label: 'Billing', number: '+12125550130', fallbackPhone: null, agent: 'theo' },
};

// The saved sessions of a run. They are signed with the secret of the app that run started, so each app port has its own folder and two runs on one machine
// (for example Chrome and Firefox against two demos) do not overwrite each other's cookies.
export const authFile = (user: UserId) => new URL(`../.auth/${APP_PORT}/${user}.json`, import.meta.url).pathname;
