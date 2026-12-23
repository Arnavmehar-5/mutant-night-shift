import { ChatCompletionsCompatibleProvider, ProviderRegistry, AgentSpec } from '@future-agi/omega-core';
import { Config } from './config.js';

export function createAgents(config: Config): { saboteur: AgentSpec; inspector: AgentSpec; scout: AgentSpec; providers: ProviderRegistry } {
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
    instructions: `You are the Saboteur agent. Your task is to introduce one small realistic mistake in the given file that existing tests might miss. Focus on boundaries, negations, defaults, or missing cases. Do not introduce syntax or type errors. Do not repeat a mistake from the tried list. Answer ONLY as raw JSON without code fences with fields: file, originalText, replacementText, reason. The file field must equal the given path. The originalText must be copied exactly from the file and occur exactly once. If a line could appear more than once, copy it together with a neighbouring line, keeping line breaks and spaces exactly. Keep originalText short: at most five lines.`
  };

  const inspector: AgentSpec = {
    id: 'inspector',
    name: 'Inspector',
    model: config.modelName,
    tools: [],
    instructions: `You are the Inspector agent. Your task is to review a proposed test and decide whether to approve it. Approve only a test that checks real behaviour and is not a copy of an existing test. Reject trivial, duplicate, or brittle tests. Answer ONLY as JSON with fields: approve (boolean), reason (string).`
  };

  const scout: AgentSpec = {
    id: 'scout',
    name: 'Scout',
    model: config.modelName,
    tools: [],
    instructions: `You are the Scout agent. You read the SonarQube results of a project and choose the ONE source file where a small bug is most likely to hide and the tests are most likely to miss it. Prefer files with open SonarQube issues and high cognitive complexity. Prefer files that were tried fewer times; do not choose the most tried file while a complex file is untried. The file must be copied exactly from the list. Answer ONLY as raw JSON without code fences with fields: file, reason. The reason is one short sentence that names the SonarQube numbers you used.`
  };

  return { saboteur, inspector, scout, providers };
}