import { tool, type ToolRegistry, type JsonValue } from '@future-agi/omega-core';
import { type Bug, type StepResult, result, toJson } from './types.js';
import { runCommand } from '../runner.js';
import { runGit } from '../git.js';

export interface WriteTestInput {
  next: boolean;
  outcome: string;
  message: string;
  bug: Bug | null;
  worktreePath: string;
  tirionBin: string;
  tirionTimeoutSeconds: number;
}

async function runTirionWriteTest(
  worktreePath: string,
  tirionBin: string,
  tirionTimeoutSeconds: number,
  bug: Bug
): Promise<{ success: boolean; stdout: string; stderr: string; code: number | null; timedOut: boolean }> {
  const prompt = `Tests miss a possible mistake in ${bug.file}; show the correct code, and the exact change (originalText to replacementText) and reason; ask for ONE focused test in the project's existing style that passes on the current code and would fail after that change; the source file is correct and must not be edited; create or edit test files only; read files with cat; run the tests once; do not commit.`;

  const args = [
    '--prompt', prompt,
    '--mode', 'build',
    '--access', 'workspace',
    '--cd', worktreePath,
    '--timeout', String(tirionTimeoutSeconds),
    '--format', 'jsonl',
    '--no-subagents',
    '--no-memory-auto-save',
    '--deny-tool', 'read_slice'
  ];

  const timeoutMs = (tirionTimeoutSeconds + 15) * 1000;
  const env = { ...process.env, TIRION_DISABLE_TRACE_UPLOADS: '1' };

  return runCommand([tirionBin, ...args], { cwd: worktreePath, timeoutMs, env });
}

function getChangedTestFiles(worktreePath: string): string[] {
  const changed = runGit(['diff', '--name-only'], worktreePath);
  if (!changed.success) return [];
  return changed.stdout.trim().split('\n').filter(f => f && (f.endsWith('.test.ts') || f.endsWith('.test.js') || f.endsWith('.spec.ts') || f.endsWith('.spec.js')));
}

function getChangedNonTestFiles(worktreePath: string): string[] {
  const changed = runGit(['diff', '--name-only'], worktreePath);
  if (!changed.success) return [];
  return changed.stdout.trim().split('\n').filter(f => f && !f.includes('node_modules') && !(f.endsWith('.test.ts') || f.endsWith('.test.js') || f.endsWith('.spec.ts') || f.endsWith('.spec.js')));
}

export async function runWriteTest(input: WriteTestInput): Promise<StepResult> {
  if (!input.next || input.bug === null) {
    return result(input.outcome as StepResult['outcome'], input.message, { bug: input.bug });
  }

  try {
    const checkoutResult = runGit(['checkout', '--', '.'], input.worktreePath);
    if (!checkoutResult.success) {
      return result('error', `git checkout failed: ${checkoutResult.stderr}`, { bug: input.bug });
    }

    const tirionResult = await runTirionWriteTest(input.worktreePath, input.tirionBin, input.tirionTimeoutSeconds, input.bug);

    const nonTestChanged = getChangedNonTestFiles(input.worktreePath);
    if (nonTestChanged.length > 0) {
      return result('unverified', `Changed non-test files: ${nonTestChanged.join(', ')}`, { bug: input.bug, next: true });
    }

    const testFiles = getChangedTestFiles(input.worktreePath);
    if (testFiles.length === 0) {
      const stderrTail = tirionResult.stderr.slice(-300);
      return result('unverified', `No test files changed. stderr: ${stderrTail}`, { bug: input.bug, next: true });
    }

    return result('continue', 'Test written', { next: true, bug: input.bug, testFiles });
  } catch (error) {
    return result('error', `write_test failed: ${error instanceof Error ? error.message : String(error)}`, { bug: input.bug });
  }
}

export function registerWriteTestTool(tools: ToolRegistry): void {
  tools.register(tool({
    name: 'write_test',
    description: 'Write a focused test that catches the bug',
    inputSchema: {
      type: 'object',
      properties: {
        next: { type: 'boolean' },
        outcome: { type: 'string' },
        message: { type: 'string' },
        bug: { type: ['object', 'null'] },
        worktreePath: { type: 'string' },
        tirionBin: { type: 'string' },
        tirionTimeoutSeconds: { type: 'number' }
      },
      required: ['next', 'outcome', 'message', 'bug', 'worktreePath', 'tirionBin', 'tirionTimeoutSeconds']
    },
    execute: async (input: Record<string, JsonValue>): Promise<JsonValue> => toJson(await runWriteTest(input as unknown as WriteTestInput))
  }));
}
