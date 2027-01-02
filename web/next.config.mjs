/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    externalDir: true
  },
  // @seferdesign/ui ships its JSX source: Next compiles it with the app.
  transpilePackages: ['@seferbiz/company', '@seferdesign/ui'],
  // Required so the dev server accepts requests proxied through nginx at biz.localhost.
  allowedDevOrigins: ['biz.localhost'],
  // Lets the iPhone and Mac app offer the saved web login (see docs/apple.md). Apple fetches this file without an
  // extension and wants JSON, not the generic download type Next would pick.
  async headers() {
    return [{
      source: '/.well-known/apple-app-site-association',
      headers: [{ key: 'Content-Type', value: 'application/json' }]
    }, {
      // The consent page must never be framed, or another site could trick someone into clicking Allow.
      source: '/oauth/:page(authorize|device)',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }
      ]
    }];
  }
};

export default nextConfig;
