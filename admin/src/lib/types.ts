export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export type CompanyRef = { slug: string; name: string; website?: string } | null;

export interface Location {
  city: string;
  region?: string;
  country: string;
  countryCode: string;
}

export interface AdminCompany {
  _id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  website: string;
  foundedYear?: number;
  teamSize: string;
  hourlyRate: string;
  minProjectSize: number;
  headquarters: Location;
  services: Array<{ slug: string; name: string; percent: number }>;
  industries: string[];
  contact: { email: string; phone?: string };
  applicant: { name: string; email: string; jobTitle?: string };
  status: 'pending' | 'published' | 'rejected' | 'suspended';
  verified: boolean;
  rating: { average: number; count: number };
  createdAt: string;
}

export interface AdminReview {
  _id: string;
  company: CompanyRef;
  reviewer: { name: string; email: string; jobTitle: string; companyName: string; industry?: string; location?: string; anonymous?: boolean };
  project: { title: string; serviceSlug: string; budget: string; startedOn?: string; endedOn?: string };
  ratings: { overall: number; quality: number; schedule: number; cost: number; willingToRefer: number };
  content: { background: string; challenge: string; solution: string; results: string };
  /** The company invited this reviewer by email from its dashboard. */
  invited?: boolean;
  status: 'pending' | 'published' | 'rejected';
  verified?: boolean;
  createdAt: string;
}

export interface AdminClaim {
  _id: string;
  company: CompanyRef;
  fullName: string;
  workEmail: string;
  jobTitle: string;
  phone?: string;
  message?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
  createdAt: string;
}

export interface AdminVerification {
  _id: string;
  company: CompanyRef;
  subscriptionStatus: string | null;
  legalName: string;
  gstin?: string;
  registrationNumber?: string;
  pan: string;
  address: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
  submittedAt: string;
  decidedAt?: string | null;
}

export interface AdminLead {
  _id: string;
  company: CompanyRef;
  serviceSlug: string;
  budget: string;
  timeline: string;
  description: string;
  preferredLocation?: string;
  contact: { name: string; email: string; phone?: string; companyName?: string };
  status: string;
  createdAt: string;
}

/** One client brief, however many companies it was sent to. */
export interface AdminLeadGroup {
  id: string;
  serviceSlug: string;
  serviceName: string;
  budget: string;
  timeline: string;
  description: string;
  preferredLocation: string;
  contact: { name: string; email: string; phone: string; companyName: string };
  status: string;
  firstSentAt: string;
  lastSentAt: string;
  sentTo: Array<{ leadId: string; company: { slug: string; name: string } | null; removed: boolean; sentAt: string }>;
}

/** One client and their briefs, for the Client briefs page. */
export interface AdminLeadClient {
  email: string;
  name: string;
  companyName: string;
  phone: string;
  lastSentAt: string;
  briefCount: number;
  briefs: AdminLeadGroup[];
}

export interface AdminPayment {
  _id: string;
  company: CompanyRef;
  number: string;
  total: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  billedTo: { name: string; gstin?: string };
  razorpayPaymentId: string;
  /** Invoices from before dollar prices have none and are in rupees. */
  currency?: string;
  paidAt: string;
}

export interface Overview {
  queues: { companies: number; reviews: number; claims: number; verifications: number; leads: number; reports: number };
  totals: { publishedCompanies: number; verifiedCompanies: number; publishedReviews: number; users: number; payingCompanies: number };
  revenue: { monthTotal: number; monthTaxable: number; monthInvoices: number; allTimeTotal: number };
  revenueInr: { monthTotal: number; monthTaxable: number; monthInvoices: number; allTimeTotal: number };
}

export interface Analytics {
  days: number;
  grain: 'day' | 'month';
  from: string;
  series: Array<{ key: 'users' | 'companies' | 'reviews' | 'leads' | 'revenue' | 'revenue-inr'; label: string; unit: 'count' | 'cents'; currency?: 'USD' | 'INR'; points: Array<{ bucket: string; value: number }>; total: number }>;
  breakdowns: Record<'leadServices' | 'countries' | 'ratings' | 'accountTypes', Array<{ label: string; value: number }>>;
}

export interface AdminUser {
  _id: string;
  email: string;
  firstName: string;
  lastName: string;
  accountType: 'client' | 'provider';
  status: 'active' | 'suspended';
  /** "email", "google", "linkedin". */
  signIn: string[];
  lastLoginAt: string | null;
  emailVerified: boolean;
  createdAt: string;
}

type Named = { company: { name: string } | string | null };

export interface UserDetail {
  user: AdminUser;
  company: { _id: string; slug: string; name: string; status: string; verified: boolean } | null;
  reviews: Array<Named & { _id: string; project: { title: string }; status: string; ratings: { overall: number }; createdAt: string }>;
  leads: Array<Named & { _id: string; serviceName: string; status: string; budget: string; createdAt: string }>;
  claims: Array<Named & { _id: string; status: string; workEmail: string; createdAt: string }>;
  activeSessions: number;
}

export interface CompanyRow {
  _id: string;
  name: string;
  slug: string;
  status: AdminCompany['status'];
  verified: boolean;
  headquarters: Location;
  rating: { average: number; count: number };
  website: string;
  teamSize: string;
  applicant?: { email: string };
  createdAt: string;
}

export interface AuditEntry {
  _id: string;
  actor: string;
  method: string;
  route: string;
  targetId: string;
  /** Missing on older entries and on changes with nothing short to record. */
  detail?: Record<string, unknown>;
  statusCode: number;
  at: string;
}

export interface CompanyDetail {
  company: AdminCompany & { ownerId?: string; logoUrl?: string; portfolio?: unknown[]; updatedAt: string };
  owner: { _id: string; email: string; firstName: string; lastName: string; status: string; createdAt: string } | null;
  reviews: Array<{ _id: string; reviewer: { name: string; companyName: string }; project: { title: string }; ratings: { overall: number }; status: string; createdAt: string }>;
  leadCount: number;
  leads: Array<{ _id: string; serviceName: string; budget: string; status: string; contact: { name: string; email: string }; createdAt: string }>;
  subscription: { status: string; currentEnd?: string | null; cancelAtCycleEnd?: boolean; createdAt: string } | null;
  invoices: AdminPayment[];
  verification: Omit<AdminVerification, 'company' | 'subscriptionStatus'> | null;
  claims: Array<{ _id: string; fullName: string; workEmail: string; status: string; createdAt: string }>;
  posts: Array<{ _id: string; slug: string; title: string; kind: string; status: string; publishedAt?: string | null }>;
  activity: AuditEntry[];
}

export interface TeamMember {
  _id: string;
  email: string;
  name: string;
  role: string;
  permissions: string[];
  status: 'active' | 'disabled';
  addedBy: string;
  lastActiveAt?: string | null;
  createdAt: string;
}

export type PostKind = 'article' | 'company-feature' | 'interview';

export interface BlogPostAdmin {
  _id: string;
  slug: string;
  title: string;
  excerpt: string;
  body?: string;
  coverUrl: string;
  kind: PostKind;
  company: { slug: string; name: string } | null;
  interviewee: { name: string; role: string };
  tags: string[];
  authorName: string;
  seoTitle: string;
  seoDescription: string;
  status: 'draft' | 'published';
  publishedAt?: string | null;
  readMinutes: number;
  updatedBy: string;
  updatedAt: string;
}

export interface Category {
  slug: string;
  name: string;
  group: string;
  groupSlug: string;
  description: string;
  popular: boolean;
  order: number;
  active: boolean;
}

export interface FeaturedCompany {
  _id: string;
  name: string;
  slug: string;
  status: string;
  verified: boolean;
}

export interface SiteSettings {
  announcement: { active: boolean; text: string; linkLabel: string; href: string };
  contact: { email: string; phone: string; address: string };
  legal: { companyName: string; grievanceOfficer: string; grievanceEmail: string; jurisdictionCity: string; updatedOn: string };
  seo: Record<'home' | 'services' | 'agencies' | 'blog' | 'getVerified', { title: string; description: string }>;
}

export interface BillingSettings {
  enabled: boolean;
  mode: 'live' | 'test' | 'off';
  keyId: string;
  webhookConfigured: boolean;
  planId: string;
  plan: { name: string; taxable: number; gst: number; total: number; gstRate: number };
  plans: Array<{
    key: 'verified-monthly' | 'verified-yearly' | 'sponsor-monthly';
    product: 'verified' | 'sponsor';
    interval: 'monthly' | 'yearly';
    name: string;
    taxable: number;
    gst: number;
    total: number;
    gstRate: number;
    currency: 'USD' | 'INR';
    planId: string;
  }>;
  /** Every item in both currencies, GST included, in cents and paise. */
  prices: Record<PriceItem, Record<'USD' | 'INR', number>>;
  /** Newest first. */
  priceChanges: Array<{ at: string; by: string; item: PriceItem; currency: 'USD' | 'INR'; from: number; to: number }>;
  seller: { legalName: string; gstin: string; address: string };
}

export type PriceItem = 'verified-monthly' | 'verified-yearly' | 'sponsor-monthly' | 'company-post';

export interface ActiveSponsorship {
  pageKey: string;
  pageLabel: string;
  company: { slug: string; name: string } | null;
  status: string;
  currentEnd: string | null;
  cancelAtCycleEnd: boolean;
  since: string;
}

export interface ReviewReportItem {
  _id: string;
  reporterEmail: string;
  byCompanyOwner: boolean;
  reason: 'not-a-client' | 'wrong-company' | 'offensive' | 'private-information' | 'other';
  details: string;
  status: 'open' | 'upheld' | 'dismissed';
  reviewNote: string;
  createdAt: string;
  company: { name: string; slug: string } | null;
  review: Pick<AdminReview, 'reviewer' | 'project' | 'ratings' | 'content' | 'status' | 'createdAt'> | null;
}

export interface ExportPage {
  title: string;
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, string | number | boolean | null>>;
  next: string | null;
}

export interface ContactMessage {
  _id: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  topic: 'general' | 'reviews' | 'listing' | 'verified' | 'billing' | 'partnership' | 'press' | 'other';
  message: string;
  status: 'new' | 'done';
  createdAt: string;
}

// ---- Payments page ----

export type PaymentRange = 'today' | '7d' | 'month' | 'all';
export type PaymentPlanRow = 'verified-monthly' | 'verified-yearly' | 'sponsor-monthly' | 'blog-post';
export type PaymentListFilter = 'all' | 'paid' | 'failed' | 'open';

export type PaymentRegion = 'all' | 'in' | 'abroad';
export type PaymentMethod = 'upi-autopay' | 'upi' | 'card' | 'netbanking' | 'other' | 'unknown';
type ByCurrency = { USD: number; INR: number };

export interface PaymentSummary {
  range: PaymentRange;
  region: PaymentRegion;
  from: string | null;
  to: string;
  /** `total` is dollars, `inr` rupees: never added together. */
  revenue: { total: number; previous: number | null; inr: number; previousInr: number | null; payments: ByCurrency };
  paid: { payments: number; companies: number };
  notPaid: number;
  failed: number;
  remindersActive: number;
  plans: Array<{
    key: PaymentPlanRow;
    price: number;
    prices: ByCurrency;
    revenue: number;
    revenueBy: ByCurrency;
    payments: number;
    paymentsBy: ByCurrency;
    companies: number;
    activeNow: number;
  }>;
  /** `country` is an ISO code, or '' for payments made before countries were noted. */
  byCountry: Array<{ country: string; payments: number; companies: number; totals: ByCurrency }>;
  byMethod: Array<{ method: PaymentMethod; payments: number; international: number; totals: ByCurrency }>;
  funnel: { pressed: number; failedOnce: number; closed: number; paid: number };
  counts: Record<PaymentListFilter, number>;
}

export interface PaymentReminder {
  status: string;
  sendCount: number;
  nextSendAt: string | null;
  lastSentAt: string | null;
}

export interface PaymentAttemptRow {
  _id: string;
  ref: string;
  product: 'verified' | 'sponsor' | 'blog-post';
  interval?: 'monthly' | 'yearly';
  label: string;
  amount: number;
  currency: string;
  country?: string | null;
  method?: PaymentMethod | null;
  international?: boolean;
  status: 'started' | 'closed' | 'failed' | 'paid';
  opens: number;
  failures: number;
  lastError: string;
  paidCount: number;
  paidTotal: number;
  startedAt: string;
  paidAt?: string | null;
  lastEventAt: string;
  company: { slug: string; name: string } | null;
  user: { email: string; name: string } | null;
  reminder: PaymentReminder | null;
}

export interface PaymentAttemptDetail extends PaymentAttemptRow {
  events: Array<{ type: 'opened' | 'closed' | 'failed' | 'paid' | 'reminder' | 'status'; at: string; detail?: string; amount?: number; paymentId?: string }>;
  invoices: Array<{ _id: string; number: string; razorpayPaymentId: string; total: number; currency?: string; paidAt: string }>;
}

/** An approved Verified check, with the admin who approved it (from the activity log). */
export interface ApprovedCheck extends Omit<AdminVerification, 'company' | 'status'> {
  status: 'approved';
  company: { slug: string; name: string; website: string; city: string; region: string } | null;
  badgeLive: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
}

/** A live listing with the admin who put it live. Both null: it went live without an admin approval. */
export interface ApprovedListing extends AdminCompany {
  approvedBy: string | null;
  approvedAt: string | null;
}

/** One company on the All companies page: where it came from and each step after that. */
export interface CompanyJourney {
  _id: string;
  name: string;
  slug: string;
  status: string;
  badge: boolean;
  source: 'invite' | 'personal' | 'direct' | 'import' | 'team';
  companyCreatedAt?: string | null;
  link?: { sentAt?: string | null; sentBy?: string; emails?: number; openedAt?: string | null; opens?: number; ref?: string; prepared?: boolean; importedAt?: string | null; importedBy?: string };
  accountAt?: string | null;
  listing?: { approvedAt?: string | null; approvedBy?: string | null; direct?: boolean };
  check?: { status?: string; submittedAt?: string | null; decidedAt?: string | null; approvedBy?: string | null };
  approvers: string[];
}
