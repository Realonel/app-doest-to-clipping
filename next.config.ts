import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "*.vercel.run", "*.p2.mlaiworld.com"],
  serverExternalPackages: ["ffmpeg-static", "ffprobe-static", "archiver"],
  experimental: {
    proxyTimeout: 1000 * 60 * 60,
  },
};

export default nextConfig;
