import { spawnSync } from 'child_process';
import { join } from 'path';

export interface GitResult {
  success: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
}

export function runGit(args: string[], cwd: string): GitResult {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf-8',
    maxBuffer: 1024 * 1024
  });
  
  return {
    success: result.status === 0,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    code: result.status
  };
}

export function createWorktree(repoPath: string, worktreePath: string, branchName: string): GitResult {
  // Create worktree with new branch
  const result = runGit(['worktree', 'add', '-b', branchName, worktreePath], repoPath);
  return result;
}

export function removeWorktree(repoPath: string, worktreePath: string): GitResult {
  // Remove worktree
  const result = runGit(['worktree', 'remove', '--force', worktreePath], repoPath);
  return result;
}

export function getStatus(repoPath: string): GitResult {
  return runGit(['status', '--porcelain'], repoPath);
}

export function getChangedFiles(repoPath: string): string[] {
  // Use status --porcelain -z --untracked-files=all to get all files without trimming issues
  const result = runGit(['status', '--porcelain', '-z', '--untracked-files=all'], repoPath);
  if (!result.success) return [];
  // Split by null character and filter empty
  return result.stdout.split('\0')
    .filter(f => f.length > 0)
    .map(f => f.slice(3)); // Remove status prefix (e.g., "?? ", " M ") without trimming
}

export function getStagedFiles(repoPath: string): string[] {
  const result = runGit(['diff', '--name-only', '--cached'], repoPath);
  if (!result.success) return [];
  return result.stdout.trim().split('\n').filter(f => f.length > 0);
}

export function isTestFile(filePath: string): boolean {
  const testPatterns = [
    /\.test\.(ts|js|tsx|jsx|mts|mjs|cjs)$/,
    /\.spec\.(ts|js|tsx|jsx|mts|mjs|cjs)$/,
    /^test\//,
    /^tests\//,
    /^__tests__\//,
    /\/test\//,
    /\/tests\//,
    /\/__tests__\//
  ];
  
  return testPatterns.some(pattern => pattern.test(filePath));
}

export function getNonTestChangedFiles(repoPath: string): string[] {
  const changed = getChangedFiles(repoPath);
  const staged = getStagedFiles(repoPath);
  const allFiles = [...new Set([...changed, ...staged])];
  return allFiles.filter(f => !isTestFile(f));
}

export function commitChanges(repoPath: string, message: string, files?: string[]): GitResult {
  // Stage files first if provided
  if (files && files.length > 0) {
    const addResult = runGit(['add', ...files], repoPath);
    if (!addResult.success) {
      return addResult;
    }
  }
  const args = ['commit', '-m', message];
  return runGit(args, repoPath);
}

export function commitChangesInWorktree(worktreePath: string, message: string, files?: string[]): GitResult {
  // Stage files first if provided
  if (files && files.length > 0) {
    const addResult = runGit(['add', ...files], worktreePath);
    if (!addResult.success) {
      return addResult;
    }
  }
  const args = ['commit', '-m', message];
  return runGit(args, worktreePath);
}

export function getDiff(repoPath: string, filePath?: string): GitResult {
  const args = ['diff'];
  if (filePath) {
    args.push(filePath);
  }
  return runGit(args, repoPath);
}

export function getCurrentBranch(repoPath: string): string {
  const result = runGit(['branch', '--show-current'], repoPath);
  return result.stdout.trim();
}

export function branchExists(repoPath: string, branchName: string): boolean {
  const result = runGit(['branch', '--list', branchName], repoPath);
  return result.stdout.trim().length > 0;
}

export function getLog(repoPath: string, maxCount: number = 10): GitResult {
  return runGit(['log', `--oneline`, `-${maxCount}`], repoPath);
}

export function addFiles(repoPath: string, files: string[]): GitResult {
  return runGit(['add', ...files], repoPath);
}

export function checkoutBranch(repoPath: string, branchName: string): GitResult {
  return runGit(['checkout', branchName], repoPath);
}

export function getRemoteUrl(repoPath: string): string {
  const result = runGit(['config', '--get', 'remote.origin.url'], repoPath);
  return result.stdout.trim();
}
