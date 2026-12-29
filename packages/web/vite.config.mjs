import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import path from 'path'

const WORKSPACE = path.resolve(import.meta.dirname, '../..')

// Installed apps keep files whose name fits this, so it has to stay in step with
// HASHED_RE in public/sw.js.
const HASHED_FILE = /^(js|css|img|fonts|media|tracker)\/[^/]+\.[0-9a-f]{8}\.[a-z0-9]+$/i

const FOLDERS = { css: 'css', pgm: 'tracker', woff: 'fonts', woff2: 'fonts' }
const assetFileNames = ({ names }) => `${FOLDERS[names[0]?.split('.').pop()] ?? 'img'}/[name].[hash:8][extname]`
const scripts = {
  hashCharacters: 'hex',
  entryFileNames: 'js/[name].[hash:8].js',
  chunkFileNames: 'js/[name].[hash:8].js',
  assetFileNames,
}

/**
 * Writes /asset-manifest.json: every file of the build that has a hash in its name.
 * The service worker saves all of them before it keeps a new version for offline use,
 * so pages that weren't opened yet work offline too.
 */
function assetManifest() {
  return {
    name: 'asset-manifest',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((name) => name !== 'index.html')
      const others = files.filter((name) => !HASHED_FILE.test(name))
      if (others.length) this.error(`The installed app can't save these offline: ${others.join(', ')}`)
      this.emitFile({
        type: 'asset',
        fileName: 'asset-manifest.json',
        source: JSON.stringify({ files: files.map((name) => '/' + name).sort() }, null, 1),
      })
    },
  }
}

/** VUE_APP_ settings: from the environment, then packages/web/.env, then the root .env. */
function settings(mode, command) {
  const env = { ...loadEnv(mode, WORKSPACE, 'VUE_APP_'), ...loadEnv(mode, import.meta.dirname, 'VUE_APP_') }
  // Signs in without Clerk on this computer. It must never end up in a build.
  if (command === 'build') delete env.VUE_APP_DEV_AUTH_TOKEN
  const names = ['VUE_APP_CLERK_PUBLISHABLE_KEY', 'VUE_APP_API_BASE_URL', 'VUE_APP_DEV_AUTH_TOKEN']
  return Object.fromEntries(names.map((name) => [`process.env.${name}`, JSON.stringify(env[name] ?? '')]))
}

// Tests that need elements on the page (tests/helpers/screen.js).
const ON_SCREEN = '**/*OnScreen.spec.js'

// The same dates on every computer.
if (process.env.VITEST) process.env.TZ = 'UTC'

export default defineConfig(({ mode, command }) => ({
  plugins: [vue(), assetManifest()],
  // Tests set their own.
  define: process.env.VITEST ? {} : settings(mode, command),
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      // Its built version is CommonJS, for the server.
      '@season-sprint/shared': path.resolve(import.meta.dirname, '../shared/src/index.ts'),
    },
  },
  build: {
    // March 2023. Older browsers may show an empty page.
    target: ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4'],
    assetsInlineLimit: 0,
    rolldownOptions: { output: scripts },
  },
  worker: { rolldownOptions: { output: scripts } },
  server: { port: 8080, allowedHosts: ['.ngrok-free.app'] },
  test: {
    // Processes, not threads: only a process can change time zone, which
    // useSeasons.spec.js does.
    pool: 'forks',
    projects: [
      { extends: true, test: { name: 'code', environment: 'node', exclude: [ON_SCREEN, '**/node_modules/**'] } },
      {
        extends: true,
        test: { name: 'screen', environment: './tests/helpers/screenEnvironment.js', include: [ON_SCREEN] },
      },
    ],
  },
}))
