/** Sections a team member can be given. Mirrors PERMISSIONS in the API. */
export const PERMISSIONS = [
  { key: 'listings', label: 'Listings' },
  { key: 'reviews', label: 'Reviews and review reports' },
  { key: 'claims', label: 'Ownership claims' },
  { key: 'verifications', label: 'Verified checks' },
  { key: 'leads', label: 'Client briefs' },
  { key: 'payments', label: 'Payments and plan' },
  { key: 'users', label: 'Users' },
  { key: 'companies', label: 'Companies' },
  { key: 'blog', label: 'Blog' },
  { key: 'settings', label: 'Services, featured and site settings' },
  { key: 'analytics', label: 'Charts' },
  { key: 'reports', label: 'Reports and downloads' },
  { key: 'activity', label: 'Activity log' },
  { key: 'team', label: 'Team and permissions' },
] as const;

export type Permission = (typeof PERMISSIONS)[number]['key'];
export const ALL_PERMISSIONS = PERMISSIONS.map((item) => item.key) as Permission[];

export const ROLES: Record<string, { label: string; permissions: Permission[] }> = {
  admin: { label: 'Admin (everything except team)', permissions: ALL_PERMISSIONS.filter((key) => key !== 'team') },
  moderator: { label: 'Moderator', permissions: ['listings', 'reviews', 'claims', 'companies', 'activity'] },
  finance: { label: 'Finance', permissions: ['verifications', 'payments', 'reports', 'analytics', 'companies'] },
  editor: { label: 'Content editor', permissions: ['blog', 'settings'] },
  support: { label: 'Support', permissions: ['users', 'companies', 'leads', 'claims'] },
  custom: { label: 'Custom', permissions: [] },
};
