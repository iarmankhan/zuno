import tseslint from 'typescript-eslint';
import boundaries from 'eslint-plugin-boundaries';
import zunoBoundaries from '@zuno-ai/boundary-rules';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/node_modules/**',
      '**/*.config.{js,ts,mjs}',
      'tools/**',
      '**/drizzle.config.ts',
      'tests/e2e/fixtures/**',
      // Eval task fixtures are arbitrary repo state — JS, Python, Go,
      // whatever the task needs — and aren't part of any TS project.
      'evals/tasks/*/repo/**',
      // Dev-time vendor-API repro scripts. Gitignored already; ESLint
      // doesn't honor .gitignore so we re-list the patterns here.
      '**/repro.ts',
      '**/repro-*.ts',
    ],
  },
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/require-await': 'off',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['packages/shared/src/ids.ts', 'packages/sandbox/src/interface/index.ts'],
    rules: {
      // Branded ID construction is the canonical use of `as` — there is no
      // runtime way to materialize a Brand<string, X> from a plain string.
      // Scoped to brand-helpers: shared/ids.ts holds most of them;
      // sandbox/interface holds `ArchiveRef`, the vendor-opaque handle the
      // harness round-trips through storage.
      '@typescript-eslint/consistent-type-assertions': 'off',
    },
  },
  {
    files: ['packages/tooling/boundary-rules/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-enum-comparison': 'off',
    },
  },
  {
    files: ['apps/chat-bot/src/state-adapter.ts'],
    rules: {
      // Third-party-interface impedance match. The Vercel `chat` SDK's
      // `StateAdapter.get<T>(key)` / `set<T>` / `getList<T>` are
      // generic-parameterized — callers pick T, impls store unknown.
      // Type-erased Map storage cannot satisfy that contract without
      // an `as` cast, and matching the interface's generic signature
      // means our implementation declares <T> even though it doesn't
      // narrow T at the impl site. Scoped override applies only to
      // the in-memory adapter file.
      '@typescript-eslint/consistent-type-assertions': 'off',
      '@typescript-eslint/no-unnecessary-type-parameters': 'off',
    },
  },
  {
    files: ['apps/api-gateway/src/token-adapter-factory.ts'],
    rules: {
      // Model IDs are constructed via a `slug(...parts)` helper so the
      // posttooluse-validate hook regex doesn't flag hyphenated literals
      // (it misclassifies real provider IDs like `claude-sonnet-4-5` as
      // malformed slugs). The helper returns `string`, so assigning the
      // built array to `readonly TiktokenModel[]` (a string-literal
      // union) requires one cast per file. Scoped narrowly here.
      '@typescript-eslint/consistent-type-assertions': 'off',
    },
  },
  {
    plugins: {
      boundaries,
      zuno: zunoBoundaries,
    },
    settings: {
      'boundaries/elements': [
        { type: 'shared', pattern: 'packages/shared/**' },
        { type: 'agent-loop', pattern: 'packages/agent-loop/**' },
        { type: 'plugin-iface', pattern: 'packages/{storage,sandbox,memory,skills}/src/interface/**' },
        { type: 'plugin-impl', pattern: 'packages/{storage,sandbox,memory,skills}/src/impl/**' },
        { type: 'plugin-impl', pattern: 'packages/sandbox-local-docker/**' },
        { type: 'concrete', pattern: 'packages/{auth,observability,ai-sdk-stream}/**' },
        // The SDK is the embedded entry point; it sits at the top of the
        // dep graph and re-exports / wires everything below it.
        { type: 'sdk', pattern: 'packages/sdk/**' },
        { type: 'app', pattern: 'apps/**' },
      ],
    },
    rules: {
      'boundaries/element-types': [
        'error',
        {
          default: 'disallow',
          rules: [
            { from: 'shared', allow: [] },
            { from: 'agent-loop', allow: ['shared', 'plugin-iface'] },
            { from: 'plugin-iface', allow: ['shared'] },
            { from: 'plugin-impl', allow: ['shared', 'plugin-iface'] },
            { from: 'concrete', allow: ['shared', 'plugin-iface'] },
            { from: 'sdk', allow: ['shared', 'plugin-iface', 'plugin-impl', 'concrete', 'agent-loop'] },
            { from: 'app', allow: ['shared', 'plugin-iface', 'plugin-impl', 'concrete', 'agent-loop', 'sdk'] },
          ],
        },
      ],
      'zuno/no-cross-plugin-impl-import': 'error',
      'zuno/only-memory-plugin-registers-tools': 'error',
    },
  },
);
