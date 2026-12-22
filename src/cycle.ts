import { Config, redactSecrets } from './config.js';
import { ShiftLogger } from './log.js';
import { StateManager } from './state.js';
import { createWorkflow, CycleInput } from './workflow.js';
import { removeWorktree } from './git.js';
import { pickSourceFile } from './pick-source.js';
import { readFileSync, writeFileSync, renameSync, rmSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import {
  AgentWorkflowRunner,
  AgentWorkflow,
  AgentWorkflowCheckpoint,
  AgentWorkflowRunOutput,
  JsonObject,
  JsonValue,
} from '@future-agi/omega-core';
import { result, StepResult } from './steps/types.js';

interface CycleDeps {
  config: Config;
  logger: ShiftLogger;
  state: StateManager;
  shiftId: string;
}

function checkpointPath(config: Config, shiftId: string): string {
  return join(config.runsDir, shiftId, 'checkpoint.json');
}

function readCheckpoint(path: string, cycleId: number): AgentWorkflowCheckpoint | null {
  try {
    if (!existsSync(path)) {
      return null;
    }
    const content = readFileSync(path, 'utf-8');
    const checkpoint = JSON.parse(content) as AgentWorkflowCheckpoint;
    const input = checkpoint.state?.input as JsonObject | undefined;
    if (input && input.cycleId === cycleId && checkpoint.nextNodeIds && checkpoint.nextNodeIds.length > 0) {
      return checkpoint;
    }
    return null;
  } catch {
    return null;
  }
}

function saveCheckpoint(
  path: string,
  checkpoint: AgentWorkflowCheckpoint,
  logger: ShiftLogger,
  cycleId: number,
  seenSteps: Set<string>
): void {
  if (checkpoint.phase !== 'after_superstep' || !checkpoint.nextNodeIds || checkpoint.nextNodeIds.length === 0) {
    return;
  }
  for (const id of checkpoint.completedNodeIds) {
    if (!seenSteps.has(id)) {
      seenSteps.add(id);
      logger.success(cycleId, id, `Finished step ${id}`);
    }
  }
  const tempPath = path + '.tmp';
  writeFileSync(tempPath, JSON.stringify(checkpoint, null, 2), 'utf-8');
  renameSync(tempPath, path);
}

function newInput(deps: CycleDeps, cycleId: number): CycleInput | null {
  const { config, state, shiftId } = deps;
  const file = pickSourceFile(config.targetRepo, cycleId);
  if (!file) {
    return null;
  }
  const source = readFileSync(join(config.targetRepo, file), 'utf-8');
  const worktreePath = join(config.worktreeBaseDir, shiftId, `cycle-${cycleId}`);
  const branchName = `cycle-${shiftId}-${cycleId}`;
  const tried = state.hasBugBeenTried(file, '') ? 'tried before' : 'nothing yet';
  return {
    cycleId,
    shiftId,
    targetRepo: config.targetRepo,
    targetTestCommand: config.targetTestCommand,
    tirionBin: config.tirionBin,
    tirionTimeoutSeconds: config.tirionTimeoutSeconds,
    worktreePath,
    branchName,
    file,
    source,
    tried: [tried],
  };
}

function cycleInputToJson(input: CycleInput): JsonObject {
  return {
    cycleId: input.cycleId,
    shiftId: input.shiftId,
    targetRepo: input.targetRepo,
    targetTestCommand: input.targetTestCommand,
    tirionBin: input.tirionBin,
    tirionTimeoutSeconds: input.tirionTimeoutSeconds,
    worktreePath: input.worktreePath,
    branchName: input.branchName,
    file: input.file,
    source: input.source,
    tried: input.tried,
  };
}

export async function runCycle(deps: CycleDeps, cycleId: number): Promise<StepResult> {
  const { config, logger, state, shiftId } = deps;
  const ckptPath = checkpointPath(config, shiftId);

  const { runner, workflow } = await createWorkflow(config, (checkpoint: AgentWorkflowCheckpoint) => {
    const seenSteps = new Set<string>();
    saveCheckpoint(ckptPath, checkpoint, logger, cycleId, seenSteps);
  }, state, config.runsDir);

  const saved = readCheckpoint(ckptPath, cycleId);
  let output: AgentWorkflowRunOutput;

  if (saved) {
    const step = saved.nextNodeIds[0];
    logger.resume(cycleId, step, `RESUMED cycle ${cycleId} from step ${step}`);
    const input = saved.state.input;
    output = await runner.resume(workflow, { input }, { checkpoint: saved });
  } else {
    const input = newInput(deps, cycleId);
    if (!input) {
      return result('error', 'No source file available for this cycle');
    }
    output = await runner.run(workflow, { input: cycleInputToJson(input) });
  }

  let r: StepResult;
  try {
    if (output.status !== 'succeeded') {
      const lastStep = output.steps?.[output.steps.length - 1];
      const msg = `Workflow ${output.status}: ${JSON.stringify(lastStep).slice(0, 500)}`;
      r = result('error', redactSecrets(msg, config));
    } else {
      let stepResult = output.output;
      if (typeof stepResult === 'string') {
        stepResult = JSON.parse(stepResult);
      }
      r = stepResult as unknown as StepResult;
      r.message = redactSecrets(r.message, config);
    }
  } catch (error) {
    r = result('error', redactSecrets(String(error), config));
  }

  const file = newInput(deps, cycleId)?.file ?? '';
  removeWorktree(config.targetRepo, join(config.worktreeBaseDir, shiftId, `cycle-${cycleId}`));
  state.recordResult(cycleId, file, r);
  rmSync(ckptPath, { force: true });

  if (r.outcome === 'error') {
    logger.failure(cycleId, 'cycle', `${r.outcome}: ${r.message}`);
  } else {
    logger.success(cycleId, 'cycle', `${r.outcome}: ${r.message}`);
  }

  return r;
}
