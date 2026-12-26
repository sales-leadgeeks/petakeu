import react from "@eslint-react/eslint-plugin";
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import { flatConfigs as imports } from "eslint-plugin-import-x";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import { defineConfig, globalIgnores } from "eslint/config";
import typescript from "typescript-eslint";

export default defineConfig(
  globalIgnores(["**/dist", "**/build", "**/coverage", "**/public/mockServiceWorker.js"]),
  js.configs.recommended,
  typescript.configs.recommended,
  imports.recommended,
  imports.typescript,
  {
    settings: {
      "import-x/resolver-next": [createTypeScriptImportResolver({ alwaysTryTypes: true, project: `${import.meta.dirname}/apps/*/tsconfig.json` })]
    }
  },
  {
    // A leading underscore says that leaving it unused is meant.
    rules: { "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", ignoreRestSiblings: true }] }
  },
  {
    files: ["apps/web/src/sw.js"],
    languageOptions: { globals: globals.serviceworker }
  },
  {
    files: ["apps/server/**/*.ts"],
    languageOptions: { globals: globals.node }
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: { "@eslint-react": react, "react-hooks": reactHooks },
    // What TypeScript cannot see. The presets also judge taste, or prepare for the React Compiler, which is not in use.
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@eslint-react/no-missing-key": "error",
      "@eslint-react/no-duplicate-key": "error",
      "@eslint-react/no-missing-component-display-name": "error",
      "@eslint-react/no-direct-mutation-state": "error",
      "@eslint-react/jsx-no-children-prop": "error",
      "@eslint-react/jsx-no-comment-textnodes": "error",
      "@eslint-react/dom-no-dangerously-set-innerhtml-with-children": "error",
      "@eslint-react/dom-no-find-dom-node": "error",
      "@eslint-react/dom-no-render-return-value": "error",
      "@eslint-react/dom-no-unknown-property": "error",
      "@eslint-react/dom-no-unsafe-target-blank": "error"
    }
  },
  prettier
);
