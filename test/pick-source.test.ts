import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickSourceFile } from '../src/pick-source.js';

let repoPath: string;

function writeFile(relativePath: string, content: string): void {
  writeFileSync(join(repoPath, relativePath), content);
}

function gitInit(): void {
  execFileSync('git', ['init'], { cwd: repoPath, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: repoPath, stdio: 'ignore' });
}

function makeComment(length: number): string {
  return '// ' + 'x'.repeat(Math.max(0, length - 3));
}

beforeEach(() => {
  repoPath = mkdtempSync(join(tmpdir(), 'pick-source-'));
  mkdirSync(join(repoPath, 'src/lib'), { recursive: true });
  mkdirSync(join(repoPath, 'test'), { recursive: true });
  writeFile('src/lib/a.js', makeComment(300));
  writeFile('src/lib/b.js', makeComment(300));
  writeFile('src/index.js', makeComment(300));
  writeFile('src/lib/tiny.js', 'x');
  writeFile('src/lib/huge.js', makeComment(13000));
  writeFile('test/a.test.js', makeComment(300));
  writeFile('src/types.d.ts', makeComment(300));
  gitInit();
});

afterEach(() => {
  rmSync(repoPath, { recursive: true, force: true });
});

describe('pickSourceFile', () => {
  it('returns src/lib/a.js for cycle 1 with sourceDir src/lib', () => {
    expect(pickSourceFile(repoPath, 1, 'src/lib')).toBe('src/lib/a.js');
  });

  it('returns src/lib/b.js for cycle 2 with sourceDir src/lib', () => {
    expect(pickSourceFile(repoPath, 2, 'src/lib')).toBe('src/lib/b.js');
  });

  it('returns src/lib/a.js again for cycle 3 with sourceDir src/lib', () => {
    expect(pickSourceFile(repoPath, 3, 'src/lib')).toBe('src/lib/a.js');
  });

  it('returns same results with trailing slash in sourceDir', () => {
    expect(pickSourceFile(repoPath, 1, 'src/lib/')).toBe('src/lib/a.js');
    expect(pickSourceFile(repoPath, 2, 'src/lib/')).toBe('src/lib/b.js');
    expect(pickSourceFile(repoPath, 3, 'src/lib/')).toBe('src/lib/a.js');
  });

  it('returns src/index.js, src/lib/a.js, src/lib/b.js for cycles 1-3 without sourceDir', () => {
    expect(pickSourceFile(repoPath, 1)).toBe('src/index.js');
    expect(pickSourceFile(repoPath, 2)).toBe('src/lib/a.js');
    expect(pickSourceFile(repoPath, 3)).toBe('src/lib/b.js');
  });

  it('returns null for unknown sourceDir', () => {
    expect(pickSourceFile(repoPath, 1, 'unknown')).toBeNull();
    expect(pickSourceFile(repoPath, 1, 'src/unknown')).toBeNull();
  });
});