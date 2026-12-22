import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { runGit, removeWorktree, getChangedFiles, isTestFile } from '../src/git.js';
import { existsSync, rmSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

describe('git', () => {
  const testDir = join(process.cwd(), 'test', 'git-test');
  let repoPath: string;
  let worktreePath: string;

  beforeEach(async () => {
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true });
    }
    mkdirSync(testDir, { recursive: true });

    repoPath = join(testDir, 'repo');
    mkdirSync(repoPath);
    runGit(['init'], repoPath);
    runGit(['config', 'user.email', 'test@test.com'], repoPath);
    runGit(['config', 'user.name', 'Test User'], repoPath);

    writeFileSync(join(repoPath, 'file.txt'), 'initial content');
    runGit(['add', '.'], repoPath);
    runGit(['commit', '-m', 'Initial commit'], repoPath);

    worktreePath = join(testDir, 'worktree');
  });

  afterEach(() => {
    if (existsSync(testDir)) {
      rmSync(testDir, { recursive: true });
    }
  });

  it('creates and removes worktree', () => {
    runGit(['worktree', 'add', '-b', 'test-branch', worktreePath], repoPath);
    expect(existsSync(worktreePath)).toBe(true);

    const removeResult = removeWorktree(repoPath, worktreePath);
    expect(removeResult.success).toBe(true);
    expect(existsSync(worktreePath)).toBe(false);
  });

  it('gets changed files', () => {
    writeFileSync(join(repoPath, 'changed.txt'), 'changed');
    const files = getChangedFiles(repoPath);
    expect(files).toContain('changed.txt');
  });

  it('identifies test files', () => {
    expect(isTestFile('test/math.test.ts')).toBe(true);
    expect(isTestFile('src/math.ts')).toBe(false);
    expect(isTestFile('test/math.spec.js')).toBe(true);
    expect(isTestFile('__tests__/math.ts')).toBe(true);
    expect(isTestFile('test/math.ts')).toBe(true);
    expect(isTestFile('src/a.test.mjs')).toBe(true);
    expect(isTestFile('src/a.mjs')).toBe(false);
  });
});