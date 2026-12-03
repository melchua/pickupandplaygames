import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      // Surprise Gorilla Attack is a self-contained static game in public/gorilla-attack.
      { source: "/gorilla-attack", destination: "/gorilla-attack/index.html" },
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
