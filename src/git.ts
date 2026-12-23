import { spawnSync } from 'child_process';

const GIT = '/usr/bin/git';

export interface GitResult {
  success: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
}

export function runGit(args: string[], cwd: string): GitResult {
  const result = spawnSync(GIT, args, {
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

export function removeWorktree(repoPath: string, worktreePath: string): GitResult {
  const result = runGit(['worktree', 'remove', '--force', worktreePath], repoPath);
  return result;
}

export function getChangedFiles(repoPath: string): string[] {
  const result = runGit(['status', '--porcelain', '-z', '--untracked-files=all'], repoPath);
  if (!result.success) return [];
  
  const entries = result.stdout.split('\0').filter(f => f.length > 0);
  const files: string[] = [];
  
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const status = entry.slice(0, 2);
    const filePath = entry.slice(3);
    
    if (status[0] === 'R' || status[0] === 'C') {
      files.push(filePath);
      i++;
    } else {
      files.push(filePath);
    }
  }
  
  return files;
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