import { Config, redactSecrets } from './config.js';
import { ShiftLogger } from './log.js';
import { StateManager } from './state.js';
import { createWorkflow, CycleInput } from './workflow.js';
import { removeWorktree, runGit } from './git.js';
import { pickSourceFile } from './pick-source.js';
import { readFileSync, writeFileSync, renameSync, rmSync, existsSync } from 'fs';
import { join } from 'path';
import {
  AgentWorkflowRunner,
  AgentWorkflow,
  AgentWorkflowCheckpoint,
  AgentWorkflowRunOutput,
  JsonObject,
} from '@future-agi/omega-core';
import { result, StepResult } from './steps/types.js';

export interface CycleDeps {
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
  const file = pickSourceFile(config.targetRepo, cycleId, config.sourceDir);
  if (!file) {
    return null;
  }
  const source = readFileSync(join(config.targetRepo, file), 'utf-8');
  const worktreePath = join(config.worktreeBaseDir, shiftId, `cycle-${cycleId}`);
  const branchName = `cycle-${shiftId}-${cycleId}`;
  const tried = state.triedFor(file) || 'nothing yet';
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
    tried,
  };
}

function prepare(deps: CycleDeps, cycleId: number, saved: AgentWorkflowCheckpoint | null): JsonObject | null {
  if (saved) {
    return saved.state.input as JsonObject;
  }
  const input = newInput(deps, cycleId);
  if (!input) {
    return null;
  }
  return { ...input } as JsonObject;
}

async function execute(
  deps: CycleDeps,
  cycleId: number,
  saved: AgentWorkflowCheckpoint | null,
  input: JsonObject,
  runner: AgentWorkflowRunner,
  workflow: AgentWorkflow,
  ckptPath: string,
  seenSteps: Set<string>
): Promise<StepResult> {
  const { config, logger } = deps;
  try {
    let output: AgentWorkflowRunOutput;
    if (saved) {
      const step = saved.nextNodeIds[0];
      logger.resume(cycleId, step, `RESUMED cycle ${cycleId} from step ${step}`);
      output = await runner.resume(workflow, { input }, { checkpoint: saved });
    } else {
      output = await runner.run(workflow, { input });
    }

    if (output.status !== 'succeeded') {
      const lastStep = output.steps?.[output.steps.length - 1];
      const msg = `Workflow ${output.status}: ${JSON.stringify(lastStep).slice(0, 500)}`;
      return result('error', redactSecrets(msg, config));
    }

    let stepResult = output.output;
    if (typeof stepResult === 'string') {
      stepResult = JSON.parse(stepResult);
    }
    const r = stepResult as unknown as StepResult;
    r.message = redactSecrets(r.message, config);
    return r;
  } catch (error) {
    return result('error', redactSecrets(String(error), config));
  }
}

function finish(deps: CycleDeps, cycleId: number, file: string, r: StepResult): void {
  const { config, logger, state, shiftId } = deps;
  const ckptPath = checkpointPath(config, shiftId);
  const worktreePath = join(config.worktreeBaseDir, shiftId, `cycle-${cycleId}`);

  removeWorktree(config.targetRepo, worktreePath);
  if (r.outcome !== 'committed') {
    runGit(['branch', '-D', `cycle-${shiftId}-${cycleId}`], config.targetRepo);
  }
  state.recordResult(cycleId, file, r);
  rmSync(ckptPath, { force: true });

  if (r.outcome === 'error') {
    logger.failure(cycleId, 'cycle', `${r.outcome}: ${r.message}`);
  } else {
    logger.success(cycleId, 'cycle', `${r.outcome}: ${r.message}`);
  }
}

export async function runCycle(deps: CycleDeps, cycleId: number): Promise<StepResult> {
  const { config, logger, state, shiftId } = deps;
  const ckptPath = checkpointPath(config, shiftId);

  const { runner, workflow } = createWorkflow(config, (checkpoint: AgentWorkflowCheckpoint) => {
    saveCheckpoint(ckptPath, checkpoint, logger, cycleId, seenSteps);
  });

  const saved = readCheckpoint(ckptPath, cycleId);
  const seenSteps = new Set<string>(saved?.completedNodeIds ?? []);

  const input = prepare(deps, cycleId, saved);
  if (!input) {
    const r = result('error', 'No source file found');
    finish(deps, cycleId, '', r);
    return r;
  }

  const file = String(input.file);
  const r = await execute(deps, cycleId, saved, input, runner, workflow, ckptPath, seenSteps);
  finish(deps, cycleId, file, r);
  return r;
}