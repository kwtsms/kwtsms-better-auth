// FILE: tsup.config.ts
// CREATED: 2026-11-10 18:05 +03
// WHAT: ESM+CJS build, three entry points (core, better-auth, supabase), copied from kwtsms_js.
// WHY: dual-format package with types.
import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/index.ts', 'better-auth': 'src/better-auth.ts', supabase: 'src/supabase.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  target: 'node18',
  splitting: false,
  sourcemap: false,
  minify: false,
});
