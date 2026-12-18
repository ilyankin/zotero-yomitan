export default {
  extends: ["stylelint-config-standard"],
  plugins: ["stylelint-no-unsupported-browser-features"],
  ignoreFiles: [".build/**", "dist/**", "references/**", "node_modules/**"],
  rules: {
    "plugin/no-unsupported-browser-features": [
      true,
      {
        browsers: ["firefox >= 115"],
        severity: "error",
      },
    ],
  },
};
