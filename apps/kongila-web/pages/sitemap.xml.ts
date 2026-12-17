import type { GetServerSideProps } from 'next';

/**
 * The sitemap, served at /sitemap.xml.
 *
 * Lists the marketing pages we want indexed, so search engines do not have
 * to discover them by following links. The application routes are left out
 * deliberately: nobody should arrive at a password reset form from a search
 * result, and crawl budget spent there is budget not spent on a page that
 * could rank.
 *
 * Add a page here when you add one to the marketing site. A page missing
 * from this list still gets found eventually, but slowly.
 */
const PAGES = [
  '',
  '/about',
  '/how-it-works',
  '/solutions',
  '/solutions/direct-hire',
  '/solutions/talent-outsourcing',
  '/solutions/project-management',
  '/solutions/managed-service',
  '/platform/talent-matching',
  '/platform/compliance',
  '/platform/payroll',
  '/platform/security',
  '/platform/workforce-operations',
  '/platform/workforce-platform',
  '/enterprise',
  '/talent',
  '/get-started',
  '/join',
  '/legal/privacy',
  '/legal/data-protection',
  '/legal/cookies'
];

const SITE = 'https://kongila.com';

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  const lastmod = new Date().toISOString().split('T')[0];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PAGES.map(
  path => `  <url>
    <loc>${SITE}${path}</loc>
    <lastmod>${lastmod}</lastmod>
  </url>`
).join('\n')}
</urlset>`;

  res.setHeader('Content-Type', 'text/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
  res.write(xml);
  res.end();

  return { props: {} };
};

export default function Sitemap() {
  return null;
}
