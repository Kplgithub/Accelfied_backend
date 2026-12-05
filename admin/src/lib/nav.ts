import type { Permission } from './permissions';

export type IconName =
  | 'overview' | 'analytics' | 'listings' | 'reviews' | 'flag' | 'claims' | 'verified' | 'users' | 'companies' | 'briefs'
  | 'payments' | 'plan' | 'blog' | 'services' | 'featured' | 'settings' | 'team' | 'activity' | 'reports' | 'mail' | 'growth';

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  permission?: Permission;
  /** Key into the overview queue counts. */
  count?: 'companies' | 'reviews' | 'reports' | 'claims' | 'verifications' | 'leads';
}

export const NAV: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Dashboard',
    items: [
      { href: '/', label: 'Overview', icon: 'overview' },
      { href: '/analytics', label: 'Charts', icon: 'analytics', permission: 'analytics' },
      { href: '/journey', label: 'User journey', icon: 'analytics', permission: 'analytics' },
      { href: '/growth', label: 'Growth', icon: 'growth', permission: 'analytics' },
    ],
  },
  {
    title: 'Moderation',
    items: [
      { href: '/companies', label: 'Listings', icon: 'listings', permission: 'listings', count: 'companies' },
      { href: '/reviews', label: 'Reviews', icon: 'reviews', permission: 'reviews', count: 'reviews' },
      { href: '/review-reports', label: 'Review reports', icon: 'flag', permission: 'reviews', count: 'reports' },
      { href: '/claims', label: 'Ownership claims', icon: 'claims', permission: 'claims', count: 'claims' },
      { href: '/verifications', label: 'Verified checks', icon: 'verified', permission: 'verifications', count: 'verifications' },
    ],
  },
  {
    title: 'Directory',
    items: [
      { href: '/directory', label: 'All companies', icon: 'companies', permission: 'companies' },
      { href: '/company-import', label: 'Bulk import', icon: 'companies', permission: 'companies' },
      { href: '/invites', label: 'Company invites', icon: 'mail', permission: 'companies' },
      { href: '/personal-links', label: 'Personal links', icon: 'mail', permission: 'companies' },
      { href: '/users', label: 'Users', icon: 'users', permission: 'users' },
      { href: '/leads', label: 'Client briefs', icon: 'briefs', permission: 'leads', count: 'leads' },
      { href: '/messages', label: 'Contact messages', icon: 'mail', permission: 'leads' },
    ],
  },
  {
    title: 'Money',
    items: [
      { href: '/payments', label: 'Payments', icon: 'payments', permission: 'payments' },
      { href: '/plan', label: 'Plan and prices', icon: 'plan', permission: 'payments' },
    ],
  },
  {
    title: 'Content',
    items: [
      { href: '/blog', label: 'Blog', icon: 'blog', permission: 'blog' },
      { href: '/company-posts', label: 'Company blogs', icon: 'blog', permission: 'blog' },
      { href: '/blog-reads', label: 'Blog reads', icon: 'analytics', permission: 'blog' },
      { href: '/services', label: 'Services', icon: 'services', permission: 'settings' },
      { href: '/featured', label: 'Featured companies', icon: 'featured', permission: 'settings' },
      { href: '/home-page', label: 'Home page sections', icon: 'featured', permission: 'settings' },
      { href: '/settings', label: 'Site settings', icon: 'settings', permission: 'settings' },
    ],
  },
  {
    title: 'Admin',
    items: [
      { href: '/reports', label: 'Reports', icon: 'reports', permission: 'reports' },
      { href: '/team', label: 'Team', icon: 'team', permission: 'team' },
      { href: '/activity', label: 'Activity log', icon: 'activity', permission: 'activity' },
      { href: '/server-logs', label: 'Server logs', icon: 'activity', permission: 'team' },
    ],
  },
];
