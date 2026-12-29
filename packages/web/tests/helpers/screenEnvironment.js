// Node, but with components compiled as for a browser, with their refs and listeners.
// For the tests that use show() from screen.js: see vitest.config.js.
export default {
  name: 'screen',
  viteEnvironment: 'client',
  setup: () => ({ teardown() {} }),
}
