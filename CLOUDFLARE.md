# Cloudflare Pages

Build this static app from the repository root. No server, Worker runtime,
environment variables, or database are required.

- Root directory: `.`
- Install command: `pnpm install --frozen-lockfile`
- Build command: `pnpm --filter @workspace/mobile-code-studio run build`
- Build output directory: `artifacts/mobile-code-studio/dist/public`

The root `wrangler.toml` points Wrangler Pages at the same output directory.
The app includes a Pages `_redirects` file for client-side routes.
