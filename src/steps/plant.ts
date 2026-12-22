import { tool, ToolRegistry, JsonValue, ToolExecutionContext } from '@future-agi/omega-core';
import { runCommand } from '../runner.js';
import { runGit, getChangedFiles, isTestFile, getNonTestChangedFiles, createWorktree, branchExists } from '../git.js';
import { readFileSync, writeFileSync, existsSync, symlinkSync, rmSync, copyFileSync, mkdirSync } from 'fs';
import { join } from 'path';

export interface BugInput {
  file: string;
  originalText: string;
  replacementText: string;
  reason: string;
}

export interface PlantInput {
  bug: BugInput;
  worktreePath: string;
  targetRepo: string;
  targetTestCommand: string[];
  tirionTimeoutSeconds: number;
  shiftId: string;
  cycleId: number;
}

export interface PlantOutput {
  success: boolean;
  bugCaught: boolean;
  message: string;
  next: boolean;
  worktreePath: string;
  branchName: string;
}

export function registerPlantTool(tools: ToolRegistry): void {
  tools.register(tool({
    name: 'plant',
    description: 'Plant the bug in the worktree and run baseline tests',
    inputSchema: {
      type: 'object',
      properties: {
        bug: { type: 'object' },
        worktreePath: { type: 'string' },
        targetRepo: { type: 'string' },
        targetTestCommand: { type: 'array', items: { type: 'string' } },
        tirionTimeoutSeconds: { type: 'number' },
        shiftId: { type: 'string' },
        cycleId: { type: 'number' }
      },
      required: ['bug', 'worktreePath', 'targetRepo', 'targetTestCommand', 'tirionTimeoutSeconds', 'shiftId', 'cycleId']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const bug = input.bug as unknown as BugInput;
      const worktreePath = input.worktreePath as string;
      const targetRepo = input.targetRepo as string;
      const targetTestCommand = input.targetTestCommand as string[];
      const tirionTimeoutSeconds = input.tirionTimeoutSeconds as number;
      const shiftId = input.shiftId as string;
      const cycleId = input.cycleId as number;
      
      const branchName = `cycle-${shiftId}-${cycleId}`;
      
      // Create or reuse worktree
      if (!existsSync(worktreePath)) {
        mkdirSync(worktreePath, { recursive: true });
      }
      
      const wtResult = createWorktree(targetRepo, worktreePath, branchName);
      if (!wtResult.success && !wtResult.stdout.includes('already exists')) {
        return { success: false, bugCaught: false, message: `Worktree creation failed: ${wtResult.stderr}`, next: false, worktreePath, branchName };
      }
      
      // Install dependencies by linking node_modules from target repo
      const targetNodeModules = join(targetRepo, 'node_modules');
      const worktreeNodeModules = join(worktreePath, 'node_modules');
      
      if (existsSync(targetNodeModules)) {
        try {
          if (existsSync(worktreeNodeModules)) {
            rmSync(worktreeNodeModules, { recursive: true, force: true });
          }
          symlinkSync(targetNodeModules, worktreeNodeModules, 'dir');
        } catch {
          const targetPackageJson = join(targetRepo, 'package.json');
          const worktreePackageJson = join(worktreePath, 'package.json');
          if (existsSync(targetPackageJson)) {
            copyFileSync(targetPackageJson, worktreePackageJson);
            const targetLockFile = join(targetRepo, 'package-lock.json');
            const worktreeLockFile = join(worktreePath, 'package-lock.json');
            if (existsSync(targetLockFile)) {
              copyFileSync(targetLockFile, worktreeLockFile);
            }
            
            const depsResult = await runCommand(
              ['npm', 'ci'],
              { cwd: worktreePath, timeoutMs: 120000 }
            );
            
            if (!depsResult.success) {
              return { success: false, bugCaught: false, message: `Dependency install failed: ${depsResult.stderr}`, next: false, worktreePath, branchName };
            }
          }
        }
      } else {
        const targetPackageJson = join(targetRepo, 'package.json');
        const worktreePackageJson = join(worktreePath, 'package.json');
        if (existsSync(targetPackageJson)) {
          copyFileSync(targetPackageJson, worktreePackageJson);
          const targetLockFile = join(targetRepo, 'package-lock.json');
          const worktreeLockFile = join(worktreePath, 'package-lock.json');
          if (existsSync(targetLockFile)) {
            copyFileSync(targetLockFile, worktreeLockFile);
          }
          
          const depsResult = await runCommand(
            ['npm', 'ci'],
            { cwd: worktreePath, timeoutMs: 120000 }
          );
          
          if (!depsResult.success) {
            return { success: false, bugCaught: false, message: `Dependency install failed: ${depsResult.stderr}`, next: false, worktreePath, branchName };
          }
        }
      }
      
      // Run baseline tests
      const baselineResult = await runCommand(
        targetTestCommand,
        { cwd: worktreePath, timeoutMs: tirionTimeoutSeconds * 1000 }
      );
      
      if (!baselineResult.success || baselineResult.timedOut) {
        return { success: false, bugCaught: false, message: `Baseline test failure: ${baselineResult.stderr}`, next: false, worktreePath, branchName };
      }
      
      const filePath = join(worktreePath, bug.file);
      const content = readFileSync(filePath, 'utf-8');
      
      if (!content.includes(bug.originalText)) {
        return { success: false, bugCaught: false, message: 'Original text not found', next: false, worktreePath, branchName };
      }
      
      const occurrences = (content.match(new RegExp(bug.originalText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
      if (occurrences !== 1) {
        return { success: false, bugCaught: false, message: 'Original text not unique', next: false, worktreePath, branchName };
      }
      
      const newContent = content.replace(bug.originalText, () => bug.replacementText);
      writeFileSync(filePath, newContent, 'utf-8');
      
      // Run tests with bug planted
      const testResult = await runCommand(
        targetTestCommand,
        { cwd: worktreePath, timeoutMs: tirionTimeoutSeconds * 1000 }
      );
      
      if (!testResult.success && !testResult.timedOut) {
        // Bug was caught!
        return { success: true, bugCaught: true, message: 'Bug caught by existing tests', next: false, worktreePath, branchName };
      }
      
      if (testResult.timedOut) {
        return { success: false, bugCaught: false, message: 'Test timeout with bug', next: false, worktreePath, branchName };
      }
      
      // Tests passed - bug not caught
      return { success: true, bugCaught: false, message: 'Bug planted, tests pass', next: true, worktreePath, branchName };
    }
  }));
}