import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["worker/__tests__/**/*.test.ts"],
    exclude: ["node_modules", "dist", "web/**"],
    environment: "node",
  },
});
