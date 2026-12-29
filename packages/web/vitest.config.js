import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import path from 'path'

// The same dates on every computer.
process.env.TZ = 'UTC'

const ON_SCREEN = '**/*OnScreen.spec.js'

export default defineConfig({
  plugins: [vue()],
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
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
})
