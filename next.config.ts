import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The online game is a static app in public/play (no build step); serve it at /play.
  async rewrites() {
    return [{ source: "/play", destination: "/play/index.html" }];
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
