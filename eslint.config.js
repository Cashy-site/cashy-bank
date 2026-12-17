import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: ["dist", "node_modules", ".wrangler"] },
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.tsx", "src/**/*.ts"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      // Never print anything from requests: no addresses, no keys.
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  {
    // Operator scripts (kill switch) run on your machine and print progress; they never see requests.
    files: ["scripts/**"],
    languageOptions: { globals: { process: "readonly", console: "readonly", fetch: "readonly", setTimeout: "readonly" } },
    rules: { "no-console": "off" },
  },
);
