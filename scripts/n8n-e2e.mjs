#!/usr/bin/env node
/**
 * scripts/n8n-e2e.mjs — end-to-end test of an autoloop plugin inside a real n8n.
 *
 * It proves the whole chain:
 *
 *   1. our community node package is registered in n8n
 *   2. a workflow that uses it (plus a native n8n node) can be created
 *   3. the workflow runs, and the autoloop plugin's output survives the trip
 *      through n8n's own execution engine
 *
 * Usage:
 *   N8N_URL=http://127.0.0.1:5680 node scripts/n8n-e2e.mjs
 */

import { parse } from 'flatted';

const BASE = (process.env.N8N_URL ?? 'http://127.0.0.1:5680').replace(/\/$/, '');
const EMAIL = process.env.N8N_EMAIL ?? 'owner@autoloop.local';
const PASSWORD = process.env.N8N_PASSWORD ?? 'Autoloop12345';

/** The node type key n8n gives our community package. */
const NODE_TYPE = 'n8n-nodes-autoloop-hello.autoloopHello';

let cookie = '';
let failures = 0;

function check(label, ok, detail = '') {
  const mark = ok ? '✓' : '✗';
  console.log(`  ${mark} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
  return ok;
}

async function call(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.cookie = cookie;

  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  for (const raw of response.headers.getSetCookie?.() ?? []) {
    const pair = raw.split(';')[0];
    if (pair.startsWith('n8n-auth=')) cookie = pair;
  }

  const text = await response.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed };
}

async function login() {
  const setup = await call('/rest/owner/setup', {
    method: 'POST',
    body: {
      email: EMAIL,
      firstName: 'Autoloop',
      lastName: 'Owner',
      password: PASSWORD,
    },
  });

  if (setup.status === 200) return 'setup';

  const login = await call('/rest/login', {
    method: 'POST',
    body: { emailOrLdapLoginId: EMAIL, password: PASSWORD },
  });

  if (login.status === 200) return 'login';

  const reason = setup.body?.message ?? login.body?.message ?? JSON.stringify(setup.body);
  throw new Error(`cannot authenticate (setup ${setup.status}, login ${login.status}) — ${reason}`);
}

async function waitForExecution(executionId, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let last;

  while (Date.now() < deadline) {
    const { status, body } = await call(`/rest/executions/${executionId}?includeData=true`);
    const execution = body?.data ?? body;
    last = execution;
    if (status === 200 && execution && execution.status !== 'running' && execution.status !== 'new') {
      return execution;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  return last;
}

const WORKFLOW_NAME = `autoloop plugin in n8n ${new Date().toISOString()}`;

console.log(`▸ n8n at ${BASE}`);

// 1. authenticate -------------------------------------------------------------
const mode = await login();
check(`login succeeded (HTTP 200) — ${mode}`, true);

// 2. is our community node registered? ---------------------------------------
// n8n 2.x looks node types up through POST /rest/node-types.
const nodeTypes = await call('/rest/node-types', {
  method: 'POST',
  body: { nodeInfos: [{ name: NODE_TYPE, version: 1 }] },
});
const descriptions = Array.isArray(nodeTypes.body) ? nodeTypes.body : (nodeTypes.body?.data ?? []);
// n8n answers with the node description itself — the name is the one from the
// package, the lookup key is the prefixed one.
const registered = descriptions.some((node) => node.name === 'autoloopHello');
check(
  `node type "${NODE_TYPE}" exists`,
  registered,
  descriptions.length ? `displayName: ${descriptions[0].displayName}` : `HTTP ${nodeTypes.status}`,
);

// 3. create a workflow that uses it ------------------------------------------
const nodes = [
  {
    id: 'manual-trigger-1',
    name: 'Manual Trigger',
    type: 'n8n-nodes-base.manualTrigger',
    typeVersion: 1,
    position: [0, 0],
    parameters: {},
  },
  {
    id: 'autoloop-hello-1',
    name: 'Autoloop Hello',
    type: NODE_TYPE,
    typeVersion: 1,
    position: [220, 0],
    parameters: { greeting: 'สวัสดี' },
  },
  {
    id: 'no-op-1',
    name: 'No Operation',
    type: 'n8n-nodes-base.noOp',
    typeVersion: 1,
    position: [440, 0],
    parameters: {},
  },
];

const connections = {
  'Manual Trigger': { main: [[{ node: 'Autoloop Hello', type: 'main', index: 0 }]] },
  'Autoloop Hello': { main: [[{ node: 'No Operation', type: 'main', index: 0 }]] },
};

const created = await call('/rest/workflows', {
  method: 'POST',
  body: {
    name: WORKFLOW_NAME,
    nodes,
    connections,
    settings: {
      executionOrder: 'v1',
      saveManualExecutions: true,
      saveDataSuccessExecution: 'all',
      saveDataErrorExecution: 'all',
    },
  },
});

const workflowId = created.body?.data?.id ?? created.body?.id;
check('workflow created (HTTP 200)', created.status === 200 && Boolean(workflowId), `id: ${workflowId}`);

// 4. execute it ---------------------------------------------------------------
const run = await call(`/rest/workflows/${workflowId}/run`, {
  method: 'POST',
  body: { triggerToStartFrom: { name: 'Manual Trigger' } },
});

const executionId =
  run.body?.data?.executionId ?? run.body?.executionId ?? run.body?.data?.id ?? run.body?.id;
check('execution triggered (HTTP 200)', run.status === 200 && Boolean(executionId), `execution id: ${executionId}`);

if (!executionId) {
  console.log(JSON.stringify(run.body, null, 2));
}

// 5. read the result ----------------------------------------------------------
const execution = executionId ? await waitForExecution(executionId) : null;

check('execution finished successfully', execution?.status === 'success', `status: ${execution?.status}`);
if (execution?.status !== 'success') {
  console.log(JSON.stringify(execution, null, 2).slice(0, 4000));
}

// n8n stores the execution data in the `flatted` format — decode it before
// looking at the items a node produced.
const decoded = execution?.data ? parse(execution.data) : undefined;
const data = decoded?.resultData?.runData ?? {};
const ourItems = data['Autoloop Hello']?.[0]?.data?.main?.[0] ?? [];
const noOpItems = data['No Operation']?.[0]?.data?.main?.[0] ?? [];
const first = ourItems[0]?.json ?? {};

check('the plugin produced its output', ourItems.length > 0, `${ourItems.length} item(s)`);
check(
  'the greeting text is correct',
  typeof first.greeting === 'string' && first.greeting.includes('สวัสดี'),
  first.greeting ?? '(no greeting field)',
);
check(
  'the plugin ran the autoloop build',
  first.installedFrom === '@autoloop/plugin-hello',
  first.installedFrom ?? '(no installedFrom field)',
);
check(
  'a native n8n node received the item',
  noOpItems.length === ourItems.length && noOpItems.length > 0,
  `noOp items: ${noOpItems.length}`,
);

console.log('');
console.log(failures === 0 ? '✓ all checks passed' : `✗ ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
