import type { Company } from './company.model.js';

/** Public shape of a company. Contact and applicant details are never exposed. */
export interface CompanySummaryDto {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  logoUrl: string;
  website: string;
  verified: boolean;
  /** Verified, with a long record of strong reviews. See PREMIER below. */
  premier: boolean;
  teamSize: string;
  hourlyRate: string;
  minProjectSize: number;
  headquarters: Company['headquarters'];
  locationCount: number;
  services: Array<{ slug: string; name: string; percent: number }>;
  rating: { average: number; count: number };
}

export interface CompanyProfileDto extends Omit<CompanySummaryDto, 'rating'> {
  description: string;
  foundedYear: number | null;
  locations: Company['locations'];
  industries: string[];
  clients: string[];
  portfolio: Array<{ id: string; title: string; description: string; imageUrl: string; url: string; serviceSlug: string }>;
  team: Array<{ id: string; name: string; role: string; photoUrl: string; linkedinUrl: string }>;
  socials: { linkedin: string; facebook: string; instagram: string; x: string; youtube: string };
  rating: Company['rating'];
  publishedAt: string | null;
  /** True when someone manages this listing, so the profile can hide "Is this your company?". */
  claimed: boolean;
}

export const SUMMARY_PROJECTION = {
  slug: 1,
  name: 1,
  tagline: 1,
  logoUrl: 1,
  website: 1,
  verified: 1,
  teamSize: 1,
  hourlyRate: 1,
  minProjectSize: 1,
  headquarters: 1,
  locations: 1,
  services: 1,
  'rating.average': 1,
  'rating.count': 1,
} as const;

const round1 = (value: number) => Math.round(value * 10) / 10;

/** Premier Verified: a Verified company with at least this many published reviews and this average. */
export const PREMIER = { minReviews: 10, minRating: 4.5 } as const;

export function isPremier(company: Pick<Company, 'verified' | 'rating'>): boolean {
  return company.verified && (company.rating?.count ?? 0) >= PREMIER.minReviews && round1(company.rating?.average ?? 0) >= PREMIER.minRating;
}

export function toSummary(company: Company): CompanySummaryDto {
  return {
    id: company._id.toString(),
    slug: company.slug,
    name: company.name,
    tagline: company.tagline,
    logoUrl: company.logoUrl,
    website: company.website,
    verified: company.verified,
    premier: isPremier(company),
    teamSize: company.teamSize,
    hourlyRate: company.hourlyRate,
    minProjectSize: company.minProjectSize,
    headquarters: company.headquarters,
    locationCount: company.locations.length,
    services: company.services.map(({ slug, name, percent }) => ({ slug, name, percent })),
    rating: { average: round1(company.rating?.average ?? 0), count: company.rating?.count ?? 0 },
  };
}

export function toProfile(company: Company): CompanyProfileDto {
  const rating = company.rating;
  return {
    ...toSummary(company),
    description: company.description,
    foundedYear: company.foundedYear ?? null,
    locations: company.locations,
    industries: company.industries,
    clients: company.clients,
    portfolio: company.portfolio.map((item) => ({
      id: item._id.toString(),
      title: item.title,
      description: item.description,
      imageUrl: item.imageUrl,
      url: item.url,
      serviceSlug: item.serviceSlug,
    })),
    team: (company.team ?? []).map((member) => ({
      id: member._id.toString(),
      name: member.name,
      role: member.role,
      photoUrl: member.photoUrl,
      linkedinUrl: member.linkedinUrl,
    })),
    socials: {
      linkedin: company.socials?.linkedin ?? '',
      facebook: company.socials?.facebook ?? '',
      instagram: company.socials?.instagram ?? '',
      x: company.socials?.x ?? '',
      youtube: company.socials?.youtube ?? '',
    },
    rating: {
      ...rating,
      average: round1(rating.average),
      quality: round1(rating.quality),
      schedule: round1(rating.schedule),
      cost: round1(rating.cost),
      willingToRefer: round1(rating.willingToRefer),
    },
    publishedAt: company.publishedAt?.toISOString() ?? null,
    claimed: Boolean(company.ownerId),
  };
}
