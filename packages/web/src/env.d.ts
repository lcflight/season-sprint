// The settings vite.config.mjs puts into the code. Empty when not set.
declare const process: {
  env: {
    NODE_ENV: 'development' | 'production' | 'test'
    VUE_APP_CLERK_PUBLISHABLE_KEY: string
    VUE_APP_API_BASE_URL: string
    VUE_APP_DEV_AUTH_TOKEN: string
  }
}
