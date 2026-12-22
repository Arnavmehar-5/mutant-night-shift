import { tool, ToolRegistry, JsonValue, ToolExecutionContext } from '@future-agi/omega-core';
import { runCommand } from '../runner.js';
import { runGit, getChangedFiles, isTestFile, getNonTestChangedFiles } from '../git.js';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

export interface BugInput {
  file: string;
  originalText: string;
  replacementText: string;
  reason: string;
}

export interface WriteTestInput {
  bug: BugInput;
  worktreePath: string;
  tirionBin: string;
  tirionTimeoutSeconds: number;
}

export interface WriteTestOutput {
  success: boolean;
  message: string;
  testFilesChanged: string[];
  nonTestFilesChanged: string[];
  next: boolean;
}

export function registerWriteTestTool(tools: ToolRegistry): void {
  tools.register(tool({
    name: 'write_test',
    description: 'Call Tirion to write a test for the bug',
    inputSchema: {
      type: 'object',
      properties: {
        bug: { type: 'object' },
        worktreePath: { type: 'string' },
        tirionBin: { type: 'string' },
        tirionTimeoutSeconds: { type: 'number' },
        skip: { type: 'boolean' }
      },
      required: ['bug', 'worktreePath', 'tirionBin', 'tirionTimeoutSeconds']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const bug = input.bug as unknown as BugInput;
      const worktreePath = input.worktreePath as string;
      const tirionBin = input.tirionBin as string;
      const tirionTimeoutSeconds = input.tirionTimeoutSeconds as number;
      
      // Check if previous step was skipped
      if (input.skip === true) {
        return { success: true, message: 'Skipped', testFilesChanged: [], nonTestFilesChanged: [], next: false };
      }
      
      const filePath = join(worktreePath, bug.file);
      const buggyContent = readFileSync(filePath, 'utf-8');
      
      // Get original content by checking out the file temporarily
      runGit(['checkout', '--', bug.file], worktreePath);
      const originalContent = readFileSync(filePath, 'utf-8');
      
      // Re-apply bug
      const newContent = originalContent.replace(bug.originalText, () => bug.replacementText);
      writeFileSync(filePath, newContent, 'utf-8');
      
      const prompt = `You are the Test Writer agent for the Mutant Night Shift project.

A bug has been planted in ${bug.file}:
${bug.reason}

Original code:
\`\`\`
${originalContent}
\`\`\`

Buggy code:
\`\`\`
${buggyContent}
\`\`\`

Write a test that catches this bug. The test should:
1. Test the general behavior that the bug broke, not just the exact bug
2. Be robust to refactoring
3. Add meaningful coverage for a previously untested path

Create or edit a test file. Use \`cat\` or \`sed\` to read files. Do not use \`read_slice\`.

Return the path of the test file you created or modified.`;
      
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
      
      const result = await runCommand([tirionBin, ...args], {
        cwd: worktreePath,
        timeoutMs: tirionTimeoutSeconds * 1000
      });
      
      const nonTestFiles = getNonTestChangedFiles(worktreePath);
      
      if (!result.success) {
        return { success: false, message: `Tirion failed: ${result.stderr}`, nonTestFilesChanged: nonTestFiles, testFilesChanged: [], next: false };
      }
      
      if (nonTestFiles.length > 0) {
        return { success: false, message: `Tirion modified non-test files: ${nonTestFiles.join(', ')}`, nonTestFilesChanged: nonTestFiles, testFilesChanged: [], next: false };
      }
      
      const changedFiles = getChangedFiles(worktreePath);
      const testFiles = changedFiles.filter(isTestFile);
      
      if (testFiles.length === 0) {
        return { success: false, message: 'Tirion did not create any test files', nonTestFilesChanged: [], testFilesChanged: [], next: false };
      }
      
      return { success: true, message: 'Test written', testFilesChanged: testFiles, nonTestFilesChanged: [], next: true };
    }
  }));
}