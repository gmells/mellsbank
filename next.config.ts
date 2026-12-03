import { withSentryConfig } from "@sentry/nextjs";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {};

export default withSentryConfig(nextConfig, {
  // https://github.com/getsentry/sentry-webpack-plugin#options
  org: "vicmells-10",
  project: "javascript-nextjs",

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // Upload a larger set of source maps for prettier stack traces
  widenClientFileUpload: true,

  // Show full React component names in breadcrumbs and session replay
  reactComponentAnnotation: {
    enabled: true,
  },

  // Hide source maps from the generated client bundles
  hideSourceMaps: true,

  // Tree-shake Sentry logger statements to reduce bundle size
  disableLogger: true,

  automaticVercelMonitors: true,
});
