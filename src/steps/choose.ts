import { tool, type ToolRegistry, type JsonValue } from '@future-agi/omega-core';
import { readFileSync } from 'fs';
import { join } from 'path';

type ParsedAnswer = { file?: unknown; reason?: unknown };

function parseAnswer(answer: string): { file: string; reason: string } | null {
  const firstBrace = answer.indexOf('{');
  const lastBrace = answer.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }
  const jsonStr = answer.slice(firstBrace, lastBrace + 1);
  let parsed: ParsedAnswer;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return null;
  }
  if (typeof parsed.file !== 'string') {
    return null;
  }
  const reason = typeof parsed.reason === 'string' ? parsed.reason.slice(0, 300) : 'none given';
  return { file: parsed.file, reason };
}

function pickFile(
  sonarOk: boolean,
  answer: string,
  candidates: string[],
  fallbackFile: string
): { file: string; message: string } {
  if (!sonarOk) {
    return { file: fallbackFile, message: `SonarQube is not available, using the normal order: ${fallbackFile}` };
  }
  const parsed = parseAnswer(answer);
  if (parsed && candidates.includes(parsed.file)) {
    return { file: parsed.file, message: `Scout chose ${parsed.file}. Reason: ${parsed.reason}` };
  }
  return { file: fallbackFile, message: `The Scout named no usable file, using the normal order: ${fallbackFile}` };
}

function choose(input: Record<string, JsonValue>): JsonValue {
  const sonarOk = input.sonarOk as boolean;
  const answer = input.answer as string;
  const candidates = input.candidates as string[];
  const fallbackFile = input.fallbackFile as string;
  const targetRepo = input.targetRepo as string;
  const triedByFile = input.triedByFile as Record<string, string>;

  const { file, message } = pickFile(sonarOk, answer, candidates, fallbackFile);
  const source = readFileSync(join(targetRepo, file), 'utf-8');
  const tried = triedByFile[file] || 'nothing yet';

  return { file, source, tried, message };
}

export function registerChooseTool(tools: ToolRegistry): void {
  tools.register(
    tool({
      name: 'choose',
      description: 'Choose a file based on Scout agent recommendation or fallback',
      inputSchema: {
        type: 'object',
        properties: {
          sonarOk: { type: 'boolean' },
          answer: { type: 'string' },
          candidates: { type: 'array', items: { type: 'string' } },
          fallbackFile: { type: 'string' },
          targetRepo: { type: 'string' },
          triedByFile: { type: 'object', additionalProperties: { type: 'string' } },
        },
        required: ['sonarOk', 'answer', 'candidates', 'fallbackFile', 'targetRepo', 'triedByFile'],
      },
      execute: async (input: Record<string, JsonValue>): Promise<JsonValue> => choose(input),
    })
  );
}