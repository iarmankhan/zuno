import { ESLintUtils } from '@typescript-eslint/utils';

const PLUGIN_PACKAGES = ['storage', 'sandbox', 'memory', 'skills'] as const;

const createRule = ESLintUtils.RuleCreator(() => 'https://github.com/iarmankhan/zuno/blob/main/CONTRIBUTING.md');

export const noCrossPluginImplImport = createRule({
  name: 'no-cross-plugin-impl-import',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Plugin implementation packages may not import another plugin implementation. They depend only on @zuno-ai/shared and the target plugin interface.',
    },
    schema: [],
    messages: {
      crossImpl:
        'Plugin impl in "{{from}}" cannot import another plugin impl from "{{target}}". Cross-plugin coordination belongs in apps/, not in plugin impls.',
    },
  },
  defaultOptions: [],
  create(context) {
    const filename = context.filename;
    const pluginMatch = PLUGIN_PACKAGES.find((p) => filename.includes(`/packages/${p}/src/impl/`));
    if (pluginMatch === undefined) return {};

    return {
      ImportDeclaration(node) {
        const source = node.source.value;
        for (const other of PLUGIN_PACKAGES) {
          if (other === pluginMatch) continue;
          // Allow type-only imports from another plugin's interface subpath.
          if (source === `@zuno-ai/${other}/interface`) continue;
          if (source === `@zuno-ai/${other}` || source.startsWith(`@zuno-ai/${other}/`)) {
            context.report({
              node: node.source,
              messageId: 'crossImpl',
              data: { from: pluginMatch, target: other },
            });
          }
        }
      },
    };
  },
});
