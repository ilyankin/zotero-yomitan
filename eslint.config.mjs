import promise from "eslint-plugin-promise";
import unicorn from "eslint-plugin-unicorn";
import tseslint from "typescript-eslint";
import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import globals from "globals";

const zoteroPrivilegedGlobals = {
  ...globals.browser,
  ADDON_UNINSTALL: "readonly",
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
  {files: ["*.cjs"], languageOptions: {sourceType: "commonjs", globals: globals.node}},
  {
    plugins: {promise, unicorn},
    rules: {
      ...sharedRules,
      "promise/no-return-wrap": "error",
      "promise/no-new-statics": "error",
      "promise/no-multiple-resolved": "error",
      "unicorn/no-await-in-promise-methods": "error",
      "unicorn/no-invalid-fetch-options": "error",
      "unicorn/no-useless-promise-resolve-reject": "error",
    },
  },
  {
    files: ["scripts/*.mjs"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {project: "./tsconfig.scripts.json", tsconfigRootDir: import.meta.dirname},
    },
    plugins: {"@typescript-eslint": tseslint.plugin},
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
    },
  },
  {
    files: ["src/**/*.js", "addon/*.js"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {project: "./tsconfig.runtime.json", tsconfigRootDir: import.meta.dirname},
    },
    plugins: {"@typescript-eslint": tseslint.plugin},
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",
    },
  },
  {
    files: ["scripts/**/*.mjs", "tests/*.mjs", "tests/unit/**/*.mjs", "*.config.mjs"],
    languageOptions: {
      ecmaVersion: 2025,
      sourceType: "module",
      globals: globals.node,
    },
  },
  {
    files: ["src/core/**/*.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: {
        URL: "readonly",
        btoa: "readonly",
      },
    },
  },
  {
    files: ["src/bootstrap.js", "src/host/**/*.js", "src/reader/reader-adapter.js"],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      // The bootstrap scope has no DOM constructors; take them from a window.
      globals: {...zoteroPrivilegedGlobals, Element: "off", HTMLElement: "off", Node: "off"},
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
        corpus: "readonly",
        templateCorpus: "readonly",
        translatorOptions: "readonly",
        EXPECTED_DATA: "readonly",
        EXPECTED_PROFILE: "readonly",
        FIXTURE_DICT_ZIP: "readonly",
        FIXTURE_EMPTY_PDF: "readonly",
        FIXTURE_EPUB: "readonly",
        FIXTURE_PDF: "readonly",
        FIXTURE_ROTATED_PDF: "readonly",
        FIXTURE_SNAPSHOT: "readonly",
        FIXTURE_VERTICAL_EPUB: "readonly",
        MOCK_HTTP_BASE: "readonly",
        TEST_ONLY: "readonly",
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
    files: ["src/*.js", "src/yomitan/*.js"],
    ignores: ["src/bootstrap.js", "src/dictionary-worker.js"],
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
