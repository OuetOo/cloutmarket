import type { NextConfig } from 'next';
import path from 'node:path';

const nextConfig: NextConfig = {
  // This folder sits inside another npm project; keep Next.js from treating the parent as the root.
  outputFileTracingRoot: path.join(__dirname),
  turbopack: { root: path.join(__dirname) },
  serverExternalPackages: ['@prisma/client', 'bcryptjs'],
};

export default nextConfig;
