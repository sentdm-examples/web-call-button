import { handle } from '@/src/next-handler';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = handle((app) => (req) => app.voiceToken(req));
