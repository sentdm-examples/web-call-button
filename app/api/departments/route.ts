import { handle } from '@/src/next-handler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = handle((app) => (req) => app.departments(req));
