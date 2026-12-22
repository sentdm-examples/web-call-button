import { handle } from '@/src/next-handler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = handle((app) => (req) => app.me(req));
export const POST = handle((app) => (req) => app.signIn(req));
export const DELETE = handle((app) => (req) => app.signOut(req));
