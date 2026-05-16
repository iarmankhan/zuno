import { ESLintUtils } from '@typescript-eslint/utils';

const createRule = ESLintUtils.RuleCreator(() => 'https://github.com/iarmankhan/zuno/blob/main/CONTRIBUTING.md');

const ALLOWED_PACKAGE = '/packages/memory/';
const PLUGIN_PACKAGES = ['storage', 'sandbox', 'memory', 'skills'] as const;

export const onlyMemoryPluginRegistersTools = createRule({
  name: 'only-memory-plugin-registers-tools',
  meta: {
    type: 'problem',
    docs: {
      description:
        'Only @zuno-ai/memory may export `toolDefinitions`. The agent loop accepts tool registrations from one plugin only — extending this list breaks the harness boundary.',
    },
    schema: [],
    messages: {
      forbidden:
        'Only @zuno-ai/memory may export toolDefinitions. Built-in tools live in @zuno-ai/agent-loop/built-in-tools.ts; everything else must be a skill.',
    },
  },
  defaultOptions: [],
  create(context) {
    const filename = context.filename;
    if (filename.includes(ALLOWED_PACKAGE)) return {};

    const inOtherPlugin = PLUGIN_PACKAGES.some(
      (p) => p !== 'memory' && filename.includes(`/packages/${p}/`),
    );
    if (!inOtherPlugin) return {};

    function isToolDefinitionsName(name: string): boolean {
      return name === 'toolDefinitions';
    }

    return {
      ExportNamedDeclaration(node) {
        if (node.declaration?.type === 'FunctionDeclaration' && node.declaration.id !== null) {
          if (isToolDefinitionsName(node.declaration.id.name)) {
            context.report({ node: node.declaration.id, messageId: 'forbidden' });
          }
        }
        if (node.declaration?.type === 'VariableDeclaration') {
          for (const decl of node.declaration.declarations) {
            if (decl.id.type === 'Identifier' && isToolDefinitionsName(decl.id.name)) {
              context.report({ node: decl.id, messageId: 'forbidden' });
            }
          }
        }
        for (const spec of node.specifiers) {
          if (spec.exported.type === 'Identifier' && isToolDefinitionsName(spec.exported.name)) {
            context.report({ node: spec.exported, messageId: 'forbidden' });
          }
        }
      },
    };
  },
});
