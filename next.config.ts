import type { NextConfig } from "next";

// `npm run build:native` produces a static bundle in dist/ for the Capacitor Android app.
const native = process.env.CLIPNEST_NATIVE === "1";

const nextConfig: NextConfig = {
  experimental: {
    agentUpgrade: "security",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  ...(native
    ? { output: "export", distDir: "dist", images: { unoptimized: true } }
    : {
        cacheComponents: true,
        partialPrefetching: true,
        async headers() {
          return [{ source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] }];
        },
      }),
};

export default nextConfig;
