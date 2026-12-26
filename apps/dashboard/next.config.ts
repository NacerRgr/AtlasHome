import { readFileSync, existsSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

const path = resolve(process.cwd(), '../../.env');
const local = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
const url = process.env.SUPABASE_URL ?? local.SUPABASE_URL;
const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? local.SUPABASE_PUBLISHABLE_KEY;
if (!url?.match(/^https:\/\/[a-z0-9]+\.supabase\.co$/) || !key?.startsWith('sb_publishable_')) {
  throw new Error('Configure SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in the root environment.');
}

// Only browser-safe configuration crosses this boundary.
export default {
  output: process.env.DASHBOARD_STANDALONE === '1' ? 'standalone' : undefined,
  turbopack: { root: resolve(process.cwd(), '..') },
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        { key: 'Content-Security-Policy', value: [
          "frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
          "img-src 'self' data: blob:", "font-src 'self' data:",
          "connect-src 'self' " + url + ' ' + url.replace('https:', 'wss:'),
        ].join('; ') },
      ] },
      { source: '/api/:path*', headers: [{ key:'Cache-Control', value:'private, no-store' }] },
    ];
  },
  env: { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key },
} satisfies NextConfig;
