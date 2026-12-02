/** @type {import('next').NextConfig} */

// ── Security headers ────────────────────────────────────────────────────────
//
// Nothing was set before, so either portal could be framed by another site
// (clickjacking an "Approve" or "Send invoice" button), files could be
// content-sniffed, and full URLs leaked in the Referer header.
//
// The content security policy is in two parts:
//
// - Enforced: the directives that cannot break a page that works today.
//   No framing by other sites, no <base> hijacking, no plugins, forms post
//   only to this origin.
// - Report-only: the full policy. The browser logs anything that would have
//   been blocked to the console and blocks nothing. Once a week of normal
//   use shows no violations, move it to the enforced header. Until then a
//   policy that silently blanks a screen is worse than none.

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
let supabaseOrigin = 'https://*.supabase.co';
let supabaseSocket = 'wss://*.supabase.co';
try {
  if (supabaseUrl) {
    const { host } = new URL(supabaseUrl);
    supabaseOrigin = `https://${host}`;
    supabaseSocket = `wss://${host}`;
  }
} catch { /* keep the wildcard */ }

const isDev = process.env.NODE_ENV !== 'production';

const enforcedCsp = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'"
].join('; ');

const fullCsp = [
  "default-src 'self'",
  // Next's development server evaluates code; production does not.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  // Avatars and stock imagery come from several hosts; images cannot run code.
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  `connect-src 'self' ${supabaseOrigin} ${supabaseSocket}`,
  // Invoice and contract previews are blob: URLs; signed files are Supabase.
  `frame-src 'self' blob: ${supabaseOrigin}`,
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'"
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: enforcedCsp },
  { key: 'Content-Security-Policy-Report-Only', value: fullCsp },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
  // Only meaningful over HTTPS, and harmful to set on localhost. Six months,
  // without includeSubDomains, so another subdomain still on plain HTTP is
  // not locked out.
  ...(isDev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=15552000' }])
];

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: [
    "@kongila/shared-types",
    "@kongila/database",
    "@kongila/auth",
    "@kongila/workflows",
    "@kongila/matching-engine",
    "@kongila/contracts",
    "@kongila/notifications",
    "@kongila/analytics",
    "@kongila/utils",
    "@kongila/ui"
  ],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  }
};

module.exports = nextConfig;
