import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { runGit } from '../git.js';
import { applyBug, result, runTests, toJson, type Bug, type StepResult } from './types.js';
import { tool, type ToolRegistry, type JsonValue } from '@future-agi/omega-core';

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
  const keep = { bug: input.bug, testFiles: input.testFiles };
  if (!input.next || input.bug === null) {
    return result(input.outcome, input.message, keep);
  }

  const bug = input.bug;

  try {
    await runGit(['checkout', '--', bug.file], input.worktreePath);
    const path = join(input.worktreePath, bug.file);

    const baselineResult = await runTests(input.targetTestCommand, input.worktreePath, input.tirionTimeoutSeconds);
    if (baselineResult !== 'pass') {
      return result('unverified', 'The new test does not pass on the correct code', keep);
    }

    const original = readFileSync(path, 'utf8');
    let withBug: 'pass' | 'fail' | 'error';
    try {
      writeFileSync(path, applyBug(original, bug));
      withBug = await runTests(input.targetTestCommand, input.worktreePath, input.tirionTimeoutSeconds);
    } finally {
      writeFileSync(path, original);
    }

    if (withBug === 'pass') {
      return result('unverified', 'The new test misses the bug', keep);
    }
    if (withBug === 'error') {
      return result('error', 'The tests could not run with the bug', keep);
    }

    const diff = input.testFiles
      .map(f => '--- ' + f + '\n' + readFileSync(join(input.worktreePath, f), 'utf8'))
      .join('\n')
      .slice(0, 12000);

    return result('continue', 'The test passes on the correct code and fails with the bug', { ...keep, next: true, diff });
  } catch (error) {
    return result('error', String(error), keep);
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
      return toJson(stepResult);
    }
  }));
}