import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { accountRequest, adminGet, ApiError } from './api';
import { ALL_PERMISSIONS, type Permission } from './permissions';

export const ADMIN_COOKIE = 'af_admin';

export interface Admin {
  firstName: string;
  lastName: string;
  email: string;
  /** Owners come from ADMIN_EMAILS on the server and can do everything, including managing the team. */
  owner: boolean;
  role: string;
  permissions: Permission[];
}

/** Owners: emails in ADMIN_EMAILS (comma separated). */
export function isOwnerEmail(email: string): boolean {
  const allowed = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.trim().toLowerCase());
}

/** Team access for an email: owner, active team member, or none. */
export async function accessFor(email: string): Promise<Pick<Admin, 'owner' | 'role' | 'permissions'> | null> {
  if (isOwnerEmail(email)) return { owner: true, role: 'owner', permissions: ALL_PERMISSIONS };
  const { member } = await adminGet<{ member: { role: string; permissions: Permission[] } | null }>('/team/lookup', { email });
  return member ? { owner: false, role: member.role, permissions: member.permissions } : null;
}

/** The signed-in admin, or null. Account and team access are checked on every request. */
export const getAdmin = cache(async (): Promise<Admin | null> => {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!token) return null;
  try {
    const { user } = await accountRequest<{ user: { firstName: string; lastName: string; email: string } }>('/auth/me', { token });
    const access = await accessFor(user.email);
    return access ? { firstName: user.firstName, lastName: user.lastName, email: user.email, ...access } : null;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
});

export function can(admin: Admin, permission: Permission): boolean {
  return admin.owner || admin.permissions.includes(permission);
}

export async function requireAdmin(): Promise<Admin> {
  const admin = await getAdmin();
  if (!admin) redirect('/login');
  return admin;
}

/** For pages and actions of one section. People without it go back to the overview. */
export async function requirePermission(permission: Permission): Promise<Admin> {
  const admin = await requireAdmin();
  if (!can(admin, permission)) redirect('/?denied=1');
  return admin;
}
