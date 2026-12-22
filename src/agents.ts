import { ChatCompletionsCompatibleProvider, ProviderRegistry, AgentSpec } from '@future-agi/omega-core';
import { Config } from './config.js';

export interface SaboteurOutput {
  id: string;
  file: string;
  originalText: string;
  replacementText: string;
  reason: string;
}

export interface InspectorOutput {
  approve: boolean;
  reason: string;
}

export function createAgents(config: Config): { saboteur: AgentSpec; inspector: AgentSpec; providers: ProviderRegistry } {
  const provider = new ChatCompletionsCompatibleProvider({
    id: config.modelName,
    baseUrl: config.modelBaseUrl,
    apiKey: config.modelApiKey,
    model: config.modelName,
    totalTimeoutMs: 600000
  });

  const providers = new ProviderRegistry().register(provider);

  const saboteur: AgentSpec = {
    id: 'saboteur',
    name: 'Saboteur',
    model: config.modelName,
    tools: [],
    instructions: `You are the Saboteur agent. Your task is to introduce one small realistic mistake in the given file that existing tests might miss. Focus on boundaries, negations, defaults, or missing cases. Do not introduce syntax or type errors. Do not repeat a mistake from the tried list. Answer ONLY as JSON with fields: file, originalText, replacementText, reason. The originalText must be copied exactly from the file and occur exactly once. Do not mention the Inspector agent.`
  };

  const inspector: AgentSpec = {
    id: 'inspector',
    name: 'Inspector',
    model: config.modelName,
    tools: [],
    instructions: `You are the Inspector agent. Your task is to review a proposed test and decide whether to approve it. Reject trivial, duplicate, or brittle tests. Answer ONLY as JSON with fields: approve (boolean), reason (string).`
  };

  return { saboteur, inspector, providers };
}
