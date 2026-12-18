import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import globals from "globals";

const zoteroPrivilegedGlobals = {
  ...globals.browser,
  APP_SHUTDOWN: "readonly",
  ChromeUtils: "readonly",
  Components: "readonly",
  Cu: "readonly",
  IOUtils: "readonly",
  Localization: "readonly",
  PathUtils: "readonly",
  Services: "readonly",
  Zotero: "readonly",
};

const sharedRules = {
  eqeqeq: ["error", "always"],
  "no-async-promise-executor": "error",
  "no-empty": ["error", {allowEmptyCatch: true}],
  "no-eval": "error",
  "no-implied-eval": "error",
  "no-promise-executor-return": "error",
  "no-unreachable": "error",
  "no-unsafe-finally": "error",
  "no-unused-vars": ["error", {argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_"}],
  "prefer-const": "error",
  "require-atomic-updates": ["error", {allowProperties: true}],
};

export default [
  {
    ignores: [".build/**", "dist/**", "references/**", "node_modules/**"],
  },
  js.configs.recommended,
  {
    rules: sharedRules,
  },
  {
    files: ["scripts/**/*.mjs", "tests/zotero.mjs", "tests/unit/**/*.mjs", "*.config.mjs"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: globals.node,
    },
  },
  {
    files: ["addon/bootstrap.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "script",
      globals: zoteroPrivilegedGlobals,
    },
    rules: {
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          varsIgnorePattern: "^(install|uninstall|startup|shutdown|onMainWindowLoad|onMainWindowUnload)$",
        },
      ],
    },
  },
  {
    files: ["addon/preferences.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "script",
      globals: {
        ...globals.browser,
        Zotero: "readonly",
      },
    },
    rules: {
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          varsIgnorePattern: "^YomitanPrefs$",
        },
      ],
    },
  },
  {
    files: ["tests/driver.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "script",
      globals: {
        ...zoteroPrivilegedGlobals,
        EXPECTED_DATA: "readonly",
        EXPECTED_PROFILE: "readonly",
        FIXTURE_DICT_ZIP: "readonly",
        FIXTURE_EPUB: "readonly",
        FIXTURE_PDF: "readonly",
        MOCK_HTTP_BASE: "readonly",
      },
    },
    rules: {
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          varsIgnorePattern: "^(install|uninstall|startup|shutdown|onMainWindowLoad|onMainWindowUnload)$",
        },
      ],
    },
  },
  {
    files: ["src/**/*.js"],
    ignores: ["src/dictionary-worker.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: {
        ...globals.browser,
        chrome: "readonly",
      },
    },
  },
  {
    files: ["src/dictionary-worker.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: {
        ...globals.worker,
        chrome: "readonly",
      },
    },
  },
  eslintConfigPrettier,
];
