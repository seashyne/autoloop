/**
 * End-to-end check of the npm round trip:
 *
 *   1. install @autoloop/plugin-hello from npm into the plugin folder
 *   2. reload the backend so the loader picks it up
 *   3. run a workflow that uses the node the plugin provides
 *   4. assert the output really came from the installed plugin
 *
 * Usage: node scripts/verify-npm-install.mjs [baseUrl]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const base = process.argv[2] ?? process.env.BASE ?? 'http://127.0.0.1:5678';
const repoRoot = resolve(new URL('..', import.meta.url).pathname);
const pluginDir = join(repoRoot, 'plugins');
const installed = join(pluginDir, 'node_modules', '@autoloop', 'plugin-hello');

function step(message) {
  console.log(`\n▸ ${message}`);
}

function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

/* 1 ---------------------------------------------------------------- */
step('checking the registry');
const published = execFileSync('npm', ['view', '@autoloop/plugin-hello', 'version'], {
  encoding: 'utf8',
}).trim();
console.log(`  @autoloop/plugin-hello@${published} is on npm`);
if (!published) fail('the plugin is not published');

/* 2 ---------------------------------------------------------------- */
step('installing the plugin from npm');
if (existsSync(installed)) rmSync(installed, { recursive: true, force: true });
execFileSync(
  'npm',
  ['install', '@autoloop/plugin-hello', '--prefix', pluginDir, '--no-audit', '--no-fund'],
  { stdio: 'inherit' },
);
if (!existsSync(join(installed, 'autoloop-plugin.json'))) {
  fail(`the plugin was not installed into ${installed}`);
}
console.log(`  installed into ${installed}`);

/* 3 ---------------------------------------------------------------- */
step('reloading the backend');
const reload = await fetch(`${base}/api/plugins/reload`, { method: 'POST' });
if (!reload.ok) fail(`reload failed: ${reload.status}`);
const { plugins } = await reload.json();
const loaded = plugins.find((plugin) => plugin.name === 'autoloop-plugin-hello');
if (!loaded) fail('the backend did not load the installed plugin');
console.log(`  loaded: ${loaded.name} v${loaded.version} → ${loaded.nodeTypes.join(', ')}`);

const nodes = await (await fetch(`${base}/api/nodes`)).json();
if (!nodes.nodes.some((node) => node.name === 'hello.npmGreet')) {
  fail('the node type of the installed plugin is missing from /api/nodes');
}
console.log('  the node type is in the palette');

/* 4 ---------------------------------------------------------------- */
step('running a workflow with the installed node');
const workflow = {
  name: 'Verify: plugin installed from npm',
  nodes: [
    {
      id: 'v1',
      name: 'When clicking Execute',
      type: 'autoloop.manualTrigger',
      typeVersion: 1,
      position: [80, 80],
      parameters: {},
    },
    {
      id: 'v2',
      name: 'Greet from npm',
      type: 'hello.npmGreet',
      typeVersion: 1,
      position: [320, 80],
      parameters: { greeting: 'Hi' },
    },
  ],
  connections: {
    'When clicking Execute': { main: [[{ node: 'Greet from npm', type: 'main', index: 0 }]] },
  },
};

const created = await fetch(`${base}/api/workflows`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(workflow),
});
const { workflow: saved } = await created.json();

const run = await fetch(`${base}/api/workflows/${saved.id}/run`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mode: 'manual', payload: { name: 'autoloop' } }),
});
const { execution } = await run.json();

if (execution.status !== 'success') {
  fail(`the execution failed: ${execution.error?.message ?? execution.status}`);
}

const output = (execution.data?.['Greet from npm'] ?? [])
  .flat(2)
  .filter(Boolean)
  .map((item) => item.json);

console.log(`  output: ${JSON.stringify(output)}`);

const greeting = output.find((item) => item?.installedFrom === '@autoloop/plugin-hello');
if (!greeting) fail('the output did not come from the installed plugin');
if (!String(greeting.greeting ?? '').includes('autoloop')) {
  fail(`the plugin did not run correctly: ${JSON.stringify(greeting)}`);
}

console.log('\n✔ the npm round trip works: published → installed → loaded → executed');
