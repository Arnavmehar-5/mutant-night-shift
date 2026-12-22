import { tool, ToolRegistry, JsonValue, ToolExecutionContext } from '@future-agi/omega-core';
import { runCommand } from '../runner.js';
import { runGit } from '../git.js';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

export interface BugInput {
  file: string;
  originalText: string;
  replacementText: string;
  reason: string;
}

export interface VerifyInput {
  bug: BugInput;
  worktreePath: string;
  targetTestCommand: string[];
  tirionTimeoutSeconds: number;
}

export interface VerifyOutput {
  success: boolean;
  message: string;
  next: boolean;
}

export function registerVerifyTool(tools: ToolRegistry): void {
  tools.register(tool({
    name: 'verify',
    description: 'Verify the test passes on original and fails with bug',
    inputSchema: {
      type: 'object',
      properties: {
        bug: { type: 'object' },
        worktreePath: { type: 'string' },
        targetTestCommand: { type: 'array', items: { type: 'string' } },
        tirionTimeoutSeconds: { type: 'number' },
        skip: { type: 'boolean' }
      },
      required: ['bug', 'worktreePath', 'targetTestCommand', 'tirionTimeoutSeconds']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const bug = input.bug as unknown as BugInput;
      const worktreePath = input.worktreePath as string;
      const targetTestCommand = input.targetTestCommand as string[];
      const tirionTimeoutSeconds = input.tirionTimeoutSeconds as number;
      
      // Check if previous step was skipped
      if (input.skip === true) {
        return { success: true, message: 'Skipped', next: false };
      }
      
      // Test 1: Run tests on original code (should pass)
      runGit(['checkout', '--', bug.file], worktreePath);
      const originalTestResult = await runCommand(
        targetTestCommand,
        { cwd: worktreePath, timeoutMs: tirionTimeoutSeconds * 1000 }
      );
      
      if (!originalTestResult.success || originalTestResult.timedOut) {
        return { success: false, message: `Tests failed on original code: ${originalTestResult.stderr}`, next: false };
      }
      
      // Test 2: Run tests with bug (should fail)
      const filePath = join(worktreePath, bug.file);
      const originalContent = readFileSync(filePath, 'utf-8');
      const buggyContent = originalContent.replace(bug.originalText, () => bug.replacementText);
      writeFileSync(filePath, buggyContent, 'utf-8');
      
      const buggyTestResult = await runCommand(
        targetTestCommand,
        { cwd: worktreePath, timeoutMs: tirionTimeoutSeconds * 1000 }
      );
      
      if (buggyTestResult.success) {
        return { success: false, message: 'Tests still pass with bug - test does not catch the bug', next: false };
      }
      
      if (buggyTestResult.timedOut) {
        return { success: false, message: 'Test timeout with bug', next: false };
      }
      
      // Check for error exit codes (127, null, etc.)
      if (buggyTestResult.code === 127 || buggyTestResult.code === null) {
        return { success: false, message: `Test error (exit code ${buggyTestResult.code}): ${buggyTestResult.stderr}`, next: false };
      }
      
      // Test 3: Full suite on original code
      runGit(['checkout', '--', bug.file], worktreePath);
      const fullSuiteResult = await runCommand(
        targetTestCommand,
        { cwd: worktreePath, timeoutMs: tirionTimeoutSeconds * 1000 }
      );
      
      if (!fullSuiteResult.success || fullSuiteResult.timedOut) {
        return { success: false, message: `Full suite failed on original: ${fullSuiteResult.stderr}`, next: false };
      }
      
      return { success: true, message: 'Verification passed', next: true };
    }
  }));
}