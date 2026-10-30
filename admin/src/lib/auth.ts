import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { accountRequest, ApiError } from './api';

export const ADMIN_COOKIE = 'af_admin';

export interface Admin {
  firstName: string;
  lastName: string;
  email: string;
}

/** Emails allowed into the panel, from ADMIN_EMAILS (comma separated). Empty means nobody. */
export function isAdminEmail(email: string): boolean {
  const allowed = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.trim().toLowerCase());
}

/** The signed-in admin, or null. Checked against the API and the allow list on every request. */
export const getAdmin = cache(async (): Promise<Admin | null> => {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!token) return null;
  try {
    const { user } = await accountRequest<{ user: Admin }>('/auth/me', { token });
    return isAdminEmail(user.email) ? user : null;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
});

export async function requireAdmin(): Promise<Admin> {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  return admin;
}
