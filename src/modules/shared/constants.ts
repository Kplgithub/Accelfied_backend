/**
 * Value lists shared by companies, reviews and quote requests.
 * Amounts are in USD, the common currency for cross-border service work.
 */

export const TEAM_SIZES = ['1-9', '10-49', '50-249', '250-999', '1000-9999', '10000+'] as const;

export const HOURLY_RATES = ['<25', '25-49', '50-99', '100-149', '150-199', '200-300', '300+'] as const;

/** Minimum engagement a company accepts, stored as a number so it can be range-filtered. */
export const MIN_PROJECT_SIZES = [0, 1_000, 5_000, 10_000, 25_000, 50_000, 75_000, 100_000, 250_000] as const;

export const PROJECT_BUDGETS = [
  '<10000',
  '10000-49999',
  '50000-199999',
  '200000-999999',
  '1000000+',
] as const;

/** Upper bound of each budget band, used to match quote budgets to company minimums. */
export const BUDGET_UPPER_BOUND: Record<(typeof PROJECT_BUDGETS)[number], number> = {
  '<10000': 9_999,
  '10000-49999': 49_999,
  '50000-199999': 199_999,
  '200000-999999': 999_999,
  '1000000+': Number.MAX_SAFE_INTEGER,
};

export const TIMELINES = ['asap', '1-3-months', '3-6-months', '6-months-plus', 'flexible'] as const;

export const INDUSTRIES = [
  'Advertising & marketing',
  'Arts, entertainment & music',
  'Automotive',
  'Business services',
  'Consumer products',
  'Education',
  'Energy & natural resources',
  'Financial services',
  'Gaming',
  'Government',
  'Healthcare & medical',
  'Hospitality & leisure',
  'Information technology',
  'Legal',
  'Manufacturing',
  'Media',
  'Non-profit',
  'Real estate',
  'Retail',
  'Supply chain, logistics & transport',
  'Telecommunications',
  'Other',
] as const;

export type TeamSize = (typeof TEAM_SIZES)[number];
export type HourlyRate = (typeof HOURLY_RATES)[number];
export type ProjectBudget = (typeof PROJECT_BUDGETS)[number];
export type Timeline = (typeof TIMELINES)[number];
