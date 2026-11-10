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
