import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Node server on EC2 (dynamic /projects/[id] etc.). Standalone keeps the image small.
  output: 'standalone',
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,
  images: {
    unoptimized: true,
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: 'hsynr.s3.ap-south-1.amazonaws.com',
      },
      {
        protocol: 'https',
        hostname: 'houseandsky-assets.s3.ap-south-1.amazonaws.com',
      },
      {
        protocol: 'https',
        hostname: 's3.ap-south-1.amazonaws.com',
      },
    ],
  },
}

export default nextConfig
