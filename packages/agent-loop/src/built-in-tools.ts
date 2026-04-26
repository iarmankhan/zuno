import { err, ok, type Result } from 'neverthrow';
import { z } from 'zod';
import { userId, type Tool, type ToolContext, type ToolError } from '@zuno/shared';
import type { Sandbox, SandboxError } from '@zuno/sandbox/interface';
import type { Storage } from '@zuno/storage/interface';
import { makeDelegateTaskTool } from './delegate-task.js';
import {
  EditInput,
  EditOutput,
  ExecInput,
  ExecOutput,
  FetchInput,
  FetchOutput,
  GlobInput,
  GlobOutput,
  ReadInput,
  ReadOutput,
  WriteInput,
  WriteOutput,
} from '@zuno/sandbox/interface';
import type { SkillRepository, SkillScope } from '@zuno/skills/interface';

const SERVICE_ACCOUNT_USER_SENTINEL = userId('00000000-0000-0000-0000-000000000000');

function toToolError(toolName: string, e: SandboxError): ToolError {
  const retryable = e.kind === 'timeout' || e.kind === 'unavailable';
  const reason = `${e.kind}: ${'reason' in e ? e.reason : ''}`;
  return { kind: 'tool_failed', toolName, reason, retryable };
}

function noWorkingCopyErr(toolName: string): ToolError {
  return {
    kind: 'tool_failed',
    toolName,
    reason: 'no working copy in tool context (provision one before invoking sandbox tools)',
    retryable: false,
  };
}

function skillScopeFromCtx(ctx: ToolContext): SkillScope {
  // For M1, service-account actors don't have user-scoped skills.
  // Use a sentinel UserId so the fs walk skips the user-skills root cleanly.
  const ownerUserId =
    ctx.actor.kind === 'user' ? ctx.actor.userId : SERVICE_ACCOUNT_USER_SENTINEL;
  return { orgId: ctx.orgId, userId: ownerUserId, repoId: null };
}

const READ_DESCRIPTION =
  'Read a file from the working copy. Optionally seek to a 0-indexed line offset and limit the number of lines returned. Output reports totalLines and a truncated flag if the read window is shorter than the file.';

function makeReadTool(sandbox: Sandbox): Tool<typeof ReadInput, typeof ReadOutput> {
  return {
    name: 'read',
    description: READ_DESCRIPTION,
    inputSchema: ReadInput,
    outputSchema: ReadOutput,
    async execute(input, ctx) {
      if (ctx.workingCopyId === null) return err(noWorkingCopyErr('read'));
      const r = await sandbox.readFile(ctx.workingCopyId, input);
      if (r.isErr()) return err(toToolError('read', r.error));
      return ok(r.value);
    },
  };
}

const WRITE_DESCRIPTION =
  'Create or overwrite a file in the working copy. Parents are created if missing. Returns bytesWritten.';

function makeWriteTool(sandbox: Sandbox): Tool<typeof WriteInput, typeof WriteOutput> {
  return {
    name: 'write',
    description: WRITE_DESCRIPTION,
    inputSchema: WriteInput,
    outputSchema: WriteOutput,
    async execute(input, ctx) {
      if (ctx.workingCopyId === null) return err(noWorkingCopyErr('write'));
      const r = await sandbox.writeFile(ctx.workingCopyId, input);
      if (r.isErr()) return err(toToolError('write', r.error));
      return ok(r.value);
    },
  };
}

const EDIT_DESCRIPTION =
  'Replace exact substring(s) in a file. By default the oldString must match exactly once; pass replaceAll=true to replace all occurrences. Returns occurrencesReplaced. Errors if oldString is not found, or if it appears multiple times without replaceAll.';

function makeEditTool(sandbox: Sandbox): Tool<typeof EditInput, typeof EditOutput> {
  return {
    name: 'edit',
    description: EDIT_DESCRIPTION,
    inputSchema: EditInput,
    outputSchema: EditOutput,
    async execute(input, ctx) {
      if (ctx.workingCopyId === null) return err(noWorkingCopyErr('edit'));
      const r = await sandbox.editFile(ctx.workingCopyId, input);
      if (r.isErr()) return err(toToolError('edit', r.error));
      return ok(r.value);
    },
  };
}

const BASH_DESCRIPTION =
  'Execute a shell command inside the working copy via `sh -c`. Honors AbortSignal and timeoutMs. Returns stdout, stderr, exitCode, durationMs, and a truncated flag.';

function makeBashTool(sandbox: Sandbox): Tool<typeof ExecInput, typeof ExecOutput> {
  return {
    name: 'bash',
    description: BASH_DESCRIPTION,
    inputSchema: ExecInput,
    outputSchema: ExecOutput,
    async execute(input, ctx) {
      if (ctx.workingCopyId === null) return err(noWorkingCopyErr('bash'));
      const r = await sandbox.exec(ctx.workingCopyId, input, ctx.signal);
      if (r.isErr()) return err(toToolError('bash', r.error));
      return ok(r.value);
    },
  };
}

const FETCH_DESCRIPTION =
  'Make an HTTP request from the sandbox. URL must satisfy the configured allowlist. Returns status, headers, body, and a truncated flag.';

function makeFetchTool(sandbox: Sandbox): Tool<typeof FetchInput, typeof FetchOutput> {
  return {
    name: 'fetch',
    description: FETCH_DESCRIPTION,
    inputSchema: FetchInput,
    outputSchema: FetchOutput,
    async execute(input, ctx) {
      if (ctx.workingCopyId === null) return err(noWorkingCopyErr('fetch'));
      const r = await sandbox.fetchHttp(ctx.workingCopyId, input, ctx.signal);
      if (r.isErr()) return err(toToolError('fetch', r.error));
      return ok(r.value);
    },
  };
}

const GLOB_DESCRIPTION =
  'Find files in the working copy matching a glob pattern. Optional `cwd` scopes the search.';

function makeGlobTool(sandbox: Sandbox): Tool<typeof GlobInput, typeof GlobOutput> {
  return {
    name: 'glob',
    description: GLOB_DESCRIPTION,
    inputSchema: GlobInput,
    outputSchema: GlobOutput,
    async execute(input, ctx) {
      if (ctx.workingCopyId === null) return err(noWorkingCopyErr('glob'));
      const r = await sandbox.glob(ctx.workingCopyId, input);
      if (r.isErr()) return err(toToolError('glob', r.error));
      return ok(r.value);
    },
  };
}

export const LoadSkillInput = z.object({ name: z.string().min(1) });
export type LoadSkillInput = z.infer<typeof LoadSkillInput>;

export const LoadSkillOutput = z.object({
  name: z.string(),
  description: z.string(),
  body: z.string(),
  skillDir: z.string(),
  supportingFiles: z.array(z.string()),
});
export type LoadSkillOutput = z.infer<typeof LoadSkillOutput>;

const LOAD_SKILL_DESCRIPTION =
  'Load the full SKILL.md content for a named skill. Returns the markdown body and a list of supporting file paths under the skill directory.';

function makeLoadSkillTool(skills: SkillRepository): Tool<typeof LoadSkillInput, typeof LoadSkillOutput> {
  return {
    name: 'load_skill',
    description: LOAD_SKILL_DESCRIPTION,
    inputSchema: LoadSkillInput,
    outputSchema: LoadSkillOutput,
    async execute(input, ctx) {
      const scope = skillScopeFromCtx(ctx);
      const r = await skills.load(scope, input.name);
      if (r.isErr()) {
        return err({
          kind: 'tool_failed',
          toolName: 'load_skill',
          reason: `${r.error.kind}: ${'reason' in r.error ? r.error.reason : 'name' in r.error ? r.error.name : ''}`,
          retryable: false,
        });
      }
      return ok({
        name: r.value.frontmatter.name,
        description: r.value.frontmatter.description,
        body: r.value.body,
        skillDir: r.value.skillDir,
        supportingFiles: [...r.value.supportingFiles],
      });
    },
  };
}

export function createBuiltinTools(
  sandbox: Sandbox,
  skills: SkillRepository,
  storage: Storage,
): readonly Tool[] {
  return [
    makeReadTool(sandbox),
    makeWriteTool(sandbox),
    makeEditTool(sandbox),
    makeBashTool(sandbox),
    makeFetchTool(sandbox),
    makeGlobTool(sandbox),
    makeLoadSkillTool(skills),
    makeDelegateTaskTool({ storage }),
  ];
}

export interface ToolDispatchResult {
  readonly result: Result<unknown, ToolError>;
}

export async function dispatchTool(
  tools: readonly Tool[],
  toolName: string,
  rawInput: unknown,
  ctx: ToolContext,
): Promise<ToolDispatchResult> {
  const tool = tools.find((t) => t.name === toolName);
  if (tool === undefined) {
    return {
      result: err({
        kind: 'tool_failed',
        toolName,
        reason: `unknown tool: ${toolName}`,
        retryable: false,
      }),
    };
  }
  const parsed = tool.inputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      result: err({
        kind: 'tool_failed',
        toolName,
        reason: `input validation failed: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        retryable: false,
      }),
    };
  }
  const result = await tool.execute(parsed.data, ctx);
  return { result };
}
