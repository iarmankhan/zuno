import type { TSESLint } from '@typescript-eslint/utils';
import { noCrossPluginImplImport } from './rules/no-cross-plugin-impl-import.js';
import { onlyMemoryPluginRegistersTools } from './rules/only-memory-plugin-registers-tools.js';

const plugin: TSESLint.FlatConfig.Plugin = {
  meta: { name: '@zuno-ai/boundary-rules', version: '0.0.0' },
  rules: {
    'no-cross-plugin-impl-import': noCrossPluginImplImport,
    'only-memory-plugin-registers-tools': onlyMemoryPluginRegistersTools,
  },
};

export default plugin;
