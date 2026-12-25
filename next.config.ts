import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow the Arena live-preview host (*.e2b.app) in development.
  allowedDevOrigins: ["*.e2b.app"],
  // @deademx/engine uses package.json "imports" (#-specifiers) and ESM-only
  // entry points; let Node resolve it natively on the server.
  serverExternalPackages: ["@deademx/engine", "protobufjs", "snappyjs", "seek-bzip", "@deademx/deadlock"],
  experimental: {
    // Large .dem uploads (real Deadlock replays can reach 600+ MiB for 40m+ games).
    proxyClientMaxBodySize: "1024mb",
  },
};

export default nextConfig;
