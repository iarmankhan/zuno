#!/usr/bin/env tsx
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findLatestRunFile, loadRunSummary, writeDiagnosis } from './evals/diagnostics.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RUNS_DIR = join(REPO_ROOT, 'evals', 'runs');

function main(): void {
  const runPath = parseRunPath(process.argv.slice(2)) ?? findLatestRunFile(RUNS_DIR);
  const summary = loadRunSummary(runPath);
  const diagnosis = writeDiagnosis(runPath, summary);

  console.log(`run: ${runPath}`);
  console.log(`diagnosis: ${diagnosis.diagnosisPath}`);
  if (diagnosis.failed.length === 0) {
    console.log('no failed tasks');
    return;
  }
  console.log(`failed tasks: ${String(diagnosis.failed.length)}`);
  for (const failure of diagnosis.failed) {
    console.log(`- ${failure.taskId}: ${failure.category} - ${failure.summary}`);
    console.log(`  rerun: ${failure.rerunCommand}`);
  }
}

function parseRunPath(argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--run') {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error('--run requires a path to evals/runs/<runId>.json');
      }
      return resolve(next);
    }
    if (arg === '--help' || arg === '-h') {
      console.log('Usage: pnpm eval:diagnose [--run evals/runs/<runId>.json]');
      process.exit(0);
    }
    throw new Error(`unknown argument: ${arg}`);
  }
  return null;
}

main();
