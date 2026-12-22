import { readFileSync } from 'fs';
import { join } from 'path';
import { runGit, getChangedFiles, isTestFile } from '../git.js';
import { runCommand } from '../runner.js';
import { result, toJson, type Bug, type StepResult } from './types.js';

export interface WriteTestInput {
  next: boolean;
  outcome: string;
  message: string;
  bug: Bug | null;
  worktreePath: string;
  tirionBin: string;
  tirionTimeoutSeconds: number;
}

function buildPrompt(bug: Bug, source: string): string {
  return `File: ${bug.file}

\`\`\`typescript
${source}
\`\`\`

Our tests would not notice if this code: ${bug.originalText} were changed to: ${bug.replacementText}

Why it matters: ${bug.reason}

Rules:
1. Write ONE focused test in the project's existing style.
2. It must pass on the current code and would fail after that change.
3. The source is correct, never edit it.
4. Create or edit test files only.
5. Read files with cat.
6. Run the tests once.
7. Do not commit.`;
}

async function runTirionWriteTest(
  worktreePath: string,
  tirionBin: string,
  tirionTimeoutSeconds: number,
  bug: Bug,
  source: string
): Promise<{ success: boolean; stdout: string; stderr: string; code: number | null; timedOut: boolean }> {
  const prompt = buildPrompt(bug, source);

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
  const env = { TIRION_DISABLE_TRACE_UPLOADS: '1' };

  return runCommand([tirionBin, ...args], { cwd: worktreePath, timeoutMs, env });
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

    const source = readFileSync(join(input.worktreePath, input.bug.file), 'utf8');

    const tirionResult = await runTirionWriteTest(
      input.worktreePath,
      input.tirionBin,
      input.tirionTimeoutSeconds,
      input.bug,
      source
    );

    const changed = getChangedFiles(input.worktreePath).filter(
      f => f !== 'node_modules' && !f.startsWith('node_modules/')
    );

    const others = changed.filter(f => !isTestFile(f));
    if (others.length > 0) {
      return result('unverified', `Tirion changed files that are not tests: ${others.join(', ')}`, { bug: input.bug });
    }

    if (changed.length === 0) {
      const stderrTail = tirionResult.stderr.slice(-300);
      return result('unverified', `Tirion wrote no test. ${stderrTail}`, { bug: input.bug });
    }

    return result('continue', 'Test written', { next: true, bug: input.bug, testFiles: changed });
  } catch (error) {
    return result('error', String(error), { bug: input.bug });
  }
}

export function registerWriteTestTool(tools: { register: (tool: any) => void }): void {
  tools.register({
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
    execute: async (input: Record<string, any>): Promise<any> => toJson(await runWriteTest(input as unknown as WriteTestInput))
  });
}
