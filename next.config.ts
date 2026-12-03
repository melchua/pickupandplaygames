import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      // Bananarchy Online (the banana-grabbing arcade game) is a self-contained static page in public/online.
      { source: "/online", destination: "/online/index.html" },
      // The Bananarchy card game, played online with friends, is a static app in public/play (no build step).
      { source: "/play", destination: "/play/index.html" },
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
