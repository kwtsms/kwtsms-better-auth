/*
FILE:      tsup.config.ts
CREATED:   2026-11-15 23:58 +03
TASK:      int-better-auth (Boss msg 869)
AUTHOR:    M Alhassoun
WHAT:      tsup build: ESM + CJS + .d.ts from src/index.ts.
WHY:       One package that works from import and require, with types.
*/
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  target: "node18",
});
