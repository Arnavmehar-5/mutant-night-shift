import { 
  AgentWorkflowRunner, 
  defineWorkflow,
  agentStep,
  toolStep,
  inputStep,
  outputStep,
  ToolRegistry,
  OmegaRuntime,
  AgentWorkflow,
  AgentWorkflowCheckpoint
} from '@future-agi/omega-core';
import { Config } from './config.js';
import { registerPlantTool } from './steps/plant.js';
import { registerWriteTestTool } from './steps/write-test.js';
import { registerVerifyTool } from './steps/verify.js';
import { registerCommitTool } from './steps/commit.js';
import { registerReadSonarTool } from './steps/read-sonar.js';
import { registerChooseTool } from './steps/choose.js';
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
  tried: string;
  sonarProject: string;
  sonarUrl: string;
  candidates: string[];
  tryCounts: Record<string, number>;
  triedByFile: Record<string, string>;
}

export function createWorkflow(
  config: Config,
  onCheckpoint: (checkpoint: AgentWorkflowCheckpoint) => void | Promise<void>
): { runner: AgentWorkflowRunner; workflow: AgentWorkflow } {
  const { saboteur, inspector, scout, providers } = createAgents(config);
  
  const tools = new ToolRegistry();
  registerPlantTool(tools);
  registerWriteTestTool(tools);
  registerVerifyTool(tools);
  registerCommitTool(tools);
  registerReadSonarTool(tools);
  registerChooseTool(tools);
  
  const runtime = new OmegaRuntime({ tools, providers });
  
  const runner = new AgentWorkflowRunner({
    runtime,
    agents: [saboteur, inspector, scout],
    durability: 'sync',
    onCheckpoint
  });
  
  const from = config.sonarProject ? 'nodes.choose.content' : 'input';
  
  const buildInitialSteps = () => {
    if (!config.sonarProject) {
      return [inputStep()];
    }
    return [
      inputStep(),
      toolStep('read_sonar', 'read_sonar', { 
        arguments: { 
          sonarProject: '{{input.sonarProject}}',
          sonarUrl: '{{input.sonarUrl}}',
          candidates: '{{input.candidates}}',
          tryCounts: '{{input.tryCounts}}'
        } 
      }),
      agentStep('scout', scout, { 
        input: 'SonarQube results:\n{{nodes.read_sonar.content.table}}' 
      }),
      toolStep('choose', 'choose', { 
        arguments: { 
          sonarOk: '{{nodes.read_sonar.content.ok}}',
          answer: '{{nodes.scout.content}}',
          candidates: '{{input.candidates}}',
          fallbackFile: '{{input.file}}',
          targetRepo: '{{input.targetRepo}}',
          triedByFile: '{{input.triedByFile}}'
        } 
      })
    ];
  };
  
  const { workflow } = defineWorkflow({
    id: 'cycle',
    name: 'Mutant Night Shift cycle',
    steps: [
      ...buildInitialSteps(),
      agentStep('pick', saboteur, { 
        input: `File: {{${from}.file}}\n\nSource:\n{{${from}.source}}\n\nAlready tried, do not repeat:\n{{${from}.tried}}` 
      }),
      toolStep('plant', 'plant', { 
        arguments: { 
          proposal: '{{nodes.pick.content}}',
          file: `{{${from}.file}}`,
          source: `{{${from}.source}}`,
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
          cycleId: '{{input.cycleId}}',
          branchName: '{{input.branchName}}'
        } 
      }),
      outputStep('final', { inputFrom: 'nodes.commit.content' })
    ]
  });
  
  return { runner, workflow };
}