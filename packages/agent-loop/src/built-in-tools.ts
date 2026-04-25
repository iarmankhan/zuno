import type { Tool } from '@zuno/shared';
import type { Sandbox } from '@zuno/sandbox/interface';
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

export function createBuiltinTools(_sandbox: Sandbox): readonly Tool[] {
  // M1 stub — full implementation lands with the agent loop.
  // Each tool delegates to sandbox.{readFile, writeFile, ...} and surfaces a Result.
  void ReadInput;
  void ReadOutput;
  void WriteInput;
  void WriteOutput;
  void EditInput;
  void EditOutput;
  void GlobInput;
  void GlobOutput;
  void ExecInput;
  void ExecOutput;
  void FetchInput;
  void FetchOutput;
  return [];
}
