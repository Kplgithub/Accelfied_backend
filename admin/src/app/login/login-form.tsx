'use client';

import { useActionState } from 'react';
import { login, type ActionState } from '../actions';

const input =
  'mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-paper px-3.5 text-[15px] text-ink outline-none transition-colors focus:border-accent';

export function LoginForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(login, {});
  return (
    <form action={action} className="mt-6 space-y-4">
      {state.error && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger-tint px-3.5 py-2.5 text-sm font-medium text-danger">
          {state.error}
        </p>
      )}
      <label className="block text-sm font-medium text-ink">
        Email
        <input name="email" type="email" autoComplete="username" required defaultValue={state.email} key={state.email} className={input} />
      </label>
      <label className="block text-sm font-medium text-ink">
        Password
        <input name="password" type="password" autoComplete="current-password" required className={input} />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="h-11 w-full cursor-pointer rounded-full bg-brand font-medium text-white transition-colors hover:bg-brand-strong disabled:opacity-60"
      >
        {pending ? 'Checking…' : 'Log in'}
      </button>
    </form>
  );
}
