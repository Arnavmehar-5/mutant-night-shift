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
    id: 'default',
    baseUrl: config.modelBaseUrl,
    apiKey: config.modelApiKey,
    model: config.modelName
  });
  
  const providers = new ProviderRegistry().register(provider);
  
  const saboteur: AgentSpec = {
    id: 'saboteur',
    name: 'Saboteur',
    instructions: `You are the Saboteur agent for the Mutant Night Shift project.

Your task: Pick ONE function in the target repository and propose ONE small, realistic bug as a JSON object.

The bug must be:
- A single, minimal change to one function
- Realistic - something a tired developer might actually write
- Not a syntax error or type error
- Not changing the function signature
- Not deleting the entire function body

Return ONLY a JSON object with these exact fields:
{
  "file": "relative/path/to/file.ts",
  "originalText": "exact original code snippet",
  "replacementText": "exact replacement code snippet",
  "reason": "brief explanation of what this bug simulates"
}

The originalText must appear exactly once in the file. The replacementText must be different from originalText.

Do not include any explanation, markdown, or other text. Only the JSON object.`,
    model: config.modelName,
    tools: []
  };
  
  const inspector: AgentSpec = {
    id: 'inspector',
    name: 'Inspector',
    instructions: `You are the Inspector agent for the Mutant Night Shift project.

Review this test that was written to catch a bug:

Bug: {{nodes.pick.content.reason}}
Bug location: {{nodes.pick.content.file}}
Test file: {{nodes.write_test.content.testFilesChanged[0]}}

Test content:
\`\`\`
{{nodes.write_test.content.testFilesChanged[0]}}
\`\`\`

Decide if this test should be ACCEPTED or REJECTED.

Reject if:
- Trivial: only tests the exact bug, not the general behavior
- Duplicate: tests something already well-covered by existing tests
- Brittle: depends on implementation details, not observable behavior
- Over-specified: checks exact error messages, internal state, or formatting

Accept if:
- Tests the general behavior that the bug broke
- Adds meaningful coverage for a previously untested path
- Is robust to refactoring

Return ONLY a JSON object:
{
  "approve": boolean,
  "reason": "brief explanation"
}

No other text.`,
    model: config.modelName,
    tools: []
  };
  
  return { saboteur, inspector, providers };
}
