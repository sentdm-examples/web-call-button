import { redirect } from 'next/navigation';
import { CallCard } from '@/components/CallCard';
import { PageHead } from '@/components/Layout';
import { Shell } from '@/components/Shell';
import { currentUser } from '@/src/page-session';
import { mockNote } from '@/components/MockNote';
import { getRuntime } from '@/src/runtime';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const user = await currentUser();
  if (!user) redirect('/sign-in');
  if (user.role === 'agent') redirect('/agent');
  const { app, config } = getRuntime();
  return (
    <Shell business={config.businessName} tag="Customer" note={mockNote(config.mode)} user={user}>
      <PageHead eyebrow="Call us" title={`How can we help, ${user.name.split(' ')[0]}?`} lede="Call a department from this page. An agent answers in the browser, or the team phone rings." />
      <CallCard departments={await app.departmentList()} voiceBaseUrl={config.voiceBaseUrl} registerTimeoutMs={config.registerTimeoutSeconds * 1000} />
    </Shell>
  );
}
