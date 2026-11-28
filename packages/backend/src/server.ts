import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

import {
  createDefaultRegistry,
  RuntimeRegistry,
  type LoadedPlugin,
  type NodeRegistry,
  type Workflow,
} from '@autoloop/core';

import { EventHub } from './events.js';
import { Executor } from './executor.js';
import { Store } from './store.js';

export interface ServerOptions {
  store: Store;
  hub: EventHub;
  executor: Executor;
  registry?: NodeRegistry;
  /** Folder served as the editor UI (defaults to `packages/editor-ui`). */
  staticRoot?: string;
  /** Code sandboxes available on this host. */
  runtimeRegistry?: RuntimeRegistry;
  /** Folder the plugins are loaded from. */
  pluginDir?: string;
  /** The currently loaded plugins. */
  plugins?: () => LoadedPlugin[];
  /** Re-scans the plugin folder. */
  reloadPlugins?: () => Promise<LoadedPlugin[]>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

/** The autoloop HTTP API plus the static editor UI. */
export function createAutoloopServer(options: ServerOptions): Server {
  const { store, hub, executor } = options;
  const registry = options.registry ?? createDefaultRegistry();
  const staticRoot = options.staticRoot ?? defaultStaticRoot();
  const startedAt = Date.now();

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      sendJson(res, 500, { error: (error as Error).message ?? 'internal error' });
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const path = url.pathname;

    if (path === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        version: '0.1.0',
        uptimeMs: Date.now() - startedAt,
      });
      return;
    }

    if (path === '/api/nodes') {
      sendJson(res, 200, { nodes: registry.describe() });
      return;
    }

    if (path === '/api/plugins') {
      const plugins = options.plugins?.() ?? [];
      sendJson(res, 200, {
        pluginDir: options.pluginDir ?? '',
        plugins: plugins.map((plugin) => ({
          name: plugin.name,
          version: plugin.version,
          description: plugin.description,
          type: plugin.type,
          dir: plugin.dir,
          nodeTypes: plugin.nodeTypes,
          error: plugin.error,
        })),
      });
      return;
    }

    if (path === '/api/plugins/reload' && req.method === 'POST') {
      if (!options.reloadPlugins) {
        sendJson(res, 400, { error: 'plugin reloading is not enabled' });
        return;
      }
      const plugins = await options.reloadPlugins();
      sendJson(res, 200, {
        plugins: plugins.map((plugin) => ({
          name: plugin.name,
          version: plugin.version,
          type: plugin.type,
          nodeTypes: plugin.nodeTypes,
          error: plugin.error,
        })),
      });
      return;
    }

    if (path === '/api/runtimes') {
      const runtimes = options.runtimeRegistry
        ? await options.runtimeRegistry.describe()
        : [];
      sendJson(res, 200, { runtimes });
      return;
    }

    if (path === '/api/events') {
      streamEvents(req, res, hub);
      return;
    }

    if (path === '/api/workflows') {
      if (req.method === 'GET') {
        sendJson(res, 200, { workflows: store.listWorkflows() });
        return;
      }
      if (req.method === 'POST') {
        const body = await readJson(req);
        const workflow = store.saveWorkflow(normalizeWorkflow(body));
        hub.publish({
          type: 'workflow-updated',
          executionId: 'workflow-updated',
          workflowId: workflow.id,
          timestamp: new Date().toISOString(),
        });
        sendJson(res, 201, { workflow });
        return;
      }
    }

    const workflowMatch = path.match(/^\/api\/workflows\/([^/]+)(\/executions|\/run)?$/);
    if (workflowMatch) {
      const id = decodeURIComponent(workflowMatch[1]!);
      if (workflowMatch[2] === '/executions') {
        if (req.method === 'GET') {
          sendJson(res, 200, { executions: store.listExecutions(id) });
          return;
        }
      } else if (workflowMatch[2] === '/run') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { error: 'use POST to run a workflow' });
          return;
        }
        const workflow = store.getWorkflow(id);
        if (!workflow) {
          sendJson(res, 404, { error: `workflow "${id}" not found` });
          return;
        }
        const body = await readJson(req).catch(() => ({}));
        const execution = await executor.run(workflow, {
          mode: body?.mode ?? 'manual',
          payload: body?.payload,
          startNode: body?.startNode,
        });
        sendJson(res, 200, { execution });
        return;
      } else if (req.method === 'GET') {
        const workflow = store.getWorkflow(id);
        if (!workflow) {
          sendJson(res, 404, { error: `workflow "${id}" not found` });
          return;
        }
        sendJson(res, 200, { workflow });
        return;
      } else if (req.method === 'PUT') {
        const body = await readJson(req);
        const workflow = store.saveWorkflow(normalizeWorkflow({ ...body, id }));
        sendJson(res, 200, { workflow });
        return;
      } else if (req.method === 'DELETE') {
        const deleted = store.deleteWorkflow(id);
        sendJson(res, deleted ? 200 : 404, { ok: deleted });
        return;
      } else if (req.method === 'POST') {
        const workflow = store.getWorkflow(id);
        if (!workflow) {
          sendJson(res, 404, { error: `workflow "${id}" not found` });
          return;
        }
        const body = await readJson(req).catch(() => ({}));
        const execution = await executor.run(workflow, {
          mode: body?.mode ?? 'manual',
          payload: body?.payload,
          startNode: body?.startNode,
        });
        sendJson(res, 200, { execution });
        return;
      }
    }

    if (path === '/api/executions') {
      if (req.method === 'GET') {
        sendJson(res, 200, { executions: store.listExecutions() });
        return;
      }
    }

    const executionMatch = path.match(/^\/api\/executions\/([^/]+)$/);
    if (executionMatch && req.method === 'GET') {
      const execution = store.getExecution(decodeURIComponent(executionMatch[1]!));
      if (!execution) {
        sendJson(res, 404, { error: 'execution not found' });
        return;
      }
      sendJson(res, 200, { execution });
      return;
    }

    const webhookMatch = path.match(/^\/webhook\/([^/]+)$/);
    if (webhookMatch && (req.method === 'POST' || req.method === 'GET')) {
      await handleWebhook(req, res, decodeURIComponent(webhookMatch[1]!), url);
      return;
    }

    if (path.startsWith('/api/')) {
      sendJson(res, 404, { error: `no route for ${req.method} ${path}` });
      return;
    }

    serveStatic(res, staticRoot, path);
  }

  async function executorRuntimes() {
    return options.runtimeRegistry ? await options.runtimeRegistry.describe() : [];
  }

  async function handleWebhook(
    req: IncomingMessage,
    res: ServerResponse,
    webhookPath: string,
    url: URL,
  ): Promise<void> {
    const workflow = findWebhookWorkflow(store.listWorkflows(), store, webhookPath, req.method ?? 'POST');
    if (!workflow) {
      sendJson(res, 404, { error: `no webhook registered for "${webhookPath}"` });
      return;
    }

    const raw = await readBody(req);
    const body = parseJsonBody(raw);
    const query = Object.fromEntries(url.searchParams.entries());
    const headers = req.headers as Record<string, string>;

    let response: { statusCode: number; headers: Record<string, any>; body: any } | undefined;
    const execution = await executor.run(workflow, {
      mode: 'webhook',
      payload: { body, query, headers },
      webhookResponder: (value) => {
        response = value;
      },
    });

    if (response) {
      res.writeHead(response.statusCode ?? 200, {
        'Content-Type': 'application/json; charset=utf-8',
        ...(response.headers ?? {}),
      });
      res.end(JSON.stringify(response.body ?? {}));
      return;
    }

    sendJson(res, 202, {
      executionId: execution.id,
      status: execution.status,
      workflow: workflow.name,
    });
  }

  return server;
}

/** Finds the workflow whose webhook node matches path + method. */
export function findWebhookWorkflow(
  summaries: { id: string }[],
  store: Store,
  webhookPath: string,
  method: string,
): Workflow | undefined {
  for (const summary of summaries) {
    const workflow = store.getWorkflow(summary.id);
    if (!workflow) continue;
    for (const node of workflow.nodes ?? []) {
      if (!node.type.endsWith('webhook')) continue;
      const nodePath = String(node.parameters?.path ?? '');
      const nodeMethod = String(node.parameters?.httpMethod ?? 'POST').toUpperCase();
      if (nodePath === webhookPath && nodeMethod === method.toUpperCase()) return workflow;
    }
  }
  return undefined;
}

/** Server-Sent Events stream of execution events. */
function streamEvents(req: IncomingMessage, res: ServerResponse, hub: EventHub): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 3000\n\n`);

  const send = (event: unknown): void => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  const unsubscribe = hub.subscribe(send);
  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15_000);
  heartbeat.unref?.();

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    res.end();
  });
}

function serveStatic(res: ServerResponse, root: string, path: string): void {
  if (!root || !existsSync(root)) {
    sendJson(res, 404, { error: 'editor UI is not built yet' });
    return;
  }

  const relative = path === '/' ? 'index.html' : normalize(path).replace(/^(\.\.[/\\])+/, '');
  let file = join(root, relative);
  if (!file.startsWith(resolve(root))) {
    sendJson(res, 403, { error: 'forbidden' });
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) {
    file = join(root, 'index.html');
  }
  if (!existsSync(file)) {
    sendJson(res, 404, { error: 'not found' });
    return;
  }

  res.writeHead(200, {
    'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  createReadStream(file).pipe(res);
}

/** Parses a request body as JSON when possible, otherwise keeps it as text. */
export function parseJsonBody(raw: string): any {
  const text = raw.trim();
  if (text === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk.toString();
      if (data.length > 10 * 1024 * 1024) reject(new Error('request body too large'));
    });
    req.on('end', () => resolvePromise(data));
    req.on('error', reject);
  });
}

async function readJson(req: IncomingMessage): Promise<any> {
  const raw = await readBody(req);
  if (raw.trim() === '') return {};
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`invalid JSON body: ${(error as Error).message}`);
  }
}

/** Fills in the fields the server owns (ids, timestamps). */
export function normalizeWorkflow(input: any): Workflow {
  const now = new Date().toISOString();
  return {
    ...input,
    id: input?.id ?? undefined,
    name: input?.name ?? 'Untitled workflow',
    nodes: Array.isArray(input?.nodes) ? input.nodes : [],
    connections: input?.connections ?? {},
    createdAt: input?.createdAt ?? now,
    updatedAt: now,
  };
}

function defaultStaticRoot(): string {
  const here = resolve(new URL('.', import.meta.url).pathname);
  // packages/backend/src -> packages/backend -> packages -> repo root
  return resolve(here, '..', '..', 'editor-ui');
}
