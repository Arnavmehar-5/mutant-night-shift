import { tool, ToolRegistry, JsonValue, ToolExecutionContext } from '@future-agi/omega-core';
import { runGit, commitChangesInWorktree } from '../git.js';

export interface BugInput {
  file: string;
  originalText: string;
  replacementText: string;
  reason: string;
}

export interface CommitInput {
  bug: BugInput;
  worktreePath: string;
  targetRepo: string;
  testFilesChanged: string[];
  shiftId: string;
  cycleId: number;
  reviewApprove: boolean;
  reviewReason: string;
}

export interface CommitOutput {
  success: boolean;
  message: string;
  next: boolean;
}

export function registerCommitTool(tools: ToolRegistry): void {
  tools.register(tool({
    name: 'commit',
    description: 'Commit the test to the target repo',
    inputSchema: {
      type: 'object',
      properties: {
        bug: { type: 'object' },
        worktreePath: { type: 'string' },
        targetRepo: { type: 'string' },
        testFilesChanged: { type: 'array', items: { type: 'string' } },
        shiftId: { type: 'string' },
        cycleId: { type: 'number' },
        reviewApprove: { type: 'boolean' },
        reviewReason: { type: 'string' },
        skip: { type: 'boolean' }
      },
      required: ['bug', 'worktreePath', 'targetRepo', 'testFilesChanged', 'shiftId', 'cycleId', 'reviewApprove', 'reviewReason']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const bug = input.bug as unknown as BugInput;
      const worktreePath = input.worktreePath as string;
      const targetRepo = input.targetRepo as string;
      const testFilesChanged = input.testFilesChanged as string[];
      const shiftId = input.shiftId as string;
      const cycleId = input.cycleId as number;
      const reviewApprove = input.reviewApprove as boolean;
      const reviewReason = input.reviewReason as string;
      
      // Check if previous step was skipped
      if (input.skip === true) {
        return { success: true, message: 'Skipped', next: false };
      }
      
      // Check if review rejected
      if (!reviewApprove) {
        return { success: false, message: `Review rejected: ${reviewReason}`, next: false };
      }
      
      // Check if branch already has this cycle ID (exact trailer match)
      const logResult = runGit(['log', '-n', '50', '--format=%B'], worktreePath);
      if (logResult.success && logResult.stdout.includes(`Mutant-Cycle: ${shiftId}/${cycleId}`)) {
        return { success: true, message: 'Already committed', next: false };
      }
      
      if (testFilesChanged.length === 0) {
        return { success: false, message: 'No test files to commit', next: false };
      }
      
      // Commit to target repo (from worktree)
      const commitMessage = `test: add test for bug cycle-${cycleId} (${bug.file})\n\n${bug.reason}\n\nMutant-Cycle: ${shiftId}/${cycleId}`;
      const addResult = runGit(['add', ...testFilesChanged], worktreePath);
      if (!addResult.success) {
        return { success: false, message: `Git add failed: ${addResult.stderr}`, next: false };
      }
      
      const commitResult = commitChangesInWorktree(worktreePath, commitMessage, testFilesChanged);
      if (!commitResult.success) {
        return { success: false, message: `Git commit failed: ${commitResult.stderr}`, next: false };
      }
      
      return { success: true, message: 'Committed successfully', next: true };
    }
  }));
}