import type { Review } from './review.model.js';

export interface ReviewDto {
  id: string;
  verified: boolean;
  reviewer: {
    name: string | null;
    jobTitle: string;
    companyName: string | null;
    industry: string;
    companySize: string;
    location: string;
  };
  project: {
    title: string;
    serviceSlug: string;
    serviceName: string;
    budget: string;
    startedOn: string;
    endedOn: string | null;
    ongoing: boolean;
  };
  ratings: Review['ratings'];
  content: Review['content'];
  publishedAt: string | null;
}

export const PUBLIC_PROJECTION = { 'reviewer.email': 0, ipHash: 0, moderationNote: 0 } as const;

export function toReviewDto(review: Review): ReviewDto {
  const anonymous = review.reviewer.anonymous;
  return {
    id: review._id.toString(),
    verified: review.verified,
    reviewer: {
      name: anonymous ? null : review.reviewer.name,
      jobTitle: review.reviewer.jobTitle,
      companyName: anonymous ? null : review.reviewer.companyName,
      industry: review.reviewer.industry,
      companySize: review.reviewer.companySize,
      location: review.reviewer.location,
    },
    project: {
      title: review.project.title,
      serviceSlug: review.project.serviceSlug,
      serviceName: review.project.serviceName,
      budget: review.project.budget,
      startedOn: review.project.startedOn.toISOString(),
      endedOn: review.project.endedOn?.toISOString() ?? null,
      ongoing: review.project.ongoing,
    },
    ratings: review.ratings,
    content: review.content,
    publishedAt: review.publishedAt?.toISOString() ?? null,
  };
}
