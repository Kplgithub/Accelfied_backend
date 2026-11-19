import { z } from 'zod';

const slug = z.string().trim().toLowerCase().min(1).max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use a slug like web-development');

/** Most categories shown as tabs, and most companies pinned in one tab. */
export const MAX_CATEGORIES = 8;
export const MAX_PER_CATEGORY = 6;
export const MAX_LOGOS = 24;

const category = z.object({
  service: slug,
  /** Tab text; the service name is used when empty. */
  label: z.string().trim().max(40).default(''),
  /** Companies pinned in this tab, in order. Empty = the highest-ranked rated companies in that service. */
  companies: z.array(slug).max(MAX_PER_CATEGORY).default([]),
});

const logo = z.object({
  name: z.string().trim().min(1).max(80),
  imageUrl: z
    .string()
    .trim()
    .max(500)
    .refine((value) => /^https?:\/\//.test(value) || value.startsWith('/'), 'Upload the logo or use a full https:// address'),
  href: z
    .string()
    .trim()
    .max(300)
    .refine((value) => value === '' || /^https:\/\//.test(value), 'Use a full https:// address or leave it empty')
    .default(''),
});

/** What the admin chooses for the home page "Top rated by category" and "Trusted by" sections. */
export const homeShowcaseBody = z.object({
  topRated: z
    .object({
      enabled: z.boolean().default(true),
      heading: z.string().trim().max(90).default(''),
      categories: z.array(category).max(MAX_CATEGORIES).default([]),
    })
    .default({ enabled: true, heading: '', categories: [] }),
  clientLogos: z
    .object({
      enabled: z.boolean().default(true),
      heading: z.string().trim().max(90).default(''),
      logos: z.array(logo).max(MAX_LOGOS).default([]),
    })
    .default({ enabled: true, heading: '', logos: [] }),
});
export type HomeShowcaseSettings = z.infer<typeof homeShowcaseBody>;

export const logoUploadBody = z.object({
  contentType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  base64: z.string().min(1),
});
