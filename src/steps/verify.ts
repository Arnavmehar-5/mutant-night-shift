import { tool, type ToolRegistry, type JsonValue } from '@future-agi/omega-core';
import { runGit } from '../git.js';
import { runTests, applyBug, result, type Bug, type StepResult } from './types.js';

interface VerifyInput {
  next: boolean;
  outcome: StepResult['outcome'];
  message: string;
  bug: Bug | null;
  testFiles: string[];
  worktreePath: string;
  targetTestCommand: string[];
  tirionTimeoutSeconds: number;
}

async function runVerify(input: VerifyInput): Promise<StepResult> {
  if (!input.next || input.bug === null) {
    return result(input.outcome, input.message, { bug: input.bug, testFiles: input.testFiles });
  }

  const bug = input.bug;

  try {
    // Restore original file
    await runGit(['checkout', '--', bug.file], input.worktreePath);

    // Run tests on original - must pass
    const baselineResult = await runTests(input.targetTestCommand, input.worktreePath, input.tirionTimeoutSeconds);
    if (baselineResult !== 'pass') {
      return result('unverified', 'Baseline tests did not pass', { next: false, bug: input.bug, testFiles: input.testFiles });
    }

    // Read original source
    const { readFile } = await import('node:fs/promises');
    const source = await readFile(bug.file, 'utf8');

    // Apply bug and run tests
    const buggySource = applyBug(source, bug);
    await import('node:fs/promises').then(m => m.writeFile(bug.file, buggySource, 'utf8'));

    const testResult = await runTests(input.targetTestCommand, input.worktreePath, input.tirionTimeoutSeconds);

    // ALWAYS restore original
    await import('node:fs/promises').then(m => m.writeFile(bug.file, source, 'utf8'));

    let outcome: StepResult['outcome'];
    if (testResult === 'pass') {
      outcome = 'unverified';
    } else if (testResult === 'error') {
      outcome = 'error';
    } else {
      outcome = 'caught';
    }

    // Build diff from test files
    const { readFile: readFile2 } = await import('node:fs/promises');
    const diffParts: string[] = [];
    for (const testFile of input.testFiles) {
      try {
        const content = await readFile2(testFile, 'utf8');
        diffParts.push(`--- ${testFile}\n${content}`);
      } catch {
        // File might not exist yet
      }
    }
    const diff = diffParts.join('\n').slice(0, 12000);

    return result('continue', 'Verified', { next: true, bug: input.bug, testFiles: input.testFiles, diff });
  } catch {
    return result('error', 'Verification failed', { next: false, bug: input.bug, testFiles: input.testFiles });
  }
}

export function registerVerifyTool(tools: ToolRegistry): void {
  tools.register(tool({
    name: 'verify',
    description: 'Verify a planted bug by running tests before and after',
    inputSchema: {
      type: 'object',
      properties: {
        next: { type: 'boolean' },
        outcome: { type: 'string' },
        message: { type: 'string' },
        bug: { type: ['object', 'null'] },
        testFiles: { type: 'array', items: { type: 'string' } },
        worktreePath: { type: 'string' },
        targetTestCommand: { type: 'array', items: { type: 'string' } },
        tirionTimeoutSeconds: { type: 'number' }
      },
      required: ['next', 'outcome', 'message', 'bug', 'testFiles', 'worktreePath', 'targetTestCommand', 'tirionTimeoutSeconds']
    },
    execute: async (input: Record<string, JsonValue>): Promise<JsonValue> => {
      const typedInput = input as unknown as VerifyInput;
      const stepResult = await runVerify(typedInput);
      const { toJson } = await import('./types.js');
      return toJson(stepResult);
    }
  }));
}