import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "dist/**", "node_modules/**", "integrations/nextcrm-upstream/**", "next-env.d.ts"]),
  {
    files: ["components/ui/**/*.{ts,tsx}", "hooks/use-mobile.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": "off",
      "react-hooks/purity": "off",
      "react-hooks/set-state-in-effect": "off"
    }
  },
  {
    files: ["app/InventoryWorkspace.tsx", "app/MRPWorkspace.tsx", "app/ProcurementWorkspace.tsx"],
    rules: { "react-hooks/set-state-in-effect": "off" }
  }
]);
