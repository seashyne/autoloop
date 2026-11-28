import { randomUUID } from 'node:crypto';

import { resolveValue } from './expression.js';
import type {
  CodeRuntime,
  CodeRuntimeResolver,
  CredentialValue,
  ExecutionContext,
  ExecutionEvent,
  ExecutionRecord,
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  NodeOutputData,
  NodeRunError,
  NodeTypeRegistry,
  Workflow,
  WorkflowNode,
} from './types.js';

export type { NodeTypeRegistry, NodeRunError };

export interface EngineRunOptions {
  workflow: Workflow;
  registry: NodeTypeRegistry;
  context: ExecutionContext;
  resolveCredentials?: (credentialType: string, credentialName: string) => CredentialValue | undefined;
  emit?: (event: ExecutionEvent) => void;
  /** Max number of times a single node may run (loop protection). */
  maxNodeRuns?: number;
  /** Start execution from a specific node (manual "execute node" / webhook). */
  startNode?: string;
  /** Resolver used by nodes that need a code sandbox. */
  runtimes?: CodeRuntimeResolver;
}

interface ExecutionTask {
  nodeName: string;
  batches: Map<number, INodeExecutionData[][]>;
}

const DEFAULT_MAX_NODE_RUNS = 1000;

/**
 * Runs a workflow graph.
 *
 * Model: a node produces one *run* per incoming batch (n8n v1 semantics).
 * A run is an array of output branches; branch 0 is the default "main"
 * output. Connections address a branch index, and the connection target's
 * `index` selects which input of that target receives the data.
 */
export class WorkflowEngine {
  private readonly options: EngineRunOptions;
  private readonly workflow: Workflow;
  private readonly registry: NodeTypeRegistry;
  private readonly nodeMap = new Map<string, WorkflowNode>();
  private readonly nodeRuns = new Map<string, NodeOutputData[]>();
  private readonly runCount = new Map<string, number>();
  private readonly outputs: Record<string, any[][]> = {};
  private readonly logs: ExecutionRecord['logs'] = [];
  private readonly maxNodeRuns: number;

  private execution!: ExecutionRecord;
  private canceled = false;

  constructor(options: EngineRunOptions) {
    this.options = options;
    this.workflow = options.workflow;
    this.registry = options.registry;
    this.maxNodeRuns = options.maxNodeRuns ?? DEFAULT_MAX_NODE_RUNS;
    for (const node of options.workflow.nodes ?? []) {
      this.nodeMap.set(node.name, node);
    }
  }

  static createExecutionId(): string {
    return randomUUID();
  }

  async run(): Promise<ExecutionRecord> {
    const startedAt = new Date();
    this.execution = {
      id: this.options.context.executionId,
      workflowId: this.workflow.id ?? '',
      workflowName: this.workflow.name,
      status: 'running',
      mode: this.options.context.mode,
      startedAt: startedAt.toISOString(),
      data: {},
      logs: this.logs,
    };

    this.emit({ type: 'execution-started', executionId: this.execution.id, timestamp: startedAt.toISOString() });

    try {
      await this.runGraph();
      this.execution.status = this.canceled ? 'canceled' : 'success';
    } catch (error) {
      this.execution.status = 'error';
      this.execution.error = {
        message: (error as Error).message ?? String(error),
        stack: (error as Error).stack,
        node: (error as NodeRunError).nodeName,
      };
      this.log('error', this.execution.error.message);
    }

    const finishedAt = new Date();
    this.execution.finishedAt = finishedAt.toISOString();
    this.execution.durationMs = finishedAt.getTime() - startedAt.getTime();

    this.emit({
      type: 'execution-finished',
      executionId: this.execution.id,
      status: this.execution.status,
      error: this.execution.error,
      timestamp: finishedAt.toISOString(),
    });

    return this.execution;
  }

  /* ---------------------------------------------------------------- */
  /* Graph traversal                                                   */
  /* ---------------------------------------------------------------- */

  private async runGraph(): Promise<void> {
    const queue: ExecutionTask[] = [];
    const multiInputPending = new Map<string, Map<number, INodeExecutionData[][]>>();
    const multiInputFired = new Set<string>();

    const entryNodes = this.resolveEntryNodes();
    for (const node of entryNodes) {
      queue.push({
        nodeName: node.name,
        batches: new Map([[0, [[{ json: this.triggerItem(node) }]]]]),
      });
    }

    while (queue.length > 0) {
      if (this.canceled) break;
      const task = queue.shift()!;
      const node = this.nodeMap.get(task.nodeName);
      if (!node) continue;

      const produced = await this.executeNode(node, task);
      if (!produced) continue;

      // Deliver the produced branches to downstream nodes.
      for (const [outputIndex, items] of produced.entries()) {
        const targets = this.getTargets(node.name, outputIndex);
        for (const target of targets) {
          if (items.length === 0) continue;
          const targetNode = this.nodeMap.get(target.node);
          if (!targetNode) continue;
          if (targetNode.disabled) {
            // Disabled nodes pass data through to their own downstream.
            for (const [idx, passItems] of produced.entries()) {
              for (const passTarget of this.getTargets(targetNode.name, idx)) {
                this.deliver(queue, multiInputPending, multiInputFired, passTarget, passItems);
              }
            }
            continue;
          }
          this.deliver(queue, multiInputPending, multiInputFired, target, items);
        }
      }
    }
  }

  private deliver(
    queue: ExecutionTask[],
    pending: Map<string, Map<number, INodeExecutionData[][]>>,
    fired: Set<string>,
    target: { node: string; index: number },
    items: INodeExecutionData[],
  ): void {
    const targetNode = this.nodeMap.get(target.node);
    if (!targetNode) return;
    const inputCount = this.inputCount(targetNode);

    if (inputCount <= 1) {
      queue.push({
        nodeName: target.node,
        batches: new Map([[target.index, [items]]]),
      });
      return;
    }

    let nodePending = pending.get(target.node);
    if (!nodePending) {
      nodePending = new Map();
      pending.set(target.node, nodePending);
    }
    const inputBatches = nodePending.get(target.index) ?? [];
    inputBatches.push(items);
    nodePending.set(target.index, inputBatches);

    if (fired.has(target.node)) return;
    const required = this.requiredInputCount(targetNode);
    let ready = true;
    for (let i = 0; i < required; i++) {
      if (!nodePending.get(i)?.length) {
        ready = false;
        break;
      }
    }
    if (!ready) return;

    fired.add(target.node);
    queue.push({ nodeName: target.node, batches: nodePending });
  }

  private resolveEntryNodes(): WorkflowNode[] {
    const nodes = this.workflow.nodes.filter((node) => !node.disabled);
    if (this.options.startNode) {
      const explicit = this.nodeMap.get(this.options.startNode);
      if (explicit) return [explicit];
    }

    const manualTriggers = nodes.filter((node) => this.isTrigger(node) && this.isManualTrigger(node));
    if (manualTriggers.length > 0) return manualTriggers;

    const triggers = nodes.filter((node) => this.isTrigger(node));
    if (triggers.length > 0) return triggers;

    // No trigger at all: start from every node without incoming connections.
    const roots = nodes.filter((node) => this.incomingTargets(node.name).length === 0);
    if (roots.length > 0) return roots;
    return nodes.slice(0, 1);
  }

  private triggerItem(node: WorkflowNode): Record<string, any> {
    const payload = this.options.context.triggerPayload;
    if (payload) return payload;
    return { timestamp: new Date().toISOString(), node: node.name };
  }

  private isTrigger(node: WorkflowNode): boolean {
    const type = this.registry.get(node.type, node.typeVersion);
    return Boolean(type?.description.trigger);
  }

  private isManualTrigger(node: WorkflowNode): boolean {
    return node.type.endsWith('manualTrigger');
  }

  private inputCount(node: WorkflowNode): number {
    const type = this.registry.get(node.type, node.typeVersion);
    return type?.description.inputs?.length ?? 1;
  }

  private requiredInputCount(node: WorkflowNode): number {
    const type = this.registry.get(node.type, node.typeVersion);
    const inputs = type?.description.inputs ?? [];
    if (inputs.length === 0) return 0;
    const requiredCount = inputs.filter((input) => input.required).length;
    return Math.max(requiredCount, inputs.length);
  }

  private getTargets(nodeName: string, outputIndex: number): { node: string; index: number }[] {
    const connection = this.workflow.connections?.[nodeName];
    const main = connection?.main;
    if (!main) return [];
    const branch = main[outputIndex];
    if (!branch) return [];
    return branch.map((target) => ({ node: target.node, index: target.index ?? 0 }));
  }

  private incomingTargets(nodeName: string): { node: string; index: number }[] {
    const result: { node: string; index: number }[] = [];
    for (const [sourceName, connection] of Object.entries(this.workflow.connections ?? {})) {
      for (const branch of connection.main ?? []) {
        for (const target of branch) {
          if (target.node === nodeName) result.push({ node: sourceName, index: target.index ?? 0 });
        }
      }
    }
    return result;
  }

  /* ---------------------------------------------------------------- */
  /* Node execution                                                    */
  /* ---------------------------------------------------------------- */

  private async executeNode(
    node: WorkflowNode,
    task: ExecutionTask,
  ): Promise<NodeOutputData | undefined> {
    const count = (this.runCount.get(node.name) ?? 0) + 1;
    this.runCount.set(node.name, count);
    if (count > this.maxNodeRuns) {
      throw Object.assign(new Error(`Loop limit exceeded at node "${node.name}"`), {
        nodeName: node.name,
      });
    }

    const type = this.registry.get(node.type, node.typeVersion);
    if (!type) {
      throw Object.assign(new Error(`Unknown node type "${node.type}"`), { nodeName: node.name });
    }

    this.emit({
      type: 'node-started',
      executionId: this.execution.id,
      node: node.name,
      timestamp: new Date().toISOString(),
    });

    const runner = type.trigger ?? type.execute;
    if (!runner) {
      throw Object.assign(new Error(`Node "${node.name}" has no implementation`), {
        nodeName: node.name,
      });
    }

    const inputData = this.buildInputData(task);
    const functions = this.createFunctions(node, inputData);

    const maxTries = node.retryOnFail ? Math.max(1, node.maxTries ?? 3) : 1;
    let attempt = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      attempt++;
      try {
        const result = await runner.call(functions);
        const normalized = this.normalizeOutput(result);
        this.recordRun(node, normalized);
        this.emit({
          type: 'node-finished',
          executionId: this.execution.id,
          node: node.name,
          data: normalized,
          timestamp: new Date().toISOString(),
        });
        return normalized;
      } catch (error) {
        const err = error as Error;
        if (attempt < maxTries) {
          this.log('warn', `Node "${node.name}" failed, retry ${attempt}/${maxTries}: ${err.message}`);
          await sleep((node.waitBetweenTries ?? 1000) * attempt);
          continue;
        }

        this.emit({
          type: 'node-failed',
          executionId: this.execution.id,
          node: node.name,
          error: { message: err.message, stack: err.stack },
          timestamp: new Date().toISOString(),
        });

        const policy = node.onError ?? 'stopWorkflow';
        if (policy === 'stopWorkflow') {
          throw Object.assign(new Error(err.message), { nodeName: node.name, stack: err.stack });
        }

        this.log('error', `Node "${node.name}" failed but will continue: ${err.message}`);
        const errorItem: INodeExecutionData = {
          json: { error: err.message, node: node.name },
        };
        const outputIndex = policy === 'continueErrorOutput' ? 1 : 0;
        const output: NodeOutputData = [[], []];
        output[outputIndex] = [errorItem];
        this.recordRun(node, output);
        return output;
      }
    }
  }

  private buildInputData(task: ExecutionTask): INodeExecutionData[][] {
    const inputs: INodeExecutionData[][] = [];
    const maxIndex = Math.max(0, ...[...task.batches.keys()]);
    for (let i = 0; i <= maxIndex; i++) {
      const batches = task.batches.get(i) ?? [];
      const items: INodeExecutionData[] = [];
      for (const batch of batches) items.push(...batch);
      inputs.push(items);
    }
    if (inputs.length === 0) inputs.push([]);
    return inputs;
  }

  private normalizeOutput(result: any): NodeOutputData {
    if (!result) return [[]];
    if (!Array.isArray(result)) return [[result as INodeExecutionData]];
    // A single run output: array of branches, each branch an array of items.
    if (result.length === 0) return [[]];
    const looksLikeBranch = result.every(
      (branch: any) => Array.isArray(branch) && branch.every((item: any) => item && typeof item === 'object' && 'json' in item),
    );
    if (looksLikeBranch) return result as NodeOutputData;
    // Otherwise treat it as a flat list of items.
    const flat = (result as any[]).filter((item) => item && typeof item === 'object' && 'json' in item);
    return [flat];
  }

  private recordRun(node: WorkflowNode, output: NodeOutputData): void {
    const runs = this.nodeRuns.get(node.name) ?? [];
    runs.push(output);
    this.nodeRuns.set(node.name, runs);

    const merged = this.outputs[node.name] ?? [];
    for (let i = 0; i < output.length; i++) {
      const existing = merged[i] ?? [];
      merged[i] = existing.concat(output[i] ?? []);
    }
    this.outputs[node.name] = merged;

    if (!this.execution.data) this.execution.data = {};
    this.execution.data[node.name] = merged as any;
  }

  private createFunctions(node: WorkflowNode, inputData: INodeExecutionData[][]): IExecuteFunctions {
    const engine = this;

    const functions: IExecuteFunctions = {
      getInputData: () => inputData,
      getMode: () => engine.options.context.mode,
      getContext: () => engine.options.context,
      getWorkflow: () => ({
        id: engine.workflow.id,
        name: engine.workflow.name,
        active: engine.workflow.active,
      }),
      getNodeParameter(name, defaultValue, itemIndex = 0) {
        const raw = node.parameters?.[name];
        if (raw === undefined || raw === null || raw === '') return defaultValue;
        const context = engine.buildExpressionContext(inputData, itemIndex);
        const resolved = resolveValue(raw, context);
        return resolved === undefined ? defaultValue : resolved;
      },
      getCredentials(credentialType) {
        const credentialName = node.credentials?.[credentialType]?.name;
        if (!credentialName) return undefined;
        return engine.options.resolveCredentials?.(credentialType, credentialName);
      },
      getRuntime(name?: string): CodeRuntime | undefined {
        return engine.options.runtimes?.(name);
      },
      getWorkflowStaticData(scope) {
        const scopeKey = `node:${node.name}:${scope}`;
        (engine.options.context.staticData ??= {});
        engine.options.context.staticData[scopeKey] ??= {};
        return engine.options.context.staticData[scopeKey]!;
      },
      helpers: {
        async httpRequest(request) {
          const controller = new AbortController();
          const timeout = request.timeout ?? 30000;
          const timer = setTimeout(() => controller.abort(), timeout);
          try {
            const headers: Record<string, string> = {};
            for (const [key, value] of Object.entries(request.headers ?? {})) {
              headers[key] = String(value);
            }
            const init: RequestInit = {
              method: (request.method ?? 'GET').toUpperCase(),
              headers,
              signal: controller.signal,
            };
            if (request.body !== undefined && request.method && !['GET', 'HEAD'].includes(request.method.toUpperCase())) {
              if (typeof request.body === 'string') {
                headers['Content-Type'] ??= 'application/json';
                init.body = request.body;
              } else {
                headers['Content-Type'] ??= 'application/json';
                init.body = JSON.stringify(request.body);
              }
            }
            const response = await fetch(request.url, init);
            const responseHeaders: Record<string, any> = {};
            response.headers.forEach((value, key) => {
              responseHeaders[key] = value;
            });
            const contentType = response.headers.get('content-type') ?? '';
            let body: any;
            if (request.responseFormat === 'text' || !contentType.includes('json')) {
              body = await response.text();
            } else {
              const text = await response.text();
              try {
                body = text ? JSON.parse(text) : null;
              } catch {
                body = text;
              }
            }
            return { statusCode: response.status, headers: responseHeaders, body };
          } finally {
            clearTimeout(timer);
          }
        },
        async getBinaryDataBuffer() {
          throw new Error('Binary data is not supported yet');
        },
      },
      continueOnFail() {
        node.onError = 'continueRegularOutput';
      },
      log(message, ...args) {
        engine.log('info', message, node.name, ...args);
      },
    };

    return functions;
  }

  private buildExpressionContext(inputData: INodeExecutionData[][], itemIndex: number) {
    const items = inputData[0] ?? [];
    const item = items[Math.min(itemIndex, Math.max(items.length - 1, 0))];
    return {
      json: item?.json ?? this.triggerItemForContext(),
      nodeOutputs: this.outputs,
      execution: {
        id: this.options.context.executionId,
        mode: this.options.context.mode,
        startedAt: this.options.context.startedAt,
      },
      workflow: {
        id: this.workflow.id,
        name: this.workflow.name,
        active: this.workflow.active,
      },
      itemIndex,
      now: new Date(),
    };
  }

  private triggerItemForContext(): Record<string, any> {
    return this.options.context.triggerPayload ?? {};
  }

  /* ---------------------------------------------------------------- */
  /* Events / logs                                                     */
  /* ---------------------------------------------------------------- */

  private emit(event: ExecutionEvent): void {
    try {
      this.options.emit?.(event);
    } catch {
      /* listeners must never break execution */
    }
  }

  private log(level: 'info' | 'warn' | 'error', message: string, node?: string, ...args: any[]): void {
    const text = args.length ? `${message} ${args.map((a) => JSON.stringify(a)).join(' ')}` : message;
    this.logs?.push({ time: new Date().toISOString(), level, message: text, node });
    this.emit({
      type: 'log',
      executionId: this.execution.id,
      message: text,
      node,
      timestamp: new Date().toISOString(),
    });
  }

  cancel(): void {
    this.canceled = true;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}
