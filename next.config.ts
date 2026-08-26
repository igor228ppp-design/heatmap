import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @deademx/engine uses package.json "imports" (#-specifiers) and ESM-only
  // entry points; let Node resolve it natively on the server.
  serverExternalPackages: ["@deademx/engine", "protobufjs", "snappyjs"],
  experimental: {
    // Large .dem uploads (real Deadlock replays can reach 600+ MiB for 40m+ games).
    proxyClientMaxBodySize: "1024mb",
  },
};

export default nextConfig;
