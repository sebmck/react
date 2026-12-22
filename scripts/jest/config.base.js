'use strict';

const resolveDynamicFeatureFlags = require('../shared/resolveDynamicFeatureFlags');

module.exports = {
  // Jest makes this from the folder and the config, and keeps transformed files for
  // each one. Ours only depend on what's in their cache key, so every checkout and
  // release channel on a machine can use the same. A file that another checkout
  // transformed has that one's path in the `source` of its JSX. React only reads it
  // before version 19, and DevTools is tested with those.
  id: process.env.REACT_VERSION ? undefined : 'react',
  moduleNameMapper: {
    '^ReactFeatureFlagsDynamic$': resolveDynamicFeatureFlags(),
  },
  globalSetup: require.resolve('./setupGlobal.js'),
  testSequencer: require.resolve('./sizeBalancedSequencer.js'),
  modulePathIgnorePatterns: [
    '<rootDir>/scripts/rollup/shims/',
    '<rootDir>/scripts/bench/',
    '<rootDir>/packages/eslint-plugin-react-hooks/',
  ],
  transform: {
    '^.+babel-plugin-react-compiler/dist/index.js$': [
      'babel-jest',
      {
        configFile: require.resolve('../../babel.config-react-compiler.js'),
      },
    ],
    '^.+\\.ts$': [
      'babel-jest',
      {configFile: require.resolve('../../babel.config-ts.js')},
    ],
    '.(?!ts$)': require.resolve('./preprocessor.js'),
  },
  setupFiles: [require.resolve('./setupEnvironment.js')],
  setupFilesAfterEnv: [require.resolve('./setupTests.js')],
  // Only include files directly in __tests__, not in nested folders.
  testRegex: '/__tests__/[^/]*(\\.js|\\.coffee|[^d]\\.ts)$',
  moduleFileExtensions: ['js', 'json', 'node', 'coffee', 'ts'],
  rootDir: process.cwd(),
  roots: ['<rootDir>/packages', '<rootDir>/scripts'],
  collectCoverageFrom: ['packages/**/*.js'],
  fakeTimers: {
    enableGlobally: true,
    legacyFakeTimers: true,
  },
  snapshotSerializers: [require.resolve('jest-snapshot-serializer-raw')],

  testEnvironment: '<rootDir>/scripts/jest/ReactJSDOMEnvironment',
  testEnvironmentOptions: {
    // pre Jest 30 behavior.
    // Triggered by JSDOM's resource queue that isn't cancelled.
    // TODO: get that fixed and remove this option.
    globalsCleanup: 'off',
  },

  testRunner: 'jest-circus/runner',
  // Without this line, Jest's own runtime is used, and only the speed changes.
  runtime: require.resolve('./CachingRuntime.js'),
};
