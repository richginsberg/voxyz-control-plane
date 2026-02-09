/** @type {import('next').NextConfig} */
const nextConfig = {
  // API-only mode with standalone output for Docker
  output: 'standalone',
  distDir: '.next',
  typescript: {
    ignoreBuildErrors: false
  },
  eslint: {
    ignoreDuringBuilds: false
  },
  // Disable image optimization for API-only deployment
  images: {
    unoptimized: true
  }
};

module.exports = nextConfig;
