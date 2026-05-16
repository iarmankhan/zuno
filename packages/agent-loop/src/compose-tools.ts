// Tool composition for the agent loop. Lives in a sibling so loop.ts
// keeps under its 500-LOC ceiling (see tools/loc-budget.ts). The order
// is significant: built-ins first (filtered by an optional allowlist),
// then memory tools, then caller-supplied extras. The model sees them
// in that order.

import type { Tool } from '@zuno-ai/shared';
import { resolveExecutionSandbox, type AgentLoopDeps } from './deps.js';
import { createBuiltinTools } from './built-in-tools.js';

export function composeTools(deps: AgentLoopDeps): readonly Tool[] {
  return composeToolList({
    builtinTools: createBuiltinTools(
      resolveExecutionSandbox(deps),
      deps.skills,
      deps.storage,
    ),
    memoryTools: deps.memory.toolDefinitions(),
    extraTools: deps.extraTools ?? [],
    ...(deps.builtinAllowList !== undefined ? { builtinAllowList: deps.builtinAllowList } : {}),
  });
}

export interface ComposeToolListInput {
  readonly builtinTools: readonly Tool[];
  readonly memoryTools: readonly Tool[];
  readonly extraTools: readonly Tool[];
  /** When set, only built-ins whose name is in the list survive. Memory and extras are unaffected. */
  readonly builtinAllowList?: readonly string[];
}

/**
 * Pure ordering/filter step. Exported for tests so the compose contract
 * can be exercised without constructing a full AgentLoopDeps.
 */
export function composeToolList(input: ComposeToolListInput): readonly Tool[] {
  const allow = input.builtinAllowList;
  const filtered =
    allow === undefined
      ? input.builtinTools
      : input.builtinTools.filter((t) => allow.includes(t.name));
  return [...filtered, ...input.memoryTools, ...input.extraTools];
}
