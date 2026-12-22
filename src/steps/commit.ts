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
      return { approved: true, reason: '' };
    }
    return { approved: false, reason: parsed.reason ?? 'Unreadable review' };
  } catch {
    return { approved: false, reason: 'Unreadable review' };
  }
}

async function alreadyCommitted(worktreePath: string, trailer: string): Promise<boolean> {
  const logResult = await runGit(['log', '-n', '50', '--format=%B'], worktreePath);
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
  if (!input.next || input.bug === null) {
    await removeWorktree(input.targetRepo, input.worktreePath);
    return result(input.outcome, input.message, { bug: input.bug });
  }

  const { approved, reason } = parseReview(input.review);
  if (!approved) {
    await removeWorktree(input.targetRepo, input.worktreePath);
    return result('rejected', `Rejected by the Inspector: ${reason}`, {
      bug: input.bug,
      testFiles: input.testFiles,
    });
  }

  const trailer = `Mutant-Cycle: ${input.shiftId}/${input.cycleId}`;
  const isAlreadyCommitted = await alreadyCommitted(input.worktreePath, trailer);

  if (!isAlreadyCommitted) {
    const subject = `test: cover ${input.bug.file}`;
    const body = `${input.bug.reason}\n\n${trailer}`;
    const commitResult = await commitTestFiles(input.worktreePath, input.testFiles, subject, body);
    if (!commitResult.success) {
      await removeWorktree(input.targetRepo, input.worktreePath);
      return result('error', commitResult.stderr, { bug: input.bug, testFiles: input.testFiles });
    }
  }

  await removeWorktree(input.targetRepo, input.worktreePath);
  return result('committed', input.message, { bug: input.bug, testFiles: input.testFiles });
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
        },
        required: ['next', 'outcome', 'message', 'bug', 'testFiles', 'review', 'worktreePath', 'targetRepo', 'shiftId', 'cycleId'],
      },
      execute: async (input: Record<string, JsonValue>): Promise<JsonValue> =>
        toJson(await runCommit(input as unknown as CommitInput)),
    })
  );
}