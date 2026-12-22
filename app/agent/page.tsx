import { redirect } from 'next/navigation';
import { AgentDesk } from '@/components/AgentDesk';
import { PageHead } from '@/components/Layout';
import { Shell } from '@/components/Shell';
import { currentUser } from '@/src/page-session';
import { mockNote } from '@/components/MockNote';
import { getRuntime } from '@/src/runtime';

export const dynamic = 'force-dynamic';

export default async function AgentPage() {
  const user = await currentUser();
  if (!user) redirect('/sign-in');
  if (user.role !== 'agent' || !user.department) redirect('/');
  const { config } = getRuntime();
  const department = config.departments.find((d) => d.id === user.department);
  return (
    <Shell business={config.businessName} tag="Agent desk" note={mockNote(config.mode)} user={user}>
      <PageHead eyebrow="Agent desk" title="Agent desk" lede="Answer calls for your department in this browser." />
      <AgentDesk department={user.department} label={department?.label ?? user.department} voiceBaseUrl={config.voiceBaseUrl} registerTimeoutMs={config.registerTimeoutSeconds * 1000} />
    </Shell>
  );
}
