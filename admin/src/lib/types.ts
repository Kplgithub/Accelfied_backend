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
  paidAt: string;
}

export interface Overview {
  queues: { companies: number; reviews: number; claims: number; verifications: number; leads: number };
  totals: { publishedCompanies: number; verifiedCompanies: number; publishedReviews: number; users: number; payingCompanies: number };
  revenue: { monthTotal: number; monthTaxable: number; monthInvoices: number; allTimeTotal: number };
}
