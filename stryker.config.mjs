export default {
  mutate: ["src/core/text-normalization.js"],
  testRunner: "command",
  commandRunner: {command: "node --test tests/unit/bootstrap-text.test.mjs tests/unit/properties.test.mjs"},
  coverageAnalysis: "off",
  reporters: ["clear-text", "html"],
  htmlReporter: {fileName: "dist/mutation/index.html"},
  tempDirName: ".build/stryker",
  ignorePatterns: ["**", "!src/**/*.js", "!tests/unit/**/*.mjs", "!package.json"],
  concurrency: 3,
  thresholds: {break: 85},
};
