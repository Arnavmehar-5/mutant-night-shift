import { tool, type ToolRegistry, type JsonValue } from '@future-agi/omega-core';
import { runGit } from '../git.js';
import { readFileSync, writeFileSync, existsSync, symlinkSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { runTests, result, type Bug, type StepResult, toJson } from './types.js';

interface PlantInput {
  proposal: string;
  file: string;
  source: string;
  worktreePath: string;
  branchName: string;
  targetRepo: string;
  targetTestCommand: string[];
  tirionTimeoutSeconds: number;
}

function parseProposal(proposal: string, file: string): Bug | null {
  const firstBrace = proposal.indexOf('{');
  const lastBrace = proposal.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }
  const jsonText = proposal.slice(firstBrace, lastBrace + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as Record<string, unknown>).file !== 'string' ||
    typeof (parsed as Record<string, unknown>).originalText !== 'string' ||
    typeof (parsed as Record<string, unknown>).replacementText !== 'string' ||
    typeof (parsed as Record<string, unknown>).reason !== 'string'
  ) {
    return null;
  }
  const bug = parsed as Bug;
  if (bug.originalText === '' || bug.originalText === bug.replacementText) {
    return null;
  }
  if (bug.file !== file) {
    return null;
  }
  return bug;
}

function checkUniqueOccurrence(source: string, originalText: string): boolean {
  const parts = source.split(originalText);
  return parts.length === 2;
}

async function setupWorktree(
  worktreePath: string,
  branchName: string,
  targetRepo: string
): Promise<string | null> {
  const parentDir = dirname(worktreePath);
  mkdirSync(parentDir, { recursive: true });

  if (existsSync(worktreePath)) {
    const checkoutResult = runGit(['checkout', '--', '.'], worktreePath);
    if (!checkoutResult.success) {
      return 'Worktree checkout failed';
    }
    return null;
  }

  const branchExistsResult = runGit(['branch', '--list', branchName], targetRepo);
  const branchExists = branchExistsResult.success && branchExistsResult.stdout.trim() !== '';

  let worktreeResult;
  if (branchExists) {
    worktreeResult = runGit(['worktree', 'add', worktreePath, branchName], targetRepo);
  } else {
    worktreeResult = runGit(['worktree', 'add', '-b', branchName, worktreePath], targetRepo);
  }

  if (!worktreeResult.success) {
    return `Worktree creation failed: ${worktreeResult.stderr}`;
  }
  return null;
}

async function linkNodeModules(targetRepo: string, worktreePath: string): Promise<void> {
  const targetNodeModules = join(targetRepo, 'node_modules');
  const worktreeNodeModules = join(worktreePath, 'node_modules');
  if (existsSync(targetNodeModules) && !existsSync(worktreeNodeModules)) {
    try {
      symlinkSync(targetNodeModules, worktreeNodeModules, 'dir');
    } catch {
      // Ignore symlink errors
    }
  }
}

export function registerPlantTool(tools: ToolRegistry): void {
  tools.register(
    tool({
      name: 'plant',
      description: 'Plant the bug in the worktree and run tests',
      inputSchema: {
        type: 'object',
        properties: {
          proposal: { type: 'string' },
          file: { type: 'string' },
          source: { type: 'string' },
          worktreePath: { type: 'string' },
          branchName: { type: 'string' },
          targetRepo: { type: 'string' },
          targetTestCommand: { type: 'array', items: { type: 'string' } },
          tirionTimeoutSeconds: { type: 'number' },
        },
        required: [
          'proposal',
          'file',
          'source',
          'worktreePath',
          'branchName',
          'targetRepo',
          'targetTestCommand',
          'tirionTimeoutSeconds',
        ],
      },
      execute: async (input: Record<string, JsonValue>): Promise<JsonValue> => {
        const proposal = input.proposal as string;
        const file = input.file as string;
        const source = input.source as string;
        const worktreePath = input.worktreePath as string;
        const branchName = input.branchName as string;
        const targetRepo = input.targetRepo as string;
        const targetTestCommand = input.targetTestCommand as string[];
        const tirionTimeoutSeconds = input.tirionTimeoutSeconds as number;

        try {
          const bug = parseProposal(proposal, file);
          if (!bug) {
            return toJson(result('invalid', 'Invalid proposal'));
          }

          if (!checkUniqueOccurrence(source, bug.originalText)) {
            return toJson(result('invalid', 'Original text not unique'));
          }

          const worktreeError = await setupWorktree(worktreePath, branchName, targetRepo);
          if (worktreeError) {
            return toJson(result('error', worktreeError));
          }

          await linkNodeModules(targetRepo, worktreePath);

          const baselineResult = await runTests(targetTestCommand, worktreePath, tirionTimeoutSeconds);
          if (baselineResult !== 'pass') {
            return toJson(result('error', 'Baseline tests failed'));
          }

          const filePath = join(worktreePath, bug.file);
          const currentSource = readFileSync(filePath, 'utf-8');
          const buggedSource = currentSource.replace(bug.originalText, () => bug.replacementText);
          writeFileSync(filePath, buggedSource, 'utf-8');

          const testResult = await runTests(targetTestCommand, worktreePath, tirionTimeoutSeconds);

          // ALWAYS restore the original text
          writeFileSync(filePath, currentSource, 'utf-8');

          if (testResult === 'fail') {
            return toJson(result('caught', 'Bug caught by tests', { bug, next: false }));
          }
          if (testResult === 'error') {
            return toJson(result('error', 'Test execution error'));
          }
          // testResult === 'pass'
          return toJson(result('continue', 'Bug planted, tests pass', { bug, next: true }));
        } catch (err) {
          return toJson(result('error', err instanceof Error ? err.message : 'Unknown error'));
        }
      },
    })
  );
}