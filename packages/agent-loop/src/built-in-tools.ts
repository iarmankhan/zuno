import { err, ok, type Result } from 'neverthrow';
import { z } from 'zod';
import { userId, type Tool, type ToolContext, type ToolError } from '@zuno-ai/shared';
import {
  bindExecutionSurface,
  type ExecutionSandbox,
  type ExecutionSurface,
  type SandboxError,
} from '@zuno-ai/sandbox/interface';
import type { Storage } from '@zuno-ai/storage/interface';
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
} from '@zuno-ai/sandbox/interface';
import type { SkillRepository, SkillScope } from '@zuno-ai/skills/interface';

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

function surfaceFromCtx(
  sandbox: ExecutionSandbox,
  ctx: ToolContext,
  toolName: string,
): Result<ExecutionSurface, ToolError> {
  if (ctx.workingCopyId === null) return err(noWorkingCopyErr(toolName));
  return ok(bindExecutionSurface(sandbox, ctx.workingCopyId, ctx.signal));
}

function skillScopeFromCtx(ctx: ToolContext): SkillScope {
  // For M1, service-account actors don't have user-scoped skills.
  // Use a sentinel UserId so the fs walk skips the user-skills root cleanly.
  const ownerUserId =
    ctx.actor.kind === 'user' ? ctx.actor.userId : SERVICE_ACCOUNT_USER_SENTINEL;
  return { orgId: ctx.orgId, userId: ownerUserId, repoId: null };
}

const READ_DESCRIPTION =
  'Read a file from the working copy. Optionally seek to a 1-indexed line offset and limit the number of lines returned. Output includes numbered lines in `N: text` format plus totalLines/startLine/endLine. Always read a file before editing it.';

function formatNumberedLines(content: string, startLine: number): string {
  if (content.length === 0) return '';
  const lines = content.split('\n');
  return lines.map((line, idx) => `${String(startLine + idx)}: ${line}`).join('\n');
}

function makeReadTool(sandbox: ExecutionSandbox): Tool<typeof ReadInput, typeof ReadOutput> {
  return {
    name: 'read',
    description: READ_DESCRIPTION,
    inputSchema: ReadInput,
    outputSchema: ReadOutput,
    async execute(input, ctx) {
      const surface = surfaceFromCtx(sandbox, ctx, 'read');
      if (surface.isErr()) return err(surface.error);
      const offset = input.offset ?? 0;
      const r = await surface.value.readFile(input);
      if (r.isErr()) return err(toToolError('read', r.error));
      const startLine = offset + 1;
      const lineCount = r.value.content.length === 0 ? 0 : r.value.content.split('\n').length;
      const endLine = lineCount === 0 ? offset : offset + lineCount;
      return ok({
        ...r.value,
        content: formatNumberedLines(r.value.content, startLine),
        startLine,
        endLine,
      });
    },
  };
}

const WRITE_DESCRIPTION =
  'Create or overwrite a file in the working copy. Parents are created if missing. Returns bytesWritten.';

function makeWriteTool(sandbox: ExecutionSandbox): Tool<typeof WriteInput, typeof WriteOutput> {
  return {
    name: 'write',
    description: WRITE_DESCRIPTION,
    inputSchema: WriteInput,
    outputSchema: WriteOutput,
    async execute(input, ctx) {
      const surface = surfaceFromCtx(sandbox, ctx, 'write');
      if (surface.isErr()) return err(surface.error);
      const r = await surface.value.writeFile(input);
      if (r.isErr()) return err(toToolError('write', r.error));
      return ok(r.value);
    },
  };
}

const EDIT_DESCRIPTION =
  'Replace exact substring(s) in a file you already read. Provide oldString exactly as it appears in the file, without the `N: ` line-number prefixes from read output. Always include startLine from the read output. If an edit fails once, reread the file and either provide more context or rewrite the whole file with write.';

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

function normalizeWorkspacePath(path: string): string {
  return path.startsWith('/workspace/') ? path.slice('/workspace/'.length) : path;
}

function buildEditFailure(toolName: string, reason: string): ToolError {
  return { kind: 'tool_failed', toolName, reason, retryable: false };
}

function makeEditTool(sandbox: ExecutionSandbox): Tool<typeof EditInput, typeof EditOutput> {
  return {
    name: 'edit',
    description: EDIT_DESCRIPTION,
    inputSchema: EditInput,
    outputSchema: EditOutput,
    async execute(input, ctx) {
      const surface = surfaceFromCtx(sandbox, ctx, 'edit');
      if (surface.isErr()) return err(surface.error);
      if (input.oldString === input.newString) {
        return err(buildEditFailure('edit', 'oldString and newString must differ'));
      }

      const read = await surface.value.readFile({ path: input.path });
      if (read.isErr()) return err(toToolError('edit', read.error));

      const before = read.value.content;
      const occurrences = before.split(input.oldString).length - 1;
      if (occurrences === 0) {
        const hint =
          input.startLine !== undefined
            ? ` No exact match found near line ${String(input.startLine)}; reread that region and preserve exact whitespace.`
            : ' No exact match found; reread the file and preserve exact whitespace.';
        return err(buildEditFailure('edit', `oldString not found in ${input.path}.${hint}`));
      }
      if (occurrences > 1 && input.replaceAll !== true) {
        return err(
          buildEditFailure(
            'edit',
            `oldString found ${String(occurrences)} times in ${input.path}; provide a more specific oldString or pass replaceAll=true`,
          ),
        );
      }

      const firstIndex = before.indexOf(input.oldString);
      const startLine = before.slice(0, firstIndex).split('\n').length;
      const after =
        input.replaceAll === true
          ? before.split(input.oldString).join(input.newString)
          : before.replace(input.oldString, input.newString);
      const write = await surface.value.writeFile({ path: input.path, content: after });
      if (write.isErr()) return err(toToolError('edit', write.error));
      return ok({
        path: input.path,
        occurrencesReplaced: input.replaceAll === true ? occurrences : 1,
        startLine,
      });
    },
  };
}

const BASH_DESCRIPTION =
  'Execute a shell command inside the working copy via `sh -c`. Honors AbortSignal and timeoutMs. Returns stdout, stderr, exitCode, durationMs, and a truncated flag.';

function makeBashTool(sandbox: ExecutionSandbox): Tool<typeof ExecInput, typeof ExecOutput> {
  return {
    name: 'bash',
    description: BASH_DESCRIPTION,
    inputSchema: ExecInput,
    outputSchema: ExecOutput,
    async execute(input, ctx) {
      const surface = surfaceFromCtx(sandbox, ctx, 'bash');
      if (surface.isErr()) return err(surface.error);
      const r = await surface.value.exec(input);
      if (r.isErr()) return err(toToolError('bash', r.error));
      return ok(r.value);
    },
  };
}

const FETCH_DESCRIPTION =
  'Make an HTTP request from the sandbox. URL must satisfy the configured allowlist. Returns status, headers, body, and a truncated flag.';

function makeFetchTool(sandbox: ExecutionSandbox): Tool<typeof FetchInput, typeof FetchOutput> {
  return {
    name: 'fetch',
    description: FETCH_DESCRIPTION,
    inputSchema: FetchInput,
    outputSchema: FetchOutput,
    async execute(input, ctx) {
      const surface = surfaceFromCtx(sandbox, ctx, 'fetch');
      if (surface.isErr()) return err(surface.error);
      const r = await surface.value.fetchHttp(input);
      if (r.isErr()) return err(toToolError('fetch', r.error));
      return ok(r.value);
    },
  };
}

const GLOB_DESCRIPTION =
  'Find files in the working copy matching a glob pattern. Optional `cwd` scopes the search.';

export const GrepInput = z.object({
  pattern: z.string().min(1),
  path: z.string().optional(),
  glob: z.string().optional(),
  caseSensitive: z.boolean().optional(),
  limit: z.number().int().positive().max(200).optional(),
});
export type GrepInput = z.infer<typeof GrepInput>;

export const GrepOutput = z.object({
  output: z.string(),
  truncated: z.boolean(),
});
export type GrepOutput = z.infer<typeof GrepOutput>;

const GREP_DESCRIPTION =
  'Search file contents with ripgrep. Returns matching lines as `path:line:text`. Prefer this over bash for code/content search.';

function makeGrepTool(sandbox: ExecutionSandbox): Tool<typeof GrepInput, typeof GrepOutput> {
  return {
    name: 'grep',
    description: GREP_DESCRIPTION,
    inputSchema: GrepInput,
    outputSchema: GrepOutput,
    async execute(input, ctx) {
      const surface = surfaceFromCtx(sandbox, ctx, 'grep');
      if (surface.isErr()) return err(surface.error);
      const limit = input.limit ?? 50;
      const args = [
        'rg',
        '--line-number',
        '--with-filename',
        '--color',
        'never',
        '--max-count',
        String(limit),
      ];
      if (input.caseSensitive !== true) args.push('-i');
      if (input.glob !== undefined) args.push('-g', input.glob);
      args.push('--', input.pattern, input.path ?? '.');
      const command = args.map(shellQuote).join(' ');
      const r = await surface.value.exec({ command });
      if (r.isErr()) return err(toToolError('grep', r.error));
      if (r.value.exitCode !== 0 && r.value.exitCode !== 1) {
        return err(
          buildEditFailure(
            'grep',
            `ripgrep failed with exit ${String(r.value.exitCode)}: ${r.value.stderr || r.value.stdout}`,
          ),
        );
      }
      return ok({
        output: r.value.stdout,
        truncated: r.value.truncated,
      });
    },
  };
}

const TodoItem = z.object({
  content: z.string().min(1),
  status: z.enum(['pending', 'in_progress', 'completed']),
});

export const TodoWriteInput = z.object({
  items: z.array(TodoItem),
});
export type TodoWriteInput = z.infer<typeof TodoWriteInput>;

export const TodoWriteOutput = z.object({
  items: z.array(TodoItem),
  summary: z.string(),
});
export type TodoWriteOutput = z.infer<typeof TodoWriteOutput>;

const TODO_WRITE_DESCRIPTION =
  'Replace the current session todo list with a fresh list of steps. Use for multi-step tasks to keep track of progress.';

function makeTodoWriteTool(): Tool<typeof TodoWriteInput, typeof TodoWriteOutput> {
  return {
    name: 'todo_write',
    description: TODO_WRITE_DESCRIPTION,
    inputSchema: TodoWriteInput,
    outputSchema: TodoWriteOutput,
    async execute(input) {
      const summary =
        input.items.length === 0
          ? 'todo list cleared'
          : input.items.map((item) => `[${item.status}] ${item.content}`).join('\n');
      return ok({ items: input.items, summary });
    },
  };
}

function makeGlobTool(sandbox: ExecutionSandbox): Tool<typeof GlobInput, typeof GlobOutput> {
  return {
    name: 'glob',
    description: GLOB_DESCRIPTION,
    inputSchema: GlobInput,
    outputSchema: GlobOutput,
    async execute(input, ctx) {
      const surface = surfaceFromCtx(sandbox, ctx, 'glob');
      if (surface.isErr()) return err(surface.error);
      const normalized = {
        ...input,
        pattern: normalizeWorkspacePath(input.pattern),
        ...(input.cwd !== undefined ? { cwd: normalizeWorkspacePath(input.cwd) } : {}),
      };
      const r = await surface.value.glob(normalized);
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
  sandbox: ExecutionSandbox,
  skills: SkillRepository,
  storage: Storage,
): readonly Tool[] {
  return [
    makeTodoWriteTool(),
    makeReadTool(sandbox),
    makeWriteTool(sandbox),
    makeEditTool(sandbox),
    makeGrepTool(sandbox),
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
