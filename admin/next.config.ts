import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The admin has its own lockfile inside the API repository.
  outputFileTracingRoot: __dirname,
  turbopack: {
    root: __dirname,
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
  // The admin panel is private: never indexed, never framed.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
