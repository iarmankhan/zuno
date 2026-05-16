import { defineConfig, type Options } from 'tsup';

/**
 * Shared tsup base used by every published Zuno package. Each package
 * extends with its own `entry` (and any per-package overrides) by
 * passing extra fields:
 *
 * ```ts
 * // packages/<name>/tsup.config.ts
 * import { defineZunoTsup } from '@zuno-ai/build-config/tsup';
 * export default defineZunoTsup({ entry: ['src/index.ts'] });
 * ```
 *
 * Defaults:
 * - ESM-only (Node 22+ workspace minimum)
 * - Emits `.d.ts` declarations
 * - Cleans `dist/` before each build
 * - Sourcemaps for production debugging
 * - Targets node20 — broadest deploy target that supports stable ESM,
 *   matches Vercel + Cloudflare runtime baselines
 * - Skips bundling: every dep stays external so the published artifact
 *   doesn't accidentally ship a duplicate copy of `ai` / `pg` / `drizzle-orm`
 */
export function defineZunoTsup(extra: Partial<Options>): ReturnType<typeof defineConfig> {
  return defineConfig({
    format: ['esm'],
    // The root `tsconfig.base.json` sets `incremental: true` for fast
    // workspace typecheck, but tsup's DTS worker rejects incremental
    // without a tsBuildInfoFile. Override per-build so the published
    // dist build can emit declarations cleanly without disturbing dev.
    dts: { compilerOptions: { incremental: false } },
    clean: true,
    sourcemap: true,
    target: 'node20',
    splitting: false,
    skipNodeModulesBundle: true,
    ...extra,
  });
}
