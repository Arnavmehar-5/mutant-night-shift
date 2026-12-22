import { runCommand, RunResult } from './runner.js';
import { Config } from './config.js';
import { getNonTestChangedFiles } from './git.js';

export interface TirionResult {
  success: boolean;
  output: string;
  error?: string;
  nonTestFilesChanged: string[];
}

export async function runTirionHeadless(
  prompt: string,
  worktreePath: string,
  config: Config
): Promise<TirionResult> {
  const args = [
    '--prompt', prompt,
    '--mode', 'build',
    '--access', 'workspace',
    '--cd', worktreePath,
    '--timeout', String(config.tirionTimeoutSeconds),
    '--format', 'jsonl',
    '--no-subagents',
    '--no-memory-auto-save'
  ];
  
  const result = await runCommand([config.tirionBin, ...args], {
    cwd: worktreePath,
    timeoutMs: config.tirionTimeoutSeconds * 1000
  });
  
  // Check for non-test file changes
  const nonTestFiles = getNonTestChangedFiles(worktreePath);
  
  return {
    success: result.success && nonTestFiles.length === 0,
    output: result.stdout,
    error: result.stderr || (result.timedOut ? 'Timed out' : undefined),
    nonTestFilesChanged: nonTestFiles
  };
}

export function buildSaboteurPrompt(targetRepo: string): string {
  return `You are the Saboteur agent for the Mutant Night Shift project.

Your task: Pick ONE function in the target repository (${targetRepo}) and propose ONE small, realistic bug as a JSON object.

The bug must be:
- A single, minimal change to one function
- Realistic - something a tired developer might actually write
- Not a syntax error or type error
- Not changing the function signature
- Not deleting the entire function body

Return ONLY a JSON object with these exact fields:
{
  "file": "relative/path/to/file.ts",
  "originalText": "exact original code snippet",
  "replacementText": "exact replacement code snippet",
  "reason": "brief explanation of what this bug simulates"
}

The originalText must appear exactly once in the file. The replacementText must be different from originalText.

Do not include any explanation, markdown, or other text. Only the JSON object.`;
}

export function buildInspectorPrompt(
  testFile: string,
  testContent: string,
  bugFile: string,
  bugReason: string
): string {
  return `You are the Inspector agent for the Mutant Night Shift project.

Review this test that was written to catch a bug:

Bug: ${bugReason}
Bug location: ${bugFile}
Test file: ${testFile}

Test content:
\`\`\`
${testContent}
\`\`\`

Decide if this test should be ACCEPTED or REJECTED.

Reject if:
- Trivial: only tests the exact bug, not the general behavior
- Duplicate: tests something already well-covered by existing tests
- Brittle: depends on implementation details, not observable behavior
- Over-specified: checks exact error messages, internal state, or formatting

Accept if:
- Tests the general behavior that the bug broke
- Adds meaningful coverage for a previously untested path
- Is robust to refactoring

Return ONLY a JSON object:
{
  "decision": "accept" | "reject",
  "reason": "brief explanation"
}

No other text.`;
}