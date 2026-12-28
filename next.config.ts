import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  turbopack: {
    resolveAlias: {
      // Vocali WhatsApp su Safari (src/lib/voice-playback.ts): vedi il commento nel file.
      "@eshaz/web-worker": "./src/lib/shims/web-worker.cjs",
    },
  },
};

export default nextConfig;
