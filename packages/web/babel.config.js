module.exports = {
  presets: [
    '@babel/preset-typescript',
    [
      '@vue/cli-plugin-babel/preset',
      {
        useBuiltIns: 'entry',
        corejs: 3,
      },
    ],
  ],
  // Vue's preset converts class fields but not private methods, which then fails on
  // packages that use both (Clerk).
  plugins: ['@babel/plugin-transform-private-methods', '@babel/plugin-transform-private-property-in-object'],
}
