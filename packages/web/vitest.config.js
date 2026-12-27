import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import path from 'path'

// The same dates on every computer.
process.env.TZ = 'UTC'

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'node',
    // Processes, not threads: only a process can change time zone, which
    // useSeasons.spec.js does.
    pool: 'forks',
    // Compiled as for a browser, with its refs and listeners (tests/helpers/screen.js).
    testTransformMode: { web: ['**/graphOnScreen.spec.js'] },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
})
