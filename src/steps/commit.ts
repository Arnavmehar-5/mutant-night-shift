import { tool, type ToolRegistry, type JsonValue } from '@future-agi/omega-core';
import { type StepResult, result, type Bug, toJson } from './types.js';
import { runGit, removeWorktree } from '../git.js';

export interface CommitInput {
  next: boolean;
  outcome: StepResult['outcome'];
  message: string;
  bug: Bug | null;
  testFiles: string[];
  review: string;
  worktreePath: string;
  targetRepo: string;
  shiftId: string;
  cycleId: number;
  branchName: string;
}

function parseReview(text: string): { approved: boolean; reason: string } {
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return { approved: false, reason: 'Unreadable review' };
  }
  const jsonText = text.slice(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(jsonText);
    if (parsed.approve === true) {
      return { approved: true, reason: String(parsed.reason ?? 'No reason given') };
    }
    return { approved: false, reason: String(parsed.reason ?? 'No reason given') };
  } catch {
    return { approved: false, reason: 'Unreadable review' };
  }
}

function alreadyCommitted(targetRepo: string, branchName: string, trailer: string): boolean {
  const logResult = runGit(['log', '-n', '50', '--format=%B', branchName, '--'], targetRepo);
  if (!logResult.success) {
    return false;
  }
  const lines = logResult.stdout.split('\n');
  return lines.some((line) => line === trailer);
}

async function commitTestFiles(
  worktreePath: string,
  testFiles: string[],
  subject: string,
  body: string
): Promise<{ success: boolean; stderr: string }> {
  const addResult = await runGit(['add', '--', ...testFiles], worktreePath);
  if (!addResult.success) {
    return { success: false, stderr: addResult.stderr };
  }
  const commitResult = await runGit(['commit', '-m', subject, '-m', body], worktreePath);
  if (!commitResult.success) {
    return { success: false, stderr: commitResult.stderr };
  }
  return { success: true, stderr: '' };
}

async function runCommit(input: CommitInput): Promise<StepResult> {
  try {
    if (!input.next || input.bug === null) {
      removeWorktree(input.targetRepo, input.worktreePath);
      return result(input.outcome, input.message, { bug: input.bug });
    }

    const { approved, reason } = parseReview(input.review);
    if (!approved) {
      removeWorktree(input.targetRepo, input.worktreePath);
      return result('rejected', `Rejected by the Inspector: ${reason}`, {
        bug: input.bug,
        testFiles: input.testFiles,
      });
    }

    const trailer = `Mutant-Cycle: ${input.shiftId}/${input.cycleId}`;
    const isAlreadyCommitted = alreadyCommitted(input.targetRepo, input.branchName, trailer);

    if (!isAlreadyCommitted) {
      const subject = `test: cover ${input.bug.file}`;
      const body = `${input.bug.reason}\n\n${trailer}`;
      const commitResult = await commitTestFiles(input.worktreePath, input.testFiles, subject, body);
      if (!commitResult.success) {
        removeWorktree(input.targetRepo, input.worktreePath);
        return result('error', commitResult.stderr, { bug: input.bug, testFiles: input.testFiles });
      }
    }

    removeWorktree(input.targetRepo, input.worktreePath);
    return result('committed', 'Committed on ' + input.branchName + '. Inspector: ' + reason, { bug: input.bug, testFiles: input.testFiles });
  } catch (error) {
    return result('error', String(error), { bug: input.bug });
  }
}

export function registerCommitTool(tools: ToolRegistry): void {
  tools.register(
    tool({
      name: 'commit',
      description: 'Commit test files in the worktree with mutant cycle trailer',
      inputSchema: {
        type: 'object',
        properties: {
          next: { type: 'boolean' },
          outcome: { type: 'string' },
          message: { type: 'string' },
          bug: { type: ['object', 'null'] },
          testFiles: { type: 'array', items: { type: 'string' } },
          review: { type: 'string' },
          worktreePath: { type: 'string' },
          targetRepo: { type: 'string' },
          shiftId: { type: 'string' },
          cycleId: { type: 'number' },
          branchName: { type: 'string' },
        },
        required: ['next', 'outcome', 'message', 'bug', 'testFiles', 'review', 'worktreePath', 'targetRepo', 'shiftId', 'cycleId', 'branchName'],
      },
      execute: async (input: Record<string, JsonValue>): Promise<JsonValue> =>
        toJson(await runCommit(input as unknown as CommitInput)),
    })
  );
}