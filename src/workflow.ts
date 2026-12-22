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
  AgentSpec
} from '@future-agi/omega-core';
import { Config } from './config.js';
import { ShiftLogger } from './log.js';
import { StateManager, BugRecord } from './state.js';
import { registerPlantTool } from './steps/plant.js';
import { registerWriteTestTool } from './steps/write-test.js';
import { registerVerifyTool } from './steps/verify.js';
import { registerCommitTool } from './steps/commit.js';
import { createAgents, SaboteurOutput, InspectorOutput } from './agents.js';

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
  worktreePath: string;
  branchName: string;
}

export interface CycleOutput {
  success: boolean;
  bug?: BugRecord;
  message: string;
  worktreePath?: string;
  testFilesChanged?: string[];
  reviewApprove?: boolean;
  reviewReason?: string;
}

function createTools(config: Config, logger: ShiftLogger, stateManager: StateManager, runsDir: string): ToolRegistry {
  const tools = new ToolRegistry();
  
  registerPlantTool(tools);
  registerWriteTestTool(tools);
  registerVerifyTool(tools);
  registerCommitTool(tools);
  
  return tools;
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
      toolStep('plant', 'plant', { 
        arguments: { 
          bug: '{{nodes.pick.content}}',
          worktreePath: '{{input.worktreePath}}',
          targetRepo: '{{input.targetRepo}}',
          targetTestCommand: '{{input.targetTestCommand}}',
          tirionTimeoutSeconds: '{{input.tirionTimeoutSeconds}}',
          shiftId: '{{input.shiftId}}',
          cycleId: '{{input.cycleId}}'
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
      toolStep('verify', 'verify', { 
        arguments: { 
          bug: '{{nodes.pick.content}}',
          worktreePath: '{{input.worktreePath}}',
          targetTestCommand: '{{input.targetTestCommand}}',
          tirionTimeoutSeconds: '{{input.tirionTimeoutSeconds}}'
        } 
      }),
      agentStep('review', inspector, { 
        input: 'Bug: {{nodes.pick.content.reason}}\nBug location: {{nodes.pick.content.file}}\nTest file: {{nodes.write_test.content.testFilesChanged[0]}}\n\nTest content:\n```\n{{nodes.write_test.content.testFilesChanged[0]}}\n```'
      }),
      toolStep('commit', 'commit', { 
        arguments: { 
          bug: '{{nodes.pick.content}}',
          worktreePath: '{{input.worktreePath}}',
          targetRepo: '{{input.targetRepo}}',
          testFilesChanged: '{{nodes.write_test.content.testFilesChanged}}',
          shiftId: '{{input.shiftId}}',
          cycleId: '{{input.cycleId}}',
          reviewApprove: '{{nodes.review.content.approve}}',
          reviewReason: '{{nodes.review.content.reason}}'
        } 
      }),
      outputStep('final', { inputFrom: 'nodes.commit.content' })
    ]
  });
  
  return { runner, workflow };
}
