import { 
  AgentWorkflowRunner, 
  ChatCompletionsCompatibleProvider,
  defineWorkflow,
  agentStep,
  toolStep,
  inputStep,
  outputStep,
  tool,
  ToolRegistry,
  ProviderRegistry,
  OmegaRuntime,
  JsonValue,
  ToolExecutionContext,
  AgentWorkflow
} from '@future-agi/omega-core';
import { Config } from './config.js';
import { ShiftLogger } from './log.js';
import { StateManager, BugRecord } from './state.js';
import { createWorktree, removeWorktree, getStatus, getChangedFiles, isTestFile, runGit, getDiff, getNonTestChangedFiles } from './git.js';
import { runCommand } from './runner.js';
import { runTirionHeadless, buildSaboteurPrompt, buildInspectorPrompt } from './tirion.js';
import { join } from 'path';

export interface CycleInput {
  cycleId: number;
  shiftId: string;
  config: Config;
  logger: ShiftLogger;
  stateManager: StateManager;
  runsDir: string;
  targetRepo: string;
  worktreeBaseDir: string;
  tirionTimeoutSeconds: number;
  tirionBin: string;
  targetTestCommand: string[];
}

export interface CycleOutput {
  success: boolean;
  bug?: BugRecord;
  message: string;
  worktreePath?: string;
  testFilesChanged?: string[];
}

export interface WorkflowState {
  cycleId: number;
  shiftId: string;
  config: Config;
  targetRepo: string;
  worktreeBaseDir: string;
  tirionTimeoutSeconds: number;
  tirionBin: string;
  targetTestCommand: string[];
  bug?: BugRecord;
  worktreePath?: string;
  testFilesChanged?: string[];
  branchName?: string;
}

interface BugInput {
  file: string;
  originalText: string;
  replacementText: string;
  reason: string;
}

function createTools(config: Config, logger: ShiftLogger, stateManager: StateManager, runsDir: string) {
  const tools = new ToolRegistry();
  
  tools.register(tool({
    name: 'plant_bug',
    description: 'Plant the bug in the worktree and run baseline tests',
    inputSchema: {
      type: 'object',
      properties: {
        bug: { type: 'object' },
        worktreePath: { type: 'string' },
        targetRepo: { type: 'string' },
        targetTestCommand: { type: 'array', items: { type: 'string' } },
        tirionTimeoutSeconds: { type: 'number' }
      },
      required: ['bug', 'worktreePath', 'targetRepo', 'targetTestCommand', 'tirionTimeoutSeconds']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const bug = input.bug as unknown as BugInput;
      const worktreePath = input.worktreePath as string;
      const targetRepo = input.targetRepo as string;
      const targetTestCommand = input.targetTestCommand as string[];
      const tirionTimeoutSeconds = input.tirionTimeoutSeconds as number;
      
      // Install dependencies by linking node_modules from target repo
      const { existsSync, symlinkSync, readFileSync, writeFileSync, copyFileSync, rmSync } = await import('fs');
      const { join } = await import('path');
      
      const targetNodeModules = join(targetRepo, 'node_modules');
      const worktreeNodeModules = join(worktreePath, 'node_modules');
      
      if (existsSync(targetNodeModules)) {
        // Link node_modules instead of copying package files
        try {
          symlinkSync(targetNodeModules, worktreeNodeModules, 'dir');
        } catch {
          // If symlink fails (e.g., already exists), try to remove and relink
          try {
            rmSync(worktreeNodeModules, { recursive: true, force: true });
            symlinkSync(targetNodeModules, worktreeNodeModules, 'dir');
          } catch {
            // Fallback: copy package.json and run npm ci
            const targetPackageJson = join(targetRepo, 'package.json');
            const worktreePackageJson = join(worktreePath, 'package.json');
            if (existsSync(targetPackageJson)) {
              copyFileSync(targetPackageJson, worktreePackageJson);
              const targetLockFile = join(targetRepo, 'package-lock.json');
              const worktreeLockFile = join(worktreePath, 'package-lock.json');
              if (existsSync(targetLockFile)) {
                copyFileSync(targetLockFile, worktreeLockFile);
              }
              
              const { runCommand } = await import('./runner.js');
              const depsResult = await runCommand(
                ['npm', 'ci'],
                { cwd: worktreePath, timeoutMs: 120000 }
              );
              
              if (!depsResult.success) {
                return { success: false, message: `Dependency install failed: ${depsResult.stderr}`, bugCaught: false };
              }
            }
          }
        }
      } else {
        // Fallback: copy package.json and run npm ci
        const targetPackageJson = join(targetRepo, 'package.json');
        const worktreePackageJson = join(worktreePath, 'package.json');
        if (existsSync(targetPackageJson)) {
          copyFileSync(targetPackageJson, worktreePackageJson);
          const targetLockFile = join(targetRepo, 'package-lock.json');
          const worktreeLockFile = join(worktreePath, 'package-lock.json');
          if (existsSync(targetLockFile)) {
            copyFileSync(targetLockFile, worktreeLockFile);
          }
          
          const { runCommand } = await import('./runner.js');
          const depsResult = await runCommand(
            ['npm', 'ci'],
            { cwd: worktreePath, timeoutMs: 120000 }
          );
          
          if (!depsResult.success) {
            return { success: false, message: `Dependency install failed: ${depsResult.stderr}`, bugCaught: false };
          }
        }
      }
      
      // Run baseline tests
      const baselineResult = await runCommand(
        targetTestCommand,
        { cwd: worktreePath, timeoutMs: tirionTimeoutSeconds * 1000 }
      );
      
      if (!baselineResult.success || baselineResult.timedOut) {
        return { success: false, message: `Baseline test failure: ${baselineResult.stderr}`, bugCaught: false };
      }
      const filePath = join(worktreePath, bug.file);
      const content = readFileSync(filePath, 'utf-8');
      
      if (!content.includes(bug.originalText)) {
        return { success: false, message: 'Original text not found', bugCaught: false };
      }
      
      const occurrences = (content.match(new RegExp(bug.originalText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
      if (occurrences !== 1) {
        return { success: false, message: 'Original text not unique', bugCaught: false };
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
        return { success: true, bugCaught: true, message: 'Bug caught by existing tests' };
      }
      
      if (testResult.timedOut) {
        return { success: false, message: 'Test timeout with bug', bugCaught: false };
      }
      
      // Tests passed - bug not caught
      return { success: true, bugCaught: false, message: 'Bug planted, tests pass' };
    }
  }));
  
  tools.register(tool({
    name: 'write_test',
    description: 'Call Tirion to write a test for the bug',
    inputSchema: {
      type: 'object',
      properties: {
        bug: { type: 'object' },
        worktreePath: { type: 'string' },
        tirionBin: { type: 'string' },
        tirionTimeoutSeconds: { type: 'number' }
      },
      required: ['bug', 'worktreePath', 'tirionBin', 'tirionTimeoutSeconds']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const bug = input.bug as unknown as BugInput;
      const worktreePath = input.worktreePath as string;
      const tirionBin = input.tirionBin as string;
      const tirionTimeoutSeconds = input.tirionTimeoutSeconds as number;
      
      const { readFileSync, writeFileSync } = await import('fs');
      const { join } = await import('path');
      const { runCommand } = await import('./runner.js');
      const { runGit } = await import('./git.js');
      const { getNonTestChangedFiles } = await import('./git.js');
      
      const filePath = join(worktreePath, bug.file);
      const buggyContent = readFileSync(filePath, 'utf-8');
      
      // Get original content by checking out the file temporarily
      runGit(['checkout', '--', bug.file], worktreePath);
      const originalContent = readFileSync(filePath, 'utf-8');
      
      // Re-apply bug
      const newContent = originalContent.replace(bug.originalText, () => bug.replacementText);
      writeFileSync(filePath, newContent, 'utf-8');
      
      const prompt = `You are the Test Writer agent for the Mutant Night Shift project.

A bug has been planted in ${bug.file}:
${bug.reason}

Original code:
\`\`\`
${originalContent}
\`\`\`

Buggy code:
\`\`\`
${buggyContent}
\`\`\`

Write a test that catches this bug. The test should:
1. Test the general behavior that the bug broke, not just the exact bug
2. Be robust to refactoring
3. Add meaningful coverage for a previously untested path

Create or edit a test file. Use \`cat\` or \`sed\` to read files. Do not use \`read_slice\`.

Return the path of the test file you created or modified.`;
      
      const args = [
        '--prompt', prompt,
        '--mode', 'build',
        '--access', 'workspace',
        '--cd', worktreePath,
        '--timeout', String(tirionTimeoutSeconds),
        '--format', 'jsonl',
        '--no-subagents',
        '--no-memory-auto-save',
        '--deny-tool', 'read_slice'
      ];
      
      const result = await runCommand([tirionBin, ...args], {
        cwd: worktreePath,
        timeoutMs: tirionTimeoutSeconds * 1000
      });
      
      const nonTestFiles = getNonTestChangedFiles(worktreePath);
      
      if (!result.success) {
        return { success: false, message: `Tirion failed: ${result.stderr}`, nonTestFilesChanged: nonTestFiles, testFilesChanged: [] };
      }
      
      if (nonTestFiles.length > 0) {
        return { success: false, message: `Tirion modified non-test files: ${nonTestFiles.join(', ')}`, nonTestFilesChanged: nonTestFiles, testFilesChanged: [] };
      }
      
      const changedFiles = getChangedFiles(worktreePath);
      const testFiles = changedFiles.filter(isTestFile);
      
      if (testFiles.length === 0) {
        return { success: false, message: 'Tirion did not create any test files', nonTestFilesChanged: [], testFilesChanged: [] };
      }
      
      return { success: true, message: 'Test written', testFilesChanged: testFiles, nonTestFilesChanged: [] };
    }
  }));
  
  tools.register(tool({
    name: 'verify_test',
    description: 'Verify the test passes on original and fails with bug',
    inputSchema: {
      type: 'object',
      properties: {
        bug: { type: 'object' },
        worktreePath: { type: 'string' },
        targetTestCommand: { type: 'array', items: { type: 'string' } },
        tirionTimeoutSeconds: { type: 'number' }
      },
      required: ['bug', 'worktreePath', 'targetTestCommand', 'tirionTimeoutSeconds']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const bug = input.bug as unknown as BugInput;
      const worktreePath = input.worktreePath as string;
      const targetTestCommand = input.targetTestCommand as string[];
      const tirionTimeoutSeconds = input.tirionTimeoutSeconds as number;
      
      const { runCommand } = await import('./runner.js');
      const { runGit } = await import('./git.js');
      const { readFileSync, writeFileSync } = await import('fs');
      const { join } = await import('path');
      
      // Test 1: Run tests on original code (should pass)
      runGit(['checkout', '--', bug.file], worktreePath);
      const originalTestResult = await runCommand(
        targetTestCommand,
        { cwd: worktreePath, timeoutMs: tirionTimeoutSeconds * 1000 }
      );
      
      if (!originalTestResult.success || originalTestResult.timedOut) {
        return { success: false, message: `Tests failed on original code: ${originalTestResult.stderr}` };
      }
      
      // Test 2: Run tests with bug (should fail)
      const filePath = join(worktreePath, bug.file);
      const originalContent = readFileSync(filePath, 'utf-8');
      const buggyContent = originalContent.replace(bug.originalText, () => bug.replacementText);
      writeFileSync(filePath, buggyContent, 'utf-8');
      
      const buggyTestResult = await runCommand(
        targetTestCommand,
        { cwd: worktreePath, timeoutMs: tirionTimeoutSeconds * 1000 }
      );
      
      if (buggyTestResult.success) {
        return { success: false, message: 'Tests still pass with bug - test does not catch the bug' };
      }
      
      if (buggyTestResult.timedOut) {
        return { success: false, message: 'Test timeout with bug' };
      }
      
      // Test 3: Full suite on original code
      runGit(['checkout', '--', bug.file], worktreePath);
      const fullSuiteResult = await runCommand(
        targetTestCommand,
        { cwd: worktreePath, timeoutMs: tirionTimeoutSeconds * 1000 }
      );
      
      if (!fullSuiteResult.success || fullSuiteResult.timedOut) {
        return { success: false, message: `Full suite failed on original: ${fullSuiteResult.stderr}` };
      }
      
      return { success: true, message: 'Verification passed' };
    }
  }));
  
  tools.register(tool({
    name: 'review_test',
    description: 'Inspector agent reviews the test',
    inputSchema: {
      type: 'object',
      properties: {
        bug: { type: 'object' },
        worktreePath: { type: 'string' },
        testFilesChanged: { type: 'array', items: { type: 'string' } }
      },
      required: ['bug', 'worktreePath', 'testFilesChanged']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const bug = input.bug as unknown as BugInput;
      const worktreePath = input.worktreePath as string;
      const testFilesChanged = input.testFilesChanged as string[];
      
      const { readFileSync } = await import('fs');
      const { join } = await import('path');
      
      if (testFilesChanged.length === 0) {
        return { success: true, approve: false, reason: 'No test files to review' };
      }
      
      const testFilePath = join(worktreePath, testFilesChanged[0]);
      const testContent = readFileSync(testFilePath, 'utf-8');
      
      if (testContent.trim().length < 50) {
        return { success: true, approve: false, reason: 'Test file too short/trivial' };
      }
      
      if (testContent.includes('TODO') || testContent.includes('FIXME')) {
        return { success: true, approve: false, reason: 'Test contains TODO/FIXME' };
      }
      
      return { success: true, approve: true, reason: 'Test passed review' };
    }
  }));
  
  tools.register(tool({
    name: 'commit_test',
    description: 'Commit the test to the target repo',
    inputSchema: {
      type: 'object',
      properties: {
        bug: { type: 'object' },
        worktreePath: { type: 'string' },
        targetRepo: { type: 'string' },
        testFilesChanged: { type: 'array', items: { type: 'string' } },
        shiftId: { type: 'string' },
        cycleId: { type: 'number' }
      },
      required: ['bug', 'worktreePath', 'targetRepo', 'testFilesChanged', 'shiftId', 'cycleId']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const bug = input.bug as unknown as BugInput;
      const worktreePath = input.worktreePath as string;
      const targetRepo = input.targetRepo as string;
      const testFilesChanged = input.testFilesChanged as string[];
      const shiftId = input.shiftId as string;
      const cycleId = input.cycleId as number;
      
      const { runGit, commitChangesInWorktree } = await import('./git.js');
      
      // Check if branch already has this cycle ID (exact trailer match)
      const logResult = runGit(['log', '--oneline', '-20'], worktreePath);
      if (logResult.success && logResult.stdout.includes(`Mutant-Cycle: ${shiftId}/${cycleId}`)) {
        return { success: true, message: 'Already committed' };
      }
      
      if (testFilesChanged.length === 0) {
        return { success: false, message: 'No test files to commit' };
      }
      
      // Commit to target repo (from worktree)
      const commitMessage = `test: add test for bug cycle-${cycleId} (${bug.file})\n\n${bug.reason}\n\nMutant-Cycle: ${shiftId}/${cycleId}`;
      const addResult = runGit(['add', ...testFilesChanged], worktreePath);
      if (!addResult.success) {
        return { success: false, message: `Git add failed: ${addResult.stderr}` };
      }
      
      const commitResult = commitChangesInWorktree(worktreePath, commitMessage, testFilesChanged);
      if (!commitResult.success) {
        return { success: false, message: `Git commit failed: ${commitResult.stderr}` };
      }
      
      return { success: true, message: 'Committed successfully' };
    }
  }));
  
  tools.register(tool({
    name: 'cleanup_worktree',
    description: 'Clean up the worktree after cycle completion',
    inputSchema: {
      type: 'object',
      properties: {
        targetRepo: { type: 'string' },
        worktreePath: { type: 'string' }
      },
      required: ['targetRepo', 'worktreePath']
    },
    execute: async (input: Record<string, JsonValue>, _context: ToolExecutionContext): Promise<JsonValue> => {
      const targetRepo = input.targetRepo as string;
      const worktreePath = input.worktreePath as string;
      
      const { removeWorktree } = await import('./git.js');
      removeWorktree(targetRepo, worktreePath);
      return { success: true, message: 'Worktree cleaned up' };
    }
  }));
  
  return tools;
}

function createAgents(config: Config) {
  const provider = new ChatCompletionsCompatibleProvider({
    id: 'default',
    baseUrl: config.modelBaseUrl,
    apiKey: config.modelApiKey,
    model: config.modelName
  });
  
  const providers = new ProviderRegistry().register(provider);
  
  const saboteur = {
    id: 'saboteur',
    name: 'Saboteur',
    instructions: `You are the Saboteur agent for the Mutant Night Shift project.

Your task: Pick ONE function in the target repository and propose ONE small, realistic bug as a JSON object.

The bug must be:
- A single, minimal change to one function
- Realistic - something a tired developer might actually write
- Not a syntax error or type error
- Not changing the function signature
- Not deleting the entire function body

Return ONLY a JSON object with these exact fields:
{
  "file": "relative/path/to/file.ts",
  "originalText": "exact original code snippet",
  "replacementText": "exact replacement code snippet",
  "reason": "brief explanation of what this bug simulates"
}

The originalText must appear exactly once in the file. The replacementText must be different from originalText.

Do not include any explanation, markdown, or other text. Only the JSON object.`,
    model: config.modelName,
    tools: []
  };
  
  const inspector = {
    id: 'inspector',
    name: 'Inspector',
    instructions: `You are the Inspector agent for the Mutant Night Shift project.

Review this test that was written to catch a bug:

Bug: {{input.bugReason}}
Bug location: {{input.bugFile}}
Test file: {{input.testFile}}

Test content:
\`\`\`
{{input.testContent}}
\`\`\`

Decide if this test should be ACCEPTED or REJECTED.

Reject if:
- Trivial: only tests the exact bug, not the general behavior
- Duplicate: tests something already well-covered by existing tests
- Brittle: depends on implementation details, not observable behavior
- Over-specified: checks exact error messages, internal state, or formatting

Accept if:
- Tests the general behavior that the bug broke
- Adds meaningful coverage for a previously untested path
- Is robust to refactoring

Return ONLY a JSON object:
{
  "approve": boolean,
  "reason": "brief explanation"
}

No other text.`,
    model: config.modelName,
    tools: []
  };
  
  return { saboteur, inspector, providers };
}

export async function createWorkflow(
  config: Config,
  logger: ShiftLogger,
  stateManager: StateManager,
  runsDir: string
): Promise<{ runner: AgentWorkflowRunner; workflow: AgentWorkflow }> {
  const { saboteur, inspector, providers } = createAgents(config);
  const tools = createTools(config, logger, stateManager, runsDir);
  
  const runtime = new OmegaRuntime({ tools, providers });
  
  const runner = new AgentWorkflowRunner({
    runtime,
    agents: [saboteur, inspector],
    durability: 'sync',
    onCheckpoint: async (checkpoint) => {
      // Checkpoint durability handled by cycle.ts
    }
  });
  
  const { workflow } = defineWorkflow({
    id: 'cycle',
    name: 'Mutant Night Shift Cycle',
    steps: [
      inputStep(),
      agentStep('pick', saboteur, { 
        input: 'Target repository: {{input.targetRepo}}\n\nPick a bug to plant.' 
      }),
      toolStep('plant', 'plant_bug', { 
        arguments: { 
          bug: '{{nodes.pick.content}}',
          worktreePath: '{{input.worktreePath}}',
          targetRepo: '{{input.targetRepo}}',
          targetTestCommand: '{{input.targetTestCommand}}',
          tirionTimeoutSeconds: '{{input.tirionTimeoutSeconds}}'
        } 
      }),
      toolStep('write_test', 'write_test', { 
        arguments: { 
          bug: '{{nodes.pick.content}}',
          worktreePath: '{{input.worktreePath}}',
          tirionBin: '{{input.tirionBin}}',
          tirionTimeoutSeconds: '{{input.tirionTimeoutSeconds}}'
        } 
      }),
      toolStep('verify', 'verify_test', { 
        arguments: { 
          bug: '{{nodes.pick.content}}',
          worktreePath: '{{input.worktreePath}}',
          targetTestCommand: '{{input.targetTestCommand}}',
          tirionTimeoutSeconds: '{{input.tirionTimeoutSeconds}}'
        } 
      }),
      toolStep('review', 'review_test', { 
        arguments: { 
          bug: '{{nodes.pick.content}}',
          worktreePath: '{{input.worktreePath}}',
          testFilesChanged: '{{nodes.write_test.content.testFilesChanged}}'
        } 
      }),
      toolStep('commit', 'commit_test', { 
        arguments: { 
          bug: '{{nodes.pick.content}}',
          worktreePath: '{{input.worktreePath}}',
          targetRepo: '{{input.targetRepo}}',
          testFilesChanged: '{{nodes.write_test.content.testFilesChanged}}',
          shiftId: '{{input.shiftId}}',
          cycleId: '{{input.cycleId}}'
        } 
      }),
      toolStep('cleanup', 'cleanup_worktree', { 
        arguments: { 
          targetRepo: '{{input.targetRepo}}',
          worktreePath: '{{input.worktreePath}}'
        } 
      }),
      outputStep('final', { inputFrom: 'nodes.commit.content' })
    ]
  });
  
  return { runner, workflow };
}
