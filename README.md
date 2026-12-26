# Walkman Linux / musicOS Docs

Live documentation site: **https://musicos.ntzyz.io** ([简体中文](https://musicos.ntzyz.io/zh/))

> [!WARNING]
> **Active development**: musicOS is still under heavy development. Expect bugs, incomplete features, and frequent breaking changes to APIs, IPC/RPC methods, and configuration formats.

Bilingual (English / Simplified Chinese) VitePress documentation site for Sony MT8590 Walkman hardware, backup/recovery, `bootui`, and `musicOS`.

## Local Development

```bash
pnpm install
pnpm run dev
```

## Production Build

```bash
pnpm run build
pnpm run preview
```

Static output is generated in `.vitepress/dist`.

## Deployment

- **Cloudflare Pages**: configured via `wrangler.toml` (`pages_build_output_dir = ".vitepress/dist"`). In the dashboard, set build command to `pnpm install --frozen-lockfile && pnpm run build` and output directory to `.vitepress/dist`.
- **GitHub Pages**: build with `pnpm run build` and publish `.vitepress/dist`.
