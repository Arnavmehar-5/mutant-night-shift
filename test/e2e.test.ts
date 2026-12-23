// Acceptance test: runs the built program as a real process against a throwaway git repo,
// a local fake model server and a fake Tirion. Written with Claude; do not weaken it.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const project = resolve(__dirname, '..');
const KEY = 'test-key-that-must-not-leak';
const SOURCE = 'export function add(a, b) {\n  return a + b;\n}\n\nexport function isAdult(age) {\n  return age >= 18;\n}\n';
const EXISTING_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { add, isAdult } from '../src/math.mjs';
test('add', () => assert.equal(add(2, 3), 5));
test('isAdult', () => assert.equal(isAdult(30), true));
`;
const MISSED = { file: 'src/math.mjs', originalText: 'age >= 18', replacementText: 'age > 18', reason: 'Boundary slip' };
const CAUGHT = { file: 'src/math.mjs', originalText: 'a + b', replacementText: 'a - b', reason: 'Wrong operator' };

let server: Server;
let baseUrl = '';
let proposal = '';
let verdict = '';
let prompts: string[] = [];
let sonarUp = true;
let scoutAnswer = '';
let root = '';
let target = '';

const git = (...args: string[]) => execFileSync('git', args, { cwd: target, encoding: 'utf8' });

function sonarAnswer(url: string): object {
  const measures = (complexity: string) => [{ metric: 'cognitive_complexity', value: complexity }, { metric: 'ncloc', value: '9' }];
  if (url.includes('/measures/component_tree')) {
    return { paging: { total: 3 }, components: [
      { path: 'src/math.mjs', measures: measures('17') },
      { path: 'src/alpha.mjs', measures: measures('1') },
      { path: 'src/not-in-the-repo.mjs', measures: measures('99') }] };
  }
  if (url.includes('/issues/search')) {
    return { total: 1, issues: [{ component: 'demo:src/math.mjs', severity: 'MAJOR', message: 'Simplify this comparison' }] };
  }
  return { projectStatus: { status: 'OK' } };
}

function addAlpha(): void {
  writeFileSync(join(target, 'src/alpha.mjs'), 'export function first(list) {\n  return list[0];\n}\n');
  git('add', '.');
  git('commit', '-q', '--amend', '-m', 'start');
}

beforeAll(async () => {
  execFileSync(process.execPath, [join(project, 'node_modules/typescript/bin/tsc'), '-p', project], { cwd: project });
  server = createServer((req, res) => {
    if (req.url?.startsWith('/api/')) {
      res.writeHead(sonarUp ? 200 : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify(sonarUp ? sonarAnswer(req.url) : { errors: [{ msg: 'down' }] }));
      return;
    }
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      prompts.push(body);
      const content = body.includes('Scout agent') ? scoutAnswer : body.includes('Inspector agent') ? verdict : proposal;
      const base = { id: 'x', created: 1, model: 'fake-model' };
      if (JSON.parse(body).stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const send = (delta: object, finish_reason: string | null) =>
          res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
        send({ role: 'assistant', content }, null);
        send({}, 'stop');
        res.end('data: [DONE]\n\n');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...base, object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
}, 60_000);

afterAll(() => { server?.close(); });

beforeEach(() => {
  prompts = [];
  sonarUp = true;
  scoutAnswer = '{"file": "src/math.mjs", "reason": "Highest complexity"}';
  proposal = JSON.stringify(MISSED);
  verdict = '{"approve": true, "reason": "Checks the boundary"}';
  // The space is deliberate: paths with spaces must work.
  root = realpathSync(mkdtempSync(join(tmpdir(), 'mutant e2e-')));
  target = join(root, 'target');
  mkdirSync(join(target, 'src'), { recursive: true });
  mkdirSync(join(target, 'test'));
  writeFileSync(join(target, 'package.json'), '{"name":"target","type":"module","private":true}\n');
  writeFileSync(join(target, 'src/math.mjs'), SOURCE);
  writeFileSync(join(target, 'test/math.test.mjs'), EXISTING_TEST);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('add', '.');
  git('commit', '-q', '-m', 'start');
  writeFileSync(join(root, 'fake-tirion'), `#!${process.execPath}
const fs = require('node:fs');
const root = ${JSON.stringify(root)};
fs.appendFileSync(root + '/tirion-calls', JSON.stringify({ args: process.argv.slice(2), source: fs.readFileSync('src/math.mjs', 'utf8') }) + '\\n');
if (fs.existsSync(root + '/crash-once')) {
  fs.unlinkSync(root + '/crash-once');
  process.kill(process.ppid, 'SIGKILL');
  process.exit(1);
}
fs.writeFileSync('test/boundary.test.mjs', "import test from 'node:test';\\nimport assert from 'node:assert/strict';\\nimport { isAdult } from '../src/math.mjs';\\ntest('18 is an adult', () => assert.equal(isAdult(18), true));\\n");
`);
  chmodSync(join(root, 'fake-tirion'), 0o755);
});

function runWorker(extra: Record<string, string> = {}): Promise<{ code: number | null; signal: string | null; output: string }> {
  const env = { ...process.env, TARGET_REPO: target, TARGET_TEST_COMMAND: JSON.stringify([process.execPath, '--test']),
    MODEL_BASE_URL: baseUrl, MODEL_NAME: 'fake-model', MODEL_API_KEY: KEY, SHIFT_HOURS: '1', CYCLE_GAP_MINUTES: '0',
    MAX_CYCLES: '1', TIRION_TIMEOUT_SECONDS: '20', TIRION_BIN: join(root, 'fake-tirion'),
    WORKTREE_BASE_DIR: join(root, 'worktrees'), RUNS_DIR: join(root, 'runs'), SONAR_PROJECT: '', ...extra } as NodeJS.ProcessEnv;
  delete env.NODE_TEST_CONTEXT;
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(project, 'dist/index.js')], { cwd: root, env });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 40_000);
    child.on('close', (code, signal) => { clearTimeout(timer); done({ code, signal, output }); });
  });
}

function allRunText(dir = join(root, 'runs')): string {
  if (!existsSync(dir)) return '';
  return readdirSync(dir).map((name) => join(dir, name))
    .map((path) => (statSync(path).isDirectory() ? allRunText(path) : readFileSync(path, 'utf8'))).join('\n');
}
const cycleCommits = () => git('log', '--all', '--format=%B').split('\n').filter((line) => line.startsWith('Mutant-Cycle: ')).length;
const tirionCalls = () => (existsSync(join(root, 'tirion-calls'))
  ? readFileSync(join(root, 'tirion-calls'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []);

function expectMainUntouched() {
  expect(git('log', 'main', '--format=%s').trim()).toBe('start');
  expect(git('branch', '--show-current').trim()).toBe('main');
  expect(git('status', '--porcelain').trim()).toBe('');
}

test('a missed bug gets one reviewed test, committed on its own branch', async () => {
  proposal = '```json\n' + JSON.stringify(MISSED, null, 2) + '\n```';
  const run = await runWorker();
  expect(run.code, run.output).toBe(0);
  expect(cycleCommits(), run.output).toBe(1);
  const branch = git('log', '--all', '--format=%H', '--grep=Mutant-Cycle').trim();
  expect(git('show', '--name-only', '--format=', branch).trim()).toBe('test/boundary.test.mjs');
  expectMainUntouched();
  const calls = tirionCalls();
  expect(calls).toHaveLength(1);
  expect(calls[0].source, 'Tirion must see the original code').toBe(SOURCE);
  expect(calls[0].args.join(' ')).toContain('--deny-tool read_slice');
  expect(prompts[0], 'the Saboteur must be shown real source').toContain('return age >= 18');
  expect(prompts.at(-1), 'the Inspector must be shown the new test').toContain('18 is an adult');
  expect(run.output + allRunText()).not.toContain(KEY);
}, 60_000);

test('a bug the tests already catch ends the cycle without calling Tirion', async () => {
  proposal = JSON.stringify(CAUGHT);
  const run = await runWorker();
  expect(run.code, run.output).toBe(0);
  expect(allRunText()).toMatch(/caught/i);
  expect(tirionCalls()).toHaveLength(0);
  expect(cycleCommits()).toBe(0);
  expectMainUntouched();
}, 60_000);

test('nothing is committed when the Inspector rejects the test', async () => {
  verdict = '{"approve": false, "reason": "Duplicate"}';
  const run = await runWorker();
  expect(run.code, run.output).toBe(0);
  expect(tirionCalls()).toHaveLength(1);
  expect(cycleCommits()).toBe(0);
  expect(allRunText()).toMatch(/reject/i);
  expectMainUntouched();
}, 60_000);

test('an unusable proposal is recorded and does not end the shift with an error', async () => {
  proposal = 'I could not find a bug.';
  const run = await runWorker();
  expect(run.code, run.output).toBe(0);
  expect(tirionCalls()).toHaveLength(0);
  expect(cycleCommits()).toBe(0);
  expectMainUntouched();
}, 60_000);

test('after SIGKILL the same command resumes at the saved step and commits once', async () => {
  writeFileSync(join(root, 'crash-once'), '');
  const first = await runWorker();
  expect(first.signal, first.output).toBe('SIGKILL');
  const saboteurCalls = prompts.length;
  expect(saboteurCalls).toBe(1);
  const second = await runWorker();
  expect(second.code, second.output).toBe(0);
  expect(allRunText()).toMatch(/RESUMED cycle 1 from step write_test/);
  expect(prompts.filter((body) => !body.includes('Inspector agent')), 'pick must not run again').toHaveLength(1);
  expect(tirionCalls()).toHaveLength(2);
  expect(cycleCommits()).toBe(1);
  expect(readdirSync(join(root, 'runs')).filter((name) => statSync(join(root, 'runs', name)).isDirectory()), 'one shift, not two').toHaveLength(1);
  expectMainUntouched();
}, 100_000);

const withSonar = () => ({ SONAR_PROJECT: 'demo', SONAR_URL: baseUrl.replace('/v1', '') });

test('the Scout reads SonarQube and its choice is the file the crew works on', async () => {
  addAlpha();
  const run = await runWorker(withSonar());
  expect(run.code, run.output).toBe(0);
  const scout = prompts.find((body) => body.includes('Scout agent')) ?? '';
  expect(scout, 'the Scout must see the measures').toMatch(/src\/math\.mjs[^\n]*17/);
  expect(scout, 'the Scout must see open issues').toContain('Simplify this comparison');
  expect(scout, 'only files from the repo are offered').not.toContain('not-in-the-repo');
  expect(prompts[1], 'the Saboteur gets the chosen file').toContain('return age >= 18');
  expect(allRunText()).toMatch(/Scout chose src\/math\.mjs/);
  expect(cycleCommits(), run.output).toBe(1);
  expectMainUntouched();
}, 60_000);

test('when SonarQube is down the crew uses the normal order and says so', async () => {
  addAlpha();
  sonarUp = false;
  proposal = JSON.stringify({ file: 'src/alpha.mjs', originalText: 'list[0]', replacementText: 'list[1]', reason: 'Off by one' });
  const run = await runWorker(withSonar());
  expect(run.code, run.output).toBe(0);
  expect(allRunText()).toMatch(/SonarQube (was|is) not available/);
  expect(prompts.find((body) => body.includes('Saboteur agent'))).toContain('return list[0]');
  expectMainUntouched();
}, 60_000);

test('a Scout answer that is not a real source file is ignored', async () => {
  addAlpha();
  scoutAnswer = '{"file": "../../secret.mjs", "reason": "Outside"}';
  const run = await runWorker(withSonar());
  expect(run.code, run.output).toBe(0);
  expect(prompts.find((body) => body.includes('Saboteur agent'))).toContain('return list[0]');
  expect(prompts.find((body) => body.includes('Saboteur agent'))).not.toContain('secret.mjs');
  expectMainUntouched();
}, 60_000);

test('after SIGKILL with SonarQube on, the Scout is not asked again', async () => {
  addAlpha();
  writeFileSync(join(root, 'crash-once'), '');
  const first = await runWorker(withSonar());
  expect(first.signal, first.output).toBe('SIGKILL');
  const second = await runWorker(withSonar());
  expect(second.code, second.output).toBe(0);
  expect(allRunText()).toMatch(/RESUMED cycle 1 from step write_test/);
  expect(prompts.filter((body) => body.includes('Scout agent'))).toHaveLength(1);
  expect(allRunText(), 'the result names the chosen file').toMatch(/"file": "src\/math\.mjs"/);
  expect(cycleCommits()).toBe(1);
  expectMainUntouched();
}, 100_000);
