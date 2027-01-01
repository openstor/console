import type { NextConfig } from "next"

const basePath = process.env.OPENSTOR_CONSOLE_BASE_PATH ?? "/openstor/console"

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  env: {
    OPENSTOR_CONSOLE_BASE_PATH: basePath,
  },
}

export default nextConfig
