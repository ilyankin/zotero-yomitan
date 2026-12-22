export default {
  mutate: [
    "src/core/text-normalization.js",
    "src/core/http-policy.js",
    "src/core/popup-geometry.js",
    "src/host/storage.js",
    "src/reader/reader-adapter.js",
  ],
  testRunner: "command",
  commandRunner: {
    command:
      "node --test tests/unit/bootstrap-text.test.mjs tests/unit/bootstrap-http.test.mjs tests/unit/popup-geometry.test.mjs tests/unit/storage.test.mjs tests/unit/reader-adapter.test.mjs tests/unit/properties.test.mjs",
  },
  coverageAnalysis: "off",
  reporters: ["clear-text", "html"],
  htmlReporter: {fileName: "dist/mutation/index.html"},
  tempDirName: ".build/stryker",
  ignorePatterns: ["**", "!src/**/*.js", "!tests/unit/**/*.mjs", "!package.json"],
  concurrency: 4,
  thresholds: {break: 85},
};
