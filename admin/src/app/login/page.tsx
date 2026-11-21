import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Logo } from '@/components/logo';
import { getAdmin } from '@/lib/auth';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Log in' };

export default async function LoginPage() {
  if (await getAdmin()) redirect('/');
  return (
    <main className="grid min-h-dvh place-items-center bg-night bg-[radial-gradient(45%_50%_at_85%_0%,rgb(199_54_47/0.35),transparent_70%),radial-gradient(50%_55%_at_10%_100%,rgb(27_116_153/0.45),transparent_70%)] px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Logo />
        </div>
        <div className="rounded-[var(--radius-card)] bg-surface p-7 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.55)]">
          <h1 className="font-display text-2xl font-medium text-ink">Admin log in</h1>
          <p className="mt-1 text-sm text-ink-soft">Log in with your Accelfied account. Only admin emails can open this panel.</p>
          <LoginForm />
        </div>
      </div>
    </main>
  );
}
