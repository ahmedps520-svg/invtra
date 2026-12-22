import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" },
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]
    : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Native / heavy server-only packages stay out of the bundle.
  serverExternalPackages: ["@resvg/resvg-js", "sharp", "exceljs", "nodemailer"],
  outputFileTracingIncludes: {
    // Fonts used by the server-side invitation image renderer.
    "/**": ["./assets/fonts/**/*", "./assets/apple/**/*"],
  },
  experimental: {
    serverActions: { bodySizeLimit: "2mb" },
    // Uploads (photos ≤ 15 MB, music ≤ 12 MB) pass through proxy.ts, which buffers bodies.
    proxyClientMaxBodySize: "20mb",
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Files in /public are re-checked on every visit unless told otherwise. Artwork addresses carry
      // ?v=…, which changes with the file, so browsers can keep them; the rest have fixed names.
      {
        source: "/:dir(stationery|studio)/:path*",
        has: [{ type: "query", key: "v" }],
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      { source: "/fonts/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=2592000, stale-while-revalidate=31536000" }] },
      { source: "/:dir(brand|flags)/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=2592000" }] },
    ];
  },
};

export default nextConfig;
