import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      // Bananarchy Online (the banana-grabbing arcade game) is a self-contained static page in public/online.
      { source: "/online", destination: "/online/index.html" },
      // The Bananarchy card game, played online with friends, is a static app in public/play (no build step).
      { source: "/play", destination: "/play/index.html" },
      // Card rules editor for the online game (drafts are saved in the browser; see public/play/admin.js).
      { source: "/play/admin", destination: "/play/admin.html" },
    ];
  },
  async headers() {
    return [
      // Card art and the vendored PeerJS rarely change, so let browsers keep them for a week instead of
      // re-checking every image on every visit (Vercel's default for public/ files).
      {
        source: "/play/(cards|vendor)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }],
      },
    ];
  },
  async redirects() {
    return [
      // Printed rulebook QR codes point here. Do not remove.
      {
        source: "/rules-qr",
        destination: "/how-to-play?utm_source=rulebook&utm_medium=qr",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
