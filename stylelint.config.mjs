export default {
  extends: ["stylelint-config-standard"],
  plugins: ["stylelint-no-unsupported-browser-features"],
  ignoreFiles: [".build/**", "dist/**", "references/**", "node_modules/**"],
  rules: {
    "selector-max-specificity": "1,0,0",
    "declaration-no-important": true,
    "plugin/no-unsupported-browser-features": [
      true,
      {
        browsers: ["firefox >= 115"],
        severity: "error",
      },
    ],
  },
};
