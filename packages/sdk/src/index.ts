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
 *
 * The package depends on `@autoloop/sdk-types` only — it never touches the
 * autoloop core, so it can be installed from npm and used by anyone.
 */

import type {
  AutoloopNode,
  CodeRuntime,
  CredentialValue,
  ExecutionMode,
  Helpers,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  NodeExecuteApi,
  NodeOutputData,
  PluginDefinition,
  SandboxPluginFunction,
  Workflow,
} from '@autoloop/sdk-types';

export type {
  AutoloopNode,
  CodeRuntime,
  CredentialValue,
  ExecutionMode,
  Helpers,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  NodeExecuteApi,
  NodeOutputData,
  PluginDefinition,
  SandboxPluginFunction,
  Workflow,
};

/* ------------------------------------------------------------------ */
/* Node definition                                                     */
/* ------------------------------------------------------------------ */

/**
 * Everything a node implementation can use.
 *
 * It is the engine API with the ergonomics a plugin author expects:
 * `getItems()` instead of `getInputData()[0]`, and so on.
 */
export interface NodeApi extends NodeExecuteApi {
  /** Items of the first input. */
  getItems(): INodeExecutionData[];
  /** The workflow the node belongs to. */
  getWorkflow(): { id?: string; name?: string; active?: boolean };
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
 * The `execute` function receives an API object with the context of the
 * n8n-style node API, so it can be written as a method as well.
 */
export function defineNode(definition: NodeDefinition): AutoloopNode {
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
    async execute(this: NodeExecuteApi & { getWorkflow?: () => any }) {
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
        getWorkflow: () => this.getWorkflow?.() ?? {},
      };
      return await execute(api);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Plugin definition                                                   */
/* ------------------------------------------------------------------ */

/** Groups nodes into a plugin. */
export function definePlugin(plugin: PluginDefinition): PluginDefinition {
  return plugin;
}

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
