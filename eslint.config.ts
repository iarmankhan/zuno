import tseslint from 'typescript-eslint';
import boundaries from 'eslint-plugin-boundaries';
import zunoBoundaries from '@zuno/boundary-rules';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/node_modules/**',
      '**/*.config.{js,ts,mjs}',
      'tools/**',
      '**/drizzle.config.ts',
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
    files: [
      'packages/shared/src/ids.ts',
      'packages/shared/src/errors.ts',
      'packages/storage/src/impl/mappers.ts',
      'packages/storage/src/impl/event-mapper.ts',
    ],
    rules: {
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
        { type: 'concrete', pattern: 'packages/{auth,observability}/**' },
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
            { from: 'concrete', allow: ['shared'] },
            { from: 'app', allow: ['shared', 'plugin-iface', 'plugin-impl', 'concrete', 'agent-loop'] },
          ],
        },
      ],
      'zuno/no-cross-plugin-impl-import': 'error',
      'zuno/only-memory-plugin-registers-tools': 'error',
    },
  },
);
