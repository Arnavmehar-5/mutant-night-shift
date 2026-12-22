import { 
  AgentWorkflowRunner, 
  defineWorkflow,
  agentStep,
  toolStep,
  inputStep,
  outputStep,
  ToolRegistry,
  ProviderRegistry,
  OmegaRuntime,
  JsonValue,
  AgentWorkflow,
  AgentSpec,
  AgentWorkflowCheckpoint
} from '@future-agi/omega-core';
import { Config } from './config.js';
import { registerPlantTool } from './steps/plant.js';
import { registerWriteTestTool } from './steps/write-test.js';
import { registerVerifyTool } from './steps/verify.js';
import { registerCommitTool } from './steps/commit.js';
import { createAgents } from './agents.js';

export interface CycleInput {
  cycleId: number;
  shiftId: string;
  targetRepo: string;
  targetTestCommand: string[];
  tirionBin: string;
  tirionTimeoutSeconds: number;
  worktreePath: string;
  branchName: string;
  file: string;
  source: string;
  tried: string[];
}

export interface CycleOutput {
  success: boolean;
  bug?: {
    id: string;
    file: string;
    originalText: string;
    replacementText: string;
    reason: string;
    attempts: number;
    status: 'pending' | 'caught' | 'needs-human' | 'test-written' | 'verified' | 'committed' | 'rejected';
    cycleId: number;
    createdAt: string;
    updatedAt: string;
  };
  message: string;
  worktreePath?: string;
  testFilesChanged?: string[];
  reviewApprove?: boolean;
  reviewReason?: string;
}

export function createWorkflow(
  config: Config,
  logger: any,
  stateManager: any,
  runsDir: string
): { runner: AgentWorkflowRunner; workflow: AgentWorkflow } {
  const { saboteur, inspector, providers } = createAgents(config);
  
  const tools = new ToolRegistry();
  registerPlantTool(tools);
  registerWriteTestTool(tools);
  registerVerifyTool(tools);
  registerCommitTool(tools);
  
  const runtime = new OmegaRuntime({ tools, providers });
  
  const runner = new AgentWorkflowRunner({
    runtime,
    agents: [saboteur, inspector],
    durability: 'sync',
    onCheckpoint: async (checkpoint: AgentWorkflowCheckpoint) => {
      // Checkpoint durability handled by cycle.ts
    }
  });
  
  const { workflow } = defineWorkflow({
    id: 'cycle',
    name: 'Mutant Night Shift cycle',
    steps: [
      inputStep(),
      agentStep('pick', saboteur, { 
        input: 'File: {{input.file}}\n{{input.source}}\n{{input.tried}}' 
      }),
      toolStep('plant', 'plant', { 
        arguments: { 
          proposal: '{{nodes.pick.content}}',
          file: '{{input.file}}',
          source: '{{input.source}}',
          worktreePath: '{{input.worktreePath}}',
          branchName: '{{input.branchName}}',
          targetRepo: '{{input.targetRepo}}',
          targetTestCommand: '{{input.targetTestCommand}}',
          tirionTimeoutSeconds: '{{input.tirionTimeoutSeconds}}'
        } 
      }),
      toolStep('write_test', 'write_test', { 
        arguments: { 
          next: '{{nodes.plant.content.next}}',
          outcome: '{{nodes.plant.content.outcome}}',
          message: '{{nodes.plant.content.message}}',
          bug: '{{nodes.plant.content.bug}}',
          worktreePath: '{{input.worktreePath}}',
          tirionBin: '{{input.tirionBin}}',
          tirionTimeoutSeconds: '{{input.tirionTimeoutSeconds}}'
        } 
      }),
      toolStep('verify', 'verify', { 
        arguments: { 
          next: '{{nodes.write_test.content.next}}',
          outcome: '{{nodes.write_test.content.outcome}}',
          message: '{{nodes.write_test.content.message}}',
          bug: '{{nodes.write_test.content.bug}}',
          testFiles: '{{nodes.write_test.content.testFiles}}',
          worktreePath: '{{input.worktreePath}}',
          targetTestCommand: '{{input.targetTestCommand}}',
          tirionTimeoutSeconds: '{{input.tirionTimeoutSeconds}}'
        } 
      }),
      agentStep('review', inspector, { 
        input: 'Outcome so far: {{nodes.verify.content.message}}\nNew test:\n{{nodes.verify.content.diff}}\nIf there is no test, answer approve false.' 
      }),
      toolStep('commit', 'commit', { 
        arguments: { 
          next: '{{nodes.verify.content.next}}',
          outcome: '{{nodes.verify.content.outcome}}',
          message: '{{nodes.verify.content.message}}',
          bug: '{{nodes.verify.content.bug}}',
          testFiles: '{{nodes.verify.content.testFiles}}',
          review: '{{nodes.review.content}}',
          worktreePath: '{{input.worktreePath}}',
          targetRepo: '{{input.targetRepo}}',
          shiftId: '{{input.shiftId}}',
          cycleId: '{{input.cycleId}}'
        } 
      }),
      outputStep('final', { inputFrom: 'nodes.commit.content' })
    ]
  });
  
  return { runner, workflow };
}
