// Voice identities. Sent allows letters, digits, `-` and `_` in an identity, up to 200 characters. Every identity this app mints
// is built here and parsed here, so the callback can tell a customer, an agent and a team address apart from the name alone.
//
//   c-<user>-<department>   a signed in customer, bound to the department's number when the token is minted
//   a-<user>                an agent of one department, bound to that department's number
//   team-<department>       the address a customer calls, which the callback turns into an agent or a fallback phone
//
// User ids hold lower case letters, digits and `_`. Department ids hold lower case letters and digits, so a `-` always splits.

export const USER_ID = /^[a-z0-9_]{1,32}$/;
export const DEPARTMENT_ID = /^[a-z][a-z0-9]{0,15}$/;

export const customerIdentity = (userId: string, department: string): string => `c-${userId}-${department}`;
export const agentIdentity = (userId: string): string => `a-${userId}`;
export const teamAddress = (department: string): string => `team-${department}`;

export function parseCustomer(identity: string): { userId: string; department: string } | null {
  const match = /^c-([a-z0-9_]{1,32})-([a-z][a-z0-9]{0,15})$/.exec(identity);
  return match ? { userId: match[1] as string, department: match[2] as string } : null;
}

export function parseAgent(identity: string): { userId: string } | null {
  const match = /^a-([a-z0-9_]{1,32})$/.exec(identity);
  return match ? { userId: match[1] as string } : null;
}

export function parseTeam(address: string): { department: string } | null {
  const match = /^team-([a-z][a-z0-9]{0,15})$/.exec(address);
  return match ? { department: match[1] as string } : null;
}
