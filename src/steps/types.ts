import type { JsonValue } from '@future-agi/omega-core';

export type Outcome = "caught" | "invalid" | "error" | "unverified" | "rejected" | "committed" | "continue";

export interface Bug {
  file: string;
  originalText: string;
  replacementText: string;
  reason: string;
}

export interface StepResult {
  next: boolean;
  outcome: Outcome;
  message: string;
  bug: Bug | null;
  testFiles: string[];
  diff: string;
}

export function result(outcome: Outcome, message: string, extra?: Partial<StepResult>): StepResult {
  return {
    next: false,
    outcome,
    message,
    bug: null,
    testFiles: [],
    diff: "",
    ...extra,
  };
}

export function applyBug(source: string, bug: Bug): string {
  return source.replace(bug.originalText, () => bug.replacementText);
}

export function toJson(r: StepResult): JsonValue {
  return r as unknown as JsonValue;
}

export async function runTests(
  command: string[],
  cwd: string,
  timeoutSeconds: number
): Promise<"pass" | "fail" | "error"> {
  const { runCommand } = await import('../runner.js');
  const result = await runCommand(command, { cwd, timeoutMs: timeoutSeconds * 1000 });
  
  if (result.timedOut || result.code === null || result.code === 126 || result.code === 127) {
    return "error";
  }
  
  return result.success ? "pass" : "fail";
}