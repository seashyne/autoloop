/**
 * @autoloop/sdk — build autoloop nodes and plugins.
 *
 * ```ts
 * import { defineNode } from '@autoloop/sdk';
 *
 * export default defineNode({
 *   type: 'acme.greet',
 *   displayName: 'Greet',
 *   group: ['transform'],
 *   version: 1,
 *   description: 'Greets someone',
 *   inputs: [{ type: 'main' }],
 *   outputs: [{ type: 'main' }],
 *   properties: [
 *     { displayName: 'Name', name: 'name', type: 'string', default: 'world' },
 *   ],
 *   async execute({ getNodeParameter }) {
 *     return [[{ json: { greeting: `Hello, ${getNodeParameter('name', 'world')}!` } }]];
 *   },
 * });
 * ```
 */

import type {
  CodeRuntime,
  CredentialValue,
  ExecutionMode,
  Helpers,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  NodeOutputData,
  Workflow,
} from '@autoloop/core';

export type {
  CodeRuntime,
  CredentialValue,
  ExecutionMode,
  Helpers,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  NodeOutputData,
  Workflow,
};

/* ------------------------------------------------------------------ */
/* Node definition                                                     */
/* ------------------------------------------------------------------ */

/** Everything a node implementation can use. */
export interface NodeApi {
  /** Items of every input, indexed by input position. */
  getInputData(): INodeExecutionData[][];
  /** Items of the first input. */
  getItems(): INodeExecutionData[];
  /** Reads a parameter, resolving `{{ }}` expressions against the current item. */
  getNodeParameter(name: string, defaultValue?: any, itemIndex?: number): any;
  /** Credentials of the given type, resolved by the host. */
  getCredentials(type: string): CredentialValue | undefined;
  /** Persistent, per-workflow scratch space. */
  getWorkflowStaticData(scope: string): Record<string, any>;
  /** The execution mode (`manual`, `trigger`, `webhook`, `internal`). */
  getMode(): ExecutionMode;
  /** Resolves a code sandbox runtime (`auto` picks the strongest one). */
  getRuntime(name?: string): CodeRuntime | undefined;
  /** HTTP helper provided by the host. */
  helpers: Helpers;
  /** Writes a line into the execution log. */
  log(message: string, ...args: any[]): void;
  /** Marks the node as failed-but-continuing. */
  continueOnFail(): void;
}

/** The `execute` implementation of a node. */
export type NodeExecutor = (api: NodeApi) => Promise<NodeOutputData> | NodeOutputData;

/**
 * A node definition as written by plugin authors — the same shape as
 * `INodeTypeDescription` plus the `execute` implementation.
 */
export interface NodeDefinition extends Omit<INodeTypeDescription, 'name'> {
  /** Node type key, e.g. `acme.greet`. Must be unique. */
  type: string;
  /** Implementation of the node. */
  execute: NodeExecutor;
}

/**
 * Turns a node definition into a node type the engine can execute.
 *
 * The `execute` function receives a context object with the `this` of the
 * n8n-style node API, so it can be written as a method as well.
 */
export function defineNode(definition: NodeDefinition): INodeType {
  const { type, execute, ...description } = definition;

  return {
    description: {
      ...description,
      name: type,
      defaults: description.defaults ?? { name: description.displayName, color: '#7B61FF' },
      inputs: description.inputs ?? [{ type: 'main', displayName: '' }],
      outputs: description.outputs ?? [{ type: 'main', displayName: '' }],
      properties: description.properties ?? [],
    },
    async execute(this: any) {
      const api: NodeApi = {
        getInputData: () => this.getInputData(),
        getItems: () => this.getInputData()[0] ?? [],
        getNodeParameter: (name, defaultValue, itemIndex) =>
          this.getNodeParameter(name, defaultValue, itemIndex),
        getCredentials: (type) => this.getCredentials(type),
        getWorkflowStaticData: (scope) => this.getWorkflowStaticData(scope),
        getMode: () => this.getMode(),
        getRuntime: (name) => this.getRuntime(name),
        helpers: this.helpers,
        log: (message, ...args) => this.log(message, ...args),
        continueOnFail: () => this.continueOnFail(),
      };
      return execute(api);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Plugin definition                                                   */
/* ------------------------------------------------------------------ */

export interface PluginDefinition {
  /** Unique plugin name, e.g. `acme-tools`. */
  name: string;
  /** Semantic version of the plugin. */
  version: string;
  /** One-line description shown in the editor. */
  description?: string;
  /** Node types provided by this plugin. */
  nodes: INodeType[];
  /** Credential types the plugin understands. */
  credentials?: { name: string; displayName: string; type?: string }[];
}

/** Groups nodes into a plugin. */
export function definePlugin(plugin: PluginDefinition): PluginDefinition {
  return plugin;
}

/* ------------------------------------------------------------------ */
/* Sandbox plugins                                                     */
/* ------------------------------------------------------------------ */

/**
 * The contract of a *sandboxed* plugin node.
 *
 * Sandbox plugins are plain JavaScript files that run inside the Coral
 * sandbox (MicroVM or container), so they cannot use Node APIs — only
 * plain data in, plain data out.
 */
export type SandboxPluginFunction = (
  items: Record<string, any>[],
  context: { now: string; env: Record<string, string> },
) => Record<string, any>[] | Promise<Record<string, any>[]>;

/* ------------------------------------------------------------------ */
/* Small helpers used inside node implementations                      */
/* ------------------------------------------------------------------ */

/** All items of the first input as plain JSON objects. */
export function itemsOf(items: INodeExecutionData[]): Record<string, any>[] {
  return items.map((item) => item.json ?? {});
}

/** Wraps plain objects back into execution items. */
export function toItems(rows: Record<string, any>[]): INodeExecutionData[] {
  return rows.map((row) => ({ json: row }));
}

/** Reads a dotted path from an object, e.g. `user.name`. */
export function get(source: any, path: string): any {
  if (!path) return source;
  let current = source;
  for (const segment of path.split('.')) {
    if (current === null || current === undefined) return undefined;
    current = current[segment];
  }
  return current;
}

/** Coerces a value to a number, the way the `number` parameter type does. */
export function num(value: any): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}
