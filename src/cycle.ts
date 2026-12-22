import { Config } from './config.js';
import { ShiftLogger } from './log.js';
import { StateManager, BugRecord, CheckpointData } from './state.js';
import { createWorkflow, CycleInput, CycleOutput } from './workflow.js';
import { removeWorktree } from './git.js';
import { join } from 'path';
import { AgentWorkflowRunner, AgentWorkflow, AgentWorkflowRunInput, AgentWorkflowRunOutput, AgentWorkflowResumeOptions, JsonValue } from '@future-agi/omega-core';
import { SaboteurOutput } from './agents.js';

export interface CycleContext {
  cycleId: number;
  shiftId: string;
  config: Config;
  logger: ShiftLogger;
  stateManager: StateManager;
  runsDir: string;
  worktreePath?: string;
  branchName?: string;
  bug?: BugRecord;
}

function toRunInput(context: CycleContext, bug?: BugRecord, worktreePath?: string): AgentWorkflowRunInput {
  const input: Record<string, JsonValue> = {
    cycleId: context.cycleId,
    shiftId: context.shiftId,
    targetRepo: context.config.targetRepo,
    worktreeBaseDir: context.config.worktreeBaseDir,
    tirionTimeoutSeconds: context.config.tirionTimeoutSeconds,
    tirionBin: context.config.tirionBin,
    targetTestCommand: context.config.targetTestCommand,
    worktreePath: worktreePath || context.worktreePath || '',
    branchName: `cycle-${context.shiftId}-${context.cycleId}`,
  };
  
  if (bug) {
    input.bug = {
      file: bug.file,
      originalText: bug.originalText,
      replacementText: bug.replacementText,
      reason: bug.reason,
    } as unknown as JsonValue;
  }
  
  return {
    input,
    sessionId: `cycle-${context.shiftId}-${context.cycleId}`,
    userId: 'mutant-night-shift',
    workspaceId: context.config.targetRepo,
  };
}

function saboteurToBugRecord(bug: SaboteurOutput, cycleId: number): BugRecord {
  const now = new Date().toISOString();
  return {
    id: bug.id,
    file: bug.file,
    originalText: bug.originalText,
    replacementText: bug.replacementText,
    reason: bug.reason,
    attempts: 0,
    status: 'pending',
    cycleId,
    createdAt: now,
    updatedAt: now,
  };
}

function fromRunOutput(output: AgentWorkflowRunOutput, cycleId: number): CycleOutput {
  const finalOutput = output.output as any;
  const saboteurBug = finalOutput?.bug as SaboteurOutput | undefined;
  return {
    success: output.status === 'succeeded',
    message: finalOutput?.message || (output.status === 'failed' ? 'Workflow failed' : 'Workflow completed'),
    bug: saboteurBug ? saboteurToBugRecord(saboteurBug, cycleId) : undefined,
    worktreePath: finalOutput?.worktreePath,
    testFilesChanged: finalOutput?.testFilesChanged,
    reviewApprove: finalOutput?.reviewApprove,
    reviewReason: finalOutput?.reviewReason,
  };
}

export async function runCycle(context: CycleContext): Promise<{ success: boolean; message: string }> {
  const { cycleId, shiftId, config, logger, stateManager, runsDir } = context;
  
  const { runner, workflow } = await createWorkflow(config, logger, stateManager, runsDir);
  
  const runInput = toRunInput(context);
  
  let runOutput: AgentWorkflowRunOutput;
  try {
    runOutput = await runner.run(workflow, runInput);
  } catch (error) {
    logger.failure(cycleId, 'cycle', `Cycle threw: ${error}`);
    return { success: false, message: `Cycle error: ${error}` };
  }
  
  const result = fromRunOutput(runOutput, cycleId);
  
  if (!result.success) {
    // Check if bug was caught (which is a success)
    if (result.message.includes('caught')) {
      stateManager.clearCheckpoint();
      return { success: true, message: result.message };
    }
    return { success: false, message: result.message };
  }
  
  // Update state based on workflow output
  if (result.bug) {
    context.bug = result.bug;
    stateManager.setCheckpoint(cycleId, 'pick', { bugId: result.bug.id });
  }
  
  if (result.worktreePath) {
    context.worktreePath = result.worktreePath;
    stateManager.setCheckpoint(cycleId, 'plant', { 
      bugId: context.bug?.id, 
      worktreePath: result.worktreePath 
    });
  }
  
  if (result.message.includes('caught')) {
    stateManager.clearCheckpoint();
    return { success: true, message: result.message };
  }
  
  stateManager.clearCheckpoint();
  logger.success(cycleId, 'cycle', `Cycle ${cycleId} completed successfully`);
  
  return { success: true, message: 'Cycle completed' };
}

export async function resumeCycle(context: CycleContext): Promise<{ success: boolean; message: string }> {
  const { cycleId, shiftId, config, logger, stateManager, runsDir } = context;
  
  const checkpoint = stateManager.getCheckpoint();
  if (!checkpoint) {
    logger.failure(cycleId, 'resume', 'No checkpoint found to resume from');
    return { success: false, message: 'No checkpoint' };
  }
  
  if (checkpoint.cycleId !== cycleId) {
    logger.failure(cycleId, 'resume', `Checkpoint cycle mismatch: ${checkpoint.cycleId} vs ${cycleId}`);
    return { success: false, message: 'Cycle mismatch' };
  }
  
  logger.resume(cycleId, checkpoint.step, `Resuming from step: ${checkpoint.step}`);
  
  const { runner, workflow } = await createWorkflow(config, logger, stateManager, runsDir);
  
  // Restore bug and worktree path from checkpoint
  let bug: BugRecord | undefined;
  let worktreePath: string | undefined;
  
  if (checkpoint.data.bugId) {
    const foundBug = stateManager.getBug(checkpoint.data.bugId as string);
    if (!foundBug) {
      return { success: false, message: 'Bug not found for resume' };
    }
    bug = foundBug;
    context.bug = bug;
  }
  
  if (checkpoint.data.worktreePath) {
    worktreePath = checkpoint.data.worktreePath as string;
    context.worktreePath = worktreePath;
  }
  
  const runInput = toRunInput(context, bug, worktreePath);
  
  const resumeOptions: AgentWorkflowResumeOptions = {
    checkpoint: checkpoint as any,
  };
  
  let runOutput: AgentWorkflowRunOutput;
  try {
    runOutput = await runner.resume(workflow, runInput, resumeOptions);
  } catch (error) {
    logger.failure(cycleId, 'resume', `Resume threw: ${error}`);
    return { success: false, message: `Resume error: ${error}` };
  }
  
  const result = fromRunOutput(runOutput, cycleId);
  
  if (!result.success) {
    if (result.message.includes('caught')) {
      stateManager.clearCheckpoint();
      return { success: true, message: result.message };
    }
    return { success: false, message: result.message };
  }
  
  stateManager.clearCheckpoint();
  return { success: true, message: 'Cycle completed on resume' };
}
