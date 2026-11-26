/**
 * Starting service taxonomy. Admins can add or retire services later;
 * the seed script only upserts, so it never removes admin changes.
 */
export interface TaxonomyGroup {
  slug: string;
  name: string;
  services: Array<{ slug: string; name: string; description: string; popular?: boolean }>;
}

export const TAXONOMY: TaxonomyGroup[] = [
  {
    slug: 'development',
    name: 'Development',
    services: [
      { slug: 'custom-software-development', name: 'Custom Software Development', description: 'Bespoke software built around how your business works.', popular: true },
      { slug: 'mobile-app-development', name: 'Mobile App Development', description: 'Native and cross-platform apps for iOS and Android.', popular: true },
      { slug: 'web-development', name: 'Web Development', description: 'Websites, portals and web applications.', popular: true },
      { slug: 'ecommerce-development', name: 'Ecommerce Development', description: 'Online stores, marketplaces and checkout flows.' },
      { slug: 'software-testing', name: 'Software Testing', description: 'Manual and automated QA for releases you can trust.' },
      { slug: 'machine-learning', name: 'Machine Learning', description: 'Models, data pipelines and intelligent product features.' },
      { slug: 'blockchain-development', name: 'Blockchain Development', description: 'Smart contracts, wallets and distributed ledgers.' },
      { slug: 'game-development', name: 'Game Development', description: 'Mobile, PC and console games.' },
      { slug: 'iot-development', name: 'IoT Development', description: 'Connected devices, firmware and telemetry platforms.' },
      { slug: 'ar-vr-development', name: 'AR/VR Development', description: 'Immersive experiences for headsets and phones.' },
    ],
  },
  {
    slug: 'design-production',
    name: 'Design & Production',
    services: [
      { slug: 'ux-ui-design', name: 'UX/UI Design', description: 'Research, interaction design and interfaces people enjoy.', popular: true },
      { slug: 'web-design', name: 'Web Design', description: 'Visual design for websites and landing pages.' },
      { slug: 'branding', name: 'Branding', description: 'Brand strategy, naming and visual identity.' },
      { slug: 'graphic-design', name: 'Graphic Design', description: 'Print, packaging and digital graphics.' },
      { slug: 'logo-design', name: 'Logo Design', description: 'Marks and wordmarks that last.' },
      { slug: 'product-design', name: 'Product Design', description: 'Industrial and digital product design.' },
      { slug: 'video-production', name: 'Video Production', description: 'Brand films, ads, explainers and animation.' },
    ],
  },
  {
    slug: 'marketing',
    name: 'Marketing',
    services: [
      { slug: 'digital-marketing', name: 'Digital Marketing', description: 'Full-funnel online growth programmes.', popular: true },
      { slug: 'seo', name: 'Search Engine Optimization', description: 'Organic search visibility and technical SEO.', popular: true },
      { slug: 'social-media-marketing', name: 'Social Media Marketing', description: 'Organic and paid social campaigns.' },
      { slug: 'content-marketing', name: 'Content Marketing', description: 'Editorial, thought leadership and content strategy.' },
      { slug: 'email-marketing', name: 'Email Marketing', description: 'Lifecycle, newsletters and automation.' },
      { slug: 'ppc', name: 'Pay Per Click', description: 'Search and display campaigns that pay back.' },
      { slug: 'public-relations', name: 'Public Relations', description: 'Media relations and reputation.' },
      { slug: 'marketing-strategy', name: 'Marketing Strategy', description: 'Positioning, go-to-market and planning.' },
    ],
  },
  {
    slug: 'advertising',
    name: 'Advertising',
    services: [
      { slug: 'advertising', name: 'Advertising', description: 'Creative and campaign agencies.' },
      { slug: 'media-planning-buying', name: 'Media Planning & Buying', description: 'Channel planning and media purchase.' },
      { slug: 'outdoor-advertising', name: 'Outdoor Advertising', description: 'Billboards, transit and out-of-home.' },
      { slug: 'creative-agencies', name: 'Creative Agencies', description: 'Concepts, campaigns and storytelling.' },
    ],
  },
  {
    slug: 'business-services',
    name: 'Business Services',
    services: [
      { slug: 'bpo', name: 'Business Process Outsourcing', description: 'Back-office and operations support.' },
      { slug: 'call-centers', name: 'Call Centers', description: 'Inbound and outbound customer support.' },
      { slug: 'accounting', name: 'Accounting', description: 'Bookkeeping, tax and financial reporting.' },
      { slug: 'consulting', name: 'Consulting', description: 'Management and operations consulting.' },
      { slug: 'staffing', name: 'Staffing & Recruitment', description: 'Hiring support and talent sourcing.' },
      { slug: 'translation', name: 'Translation', description: 'Localization and translation services.' },
      { slug: 'legal', name: 'Legal Services', description: 'Corporate, IP and contract counsel.' },
      { slug: 'real-estate-services', name: 'Real Estate Services', description: 'Property consulting, brokerage, development and management.' },
      { slug: 'other-services', name: 'Other Services', description: 'Specialized business and professional services.' },
    ],
  },
  {
    slug: 'it-services',
    name: 'IT Services',
    services: [
      { slug: 'it-managed-services', name: 'IT Managed Services', description: 'Monitoring, support and infrastructure care.', popular: true },
      { slug: 'cybersecurity', name: 'Cybersecurity', description: 'Audits, penetration testing and security operations.', popular: true },
      { slug: 'cloud-consulting', name: 'Cloud Consulting', description: 'Migration, architecture and cost control.' },
      { slug: 'it-staff-augmentation', name: 'IT Staff Augmentation', description: 'Dedicated engineers who join your team.' },
      { slug: 'it-strategy-consulting', name: 'IT Strategy Consulting', description: 'Technology roadmaps and vendor selection.' },
      { slug: 'data-analytics', name: 'Data Analytics', description: 'Dashboards, warehousing and business intelligence.' },
    ],
  },
];
