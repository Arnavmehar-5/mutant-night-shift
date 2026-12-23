import { tool, type ToolRegistry, type JsonValue } from '@future-agi/omega-core';

export interface SonarReport {
  ok: boolean;
  table: string;
}

interface ComponentTreeResponse {
  components?: Array<{
    path: string;
    measures?: Array<{ metric: string; value?: string }>;
  }>;
}

interface IssuesSearchResponse {
  issues?: Array<{
    component: string;
    severity?: string;
    message: string;
  }>;
}

interface QualityGateResponse {
  projectStatus?: {
    status: string;
  };
}

interface FileMeasures {
  path: string;
  cognitiveComplexity: number;
  ncloc: number;
  bugs: number;
  vulnerabilities: number;
  codeSmells: number;
}

interface FileIssues {
  messages: string[];
}

function measure(measures: Array<{ metric: string; value?: string }> | undefined, metric: string): number {
  const found = measures?.find((m) => m.metric === metric);
  const value = found?.value ? Number(found.value) : Number.NaN;
  return Number.isFinite(value) ? value : 0;
}

function extractPathFromComponent(component: string): string {
  const colonIndex = component.indexOf(':');
  return colonIndex >= 0 ? component.slice(colonIndex + 1) : component;
}

function groupIssuesByFile(issues: IssuesSearchResponse['issues']): Map<string, FileIssues> {
  const map = new Map<string, FileIssues>();
  for (const issue of issues ?? []) {
    const path = extractPathFromComponent(issue.component);
    const existing = map.get(path) ?? { messages: [] };
    if (existing.messages.length < 3) {
      existing.messages.push(issue.message.slice(0, 120));
    }
    map.set(path, existing);
  }
  return map;
}

async function fetchJson<T>(sonarUrl: string, path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(path, sonarUrl);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  const response = await fetch(url.toString(), { signal: AbortSignal.timeout(20000) });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json() as Promise<T>;
}

function parseMeasures(component: { path: string; measures?: Array<{ metric: string; value?: string }> }): FileMeasures {
  const measures = component?.measures ?? [];
  return {
    path: component?.path ?? '',
    cognitiveComplexity: measure(measures, 'cognitive_complexity'),
    ncloc: measure(measures, 'ncloc'),
    bugs: measure(measures, 'bugs'),
    vulnerabilities: measure(measures, 'vulnerabilities'),
    codeSmells: measure(measures, 'code_smells'),
  };
}

function buildTable(
  qualityGateStatus: string,
  files: Array<{ measures: FileMeasures; tryCount: number; issues: FileIssues }>
): string {
  const lines = [`Quality gate: ${qualityGateStatus}`];
  for (const file of files) {
    const issuesText =
      file.issues.messages.length > 0
        ? `open issues: ${file.issues.messages.join('; ')}`
        : 'open issues: none';
    lines.push(
      `${file.measures.path} | cognitive complexity ${file.measures.cognitiveComplexity} | lines ${file.measures.ncloc} | bugs ${file.measures.bugs} | vulnerabilities ${file.measures.vulnerabilities} | code smells ${file.measures.codeSmells} | tried ${file.tryCount} times | ${issuesText}`
    );
  }
  return lines.join('\n');
}

async function readSonar(input: {
  sonarProject: string;
  sonarUrl: string;
  candidates: string[];
  tryCounts: Record<string, number>;
}): Promise<SonarReport> {
  const { sonarProject, sonarUrl, candidates, tryCounts } = input;
  const candidateSet = new Set(candidates);

  try {
    const [treeRes, issuesRes, gateRes] = await Promise.all([
      fetchJson<ComponentTreeResponse>(sonarUrl, '/api/measures/component_tree', {
        component: sonarProject,
        metricKeys: 'cognitive_complexity,ncloc,bugs,vulnerabilities,code_smells',
        qualifiers: 'FIL',
        ps: '500',
      }),
      fetchJson<IssuesSearchResponse>(sonarUrl, '/api/issues/search', {
        componentKeys: sonarProject,
        resolved: 'false',
        ps: '100',
      }),
      fetchJson<QualityGateResponse>(sonarUrl, '/api/qualitygates/project_status', {
        projectKey: sonarProject,
      }),
    ]);

    const issuesByFile = groupIssuesByFile(issuesRes.issues);

    const filesWithMeasures: Array<{ measures: FileMeasures; tryCount: number; issues: FileIssues }> = [];

    for (const component of treeRes.components ?? []) {
      if (!candidateSet.has(component.path)) continue;

      const measures = parseMeasures(component);
      const tryCount = tryCounts[component.path] ?? 0;
      const issues = issuesByFile.get(component.path) ?? { messages: [] };

      filesWithMeasures.push({ measures, tryCount, issues });
    }

    filesWithMeasures.sort((a, b) => b.measures.cognitiveComplexity - a.measures.cognitiveComplexity);

    const topFiles = filesWithMeasures.slice(0, 40);

    if (topFiles.length === 0) {
      return { ok: false, table: 'SonarQube is not available' };
    }

    const qualityGateStatus = gateRes.projectStatus?.status ?? 'UNKNOWN';
    const table = buildTable(qualityGateStatus, topFiles);
    return { ok: true, table };
  } catch {
    return { ok: false, table: 'SonarQube is not available' };
  }
}

export function registerReadSonarTool(tools: ToolRegistry): void {
  tools.register(
    tool({
      name: 'read_sonar',
      description: 'Read SonarQube metrics and issues for candidate files',
      inputSchema: {
        type: 'object',
        properties: {
          sonarProject: { type: 'string' },
          sonarUrl: { type: 'string' },
          candidates: { type: 'array', items: { type: 'string' } },
          tryCounts: { type: 'object', additionalProperties: { type: 'number' } },
        },
        required: ['sonarProject', 'sonarUrl', 'candidates', 'tryCounts'],
        additionalProperties: false,
      },
      execute: async (input: Record<string, JsonValue>): Promise<JsonValue> => {
        const result = await readSonar({
          sonarProject: input.sonarProject as string,
          sonarUrl: input.sonarUrl as string,
          candidates: input.candidates as string[],
          tryCounts: input.tryCounts as Record<string, number>,
        });
        return result as unknown as JsonValue;
      },
    })
  );
}