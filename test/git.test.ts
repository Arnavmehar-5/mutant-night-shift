import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { 
  runGit, 
  createWorktree, 
  removeWorktree, 
  getStatus, 
  getChangedFiles, 
  isTestFile,
  getNonTestChangedFiles,
  commitChanges,
  getDiff
} from '../src/git.js';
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
    
    // Initialize a git repo
    repoPath = join(testDir, 'repo');
    mkdirSync(repoPath);
    runGit(['init'], repoPath);
    runGit(['config', 'user.email', 'test@test.com'], repoPath);
    runGit(['config', 'user.name', 'Test User'], repoPath);
    
    // Create initial commit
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
    const result = createWorktree(repoPath, worktreePath, 'test-branch');
    expect(result.success).toBe(true);
    expect(existsSync(worktreePath)).toBe(true);
    
    const removeResult = removeWorktree(repoPath, worktreePath);
    expect(removeResult.success).toBe(true);
    expect(existsSync(worktreePath)).toBe(false);
  });
  
  it('gets status', () => {
    writeFileSync(join(repoPath, 'new-file.txt'), 'new content');
    const status = getStatus(repoPath);
    expect(status.success).toBe(true);
    expect(status.stdout).toContain('new-file.txt');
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
  });
  
  it('gets non-test changed files', () => {
    // Create src directory first
    mkdirSync(join(repoPath, 'src'), { recursive: true });
    mkdirSync(join(repoPath, 'test'), { recursive: true });
    
    writeFileSync(join(repoPath, 'src/main.ts'), 'code');
    writeFileSync(join(repoPath, 'test/main.test.ts'), 'test');
    
    runGit(['add', '.'], repoPath);
    
    const nonTestFiles = getNonTestChangedFiles(repoPath);
    expect(nonTestFiles).toContain('src/main.ts');
    expect(nonTestFiles).not.toContain('test/main.test.ts');
  });
  
  it('commits changes', () => {
    writeFileSync(join(repoPath, 'commit-test.txt'), 'commit me');
    const result = commitChanges(repoPath, 'Test commit', ['commit-test.txt']);
    expect(result.success).toBe(true);
    
    const log = runGit(['log', '-1', '--oneline'], repoPath);
    expect(log.stdout).toContain('Test commit');
  });
  
  it('gets diff', () => {
    writeFileSync(join(repoPath, 'file.txt'), 'modified content');
    const diff = getDiff(repoPath, 'file.txt');
    expect(diff.success).toBe(true);
    expect(diff.stdout).toContain('modified content');
    expect(diff.stdout).toContain('initial content');
  });
});
