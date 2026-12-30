# WARP.md

This file provides guidance to WARP (warp.dev) when working with code in this repository.

Repository overview
- Monorepo managed with pnpm workspaces (pnpm-workspace.yaml), packages in packages/*
- Packages:
  - packages/web: Vue 3 app (Vite 8), Vitest for tests, ESLint
  - packages/server: Cloudflare Worker using Hono (TypeScript), built/run via Wrangler
  - packages/shared: zod schemas for request bodies and types for the answers, used by web and server
  - packages/landing: the marketing site

Conventions
- Use pnpm for all operations (installation, scripts, adding deps)
- Run package-specific scripts from the repo root using pnpm --filter (alias -F)

Common commands
Install dependencies (all packages)
- pnpm install

Web app (packages/web)
- Dev server (hot reload): pnpm -F web run serve
- Build for production: pnpm -F web run build
- Lint: pnpm -F web run lint
- Check types: pnpm -F web run typecheck
- Run all tests (CI mode): pnpm -F web run test
- Watch tests interactively: pnpm -F web exec vitest
- Run a single test file: pnpm -F web exec vitest run tests/file.spec.js
- Run tests matching a name: pnpm -F web exec vitest run -t "substring or /regex/"

Cloudflare Worker API (packages/server)
- Local dev: pnpm -F server run dev
- Deploy: happens when a PR merges to main (by hand: pnpm -F server run deploy)
- Generate/sync Cloudflare types: pnpm -F server run cf-typegen

Notes
- packages/web/vite.config.mjs configures the build, the dev server and the tests, with alias @ -> src. Tests run in Node; *OnScreen.spec.js files get a small stand-in for the page
- ESLint config is embedded in packages/web/package.json and uses plugin:vue/vue3-essential, eslint:recommended and, for .ts files, plugin:@typescript-eslint/recommended
- Everything in packages/web/src is TypeScript: .ts, and <script setup lang="ts"> for components. Avoid any, and take request types from @season-sprint/shared
- Auth/UI dependencies in web include @clerk/vue and @clerk/themes
- The server uses Hono v4 on Cloudflare Workers with Wrangler. When instantiating Hono, bind environment types as per the server README:
  - Hono<{ Bindings: CloudflareBindings }>

High-level architecture
- packages/web (frontend): SPA built with Vue 3 and Vite. Module alias @ points to src for clean imports. Testing uses Vitest. Linting uses ESLint v8 and eslint-plugin-vue.
- packages/server (backend/edge): Cloudflare Worker powered by Hono, configured and run via Wrangler. TypeScript compiler options target ESNext with Bundler resolution and JSX via hono/jsx for any server-side templating. CloudflareBindings types can be generated with Wrangler and passed to Hono’s generic to get strongly-typed environment bindings.
- The web app calls the Worker's API. Both build against packages/shared, which defines the request bodies and the answers.

