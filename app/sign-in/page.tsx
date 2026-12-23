import { redirect } from 'next/navigation';
import { PageHead, Section } from '@/components/Layout';
import { Shell } from '@/components/Shell';
import { SignInForm } from '@/components/SignInForm';
import { currentUser } from '@/src/page-session';
import { mockNote } from '@/components/MockNote';
import { getRuntime } from '@/src/runtime';

export const dynamic = 'force-dynamic';

export default async function SignInPage() {
  if (await currentUser()) redirect('/');
  const { config } = getRuntime();
  return (
    <Shell business={config.businessName} note={mockNote(config.mode, config.users.map((u) => u.id))}>
      <PageHead eyebrow="Sign in" title="Sign in to call or answer" lede="Customers call a department. Agents answer from the agent desk." />
      <Section id="sign-in" title="Your account">
        <SignInForm />
      </Section>
    </Shell>
  );
}
