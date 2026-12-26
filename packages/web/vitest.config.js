import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import path from 'path'

// The same dates on every computer. Try another place with TZ=America/Chicago.
process.env.TZ ??= 'UTC'

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'node',
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
})

