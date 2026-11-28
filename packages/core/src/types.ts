/**
 * autoloop core types.
 *
 * The public part of the data model lives in `@autoloop/sdk-types` — the
 * package plugin authors depend on. It is re-exported here so the engine
 * keeps a single import site and so `import … from '@autoloop/core'`
 * keeps working for everything that was public before.
 */

import type {
  INodeTypeDescription,
  NodeExecuteApi,
  NodeOutputData,
  ExecutionMode,
} from '@autoloop/sdk-types';

export type {
  /* workflow model */
  NodeErrorPolicy,
  Workflow,
  WorkflowConnections,
  WorkflowConnectionTarget,
  WorkflowNode,
  WorkflowSettings,
  /* node descriptions */
  CredentialSpec,
  INodeTypeDescription,
  NodeConnectionSpec,
  NodeDefaults,
  NodeProperty,
  NodePropertyOption,
  NodePropertyType,
  /* execution data */
  CredentialValue,
  ExecutionMode,
  Helpers,
  INodeExecutionData,
  NodeOutputData,
  /* code runtimes */
  CodeExecutionRequest,
  CodeExecutionResult,
  CodeRuntime,
  CodeRuntimeResolver,
  /* executions */
  ExecutionError,
  ExecutionEvent,
  ExecutionLogEntry,
  ExecutionRecord,
  ExecutionStatus,
  /* the node API (public) */
  AutoloopNode,
  NodeExecuteApi,
  /* plugin contract */
  PluginDefinition,
  SandboxPluginFunction,
} from '@autoloop/sdk-types';

/* ------------------------------------------------------------------ */
/* Engine internals                                                    */
/* ------------------------------------------------------------------ */

/** Lookup of node types by their type key (e.g. `autoloop.httpRequest`). */
export interface NodeTypeRegistry {
  get(type: string, typeVersion?: number): INodeType | undefined;
  list(): INodeType[];
  /** Adds a node type — used by the plugin loader. */
  register(node: INodeType): unknown;
}

/** Error carrying the node that produced it. */
export interface NodeRunError extends Error {
  nodeName?: string;
}

export interface ExecutionContext {
  executionId: string;
  workflowId?: string;
  workflowName?: string;
  mode: ExecutionMode;
  startedAt: string;
  /** Extra data injected by the trigger (webhook body, query, headers) */
  triggerPayload?: Record<string, any>;
  staticData: Record<string, any>;
  /** Set by the backend for webhook workflows so "Respond to Webhook" can reply. */
  webhookResponder?: (response: WebhookResponse) => void;
}

export interface WebhookResponse {
  statusCode: number;
  headers: Record<string, any>;
  body: any;
}

/**
 * The engine-facing execution API.
 *
 * It extends the public `NodeExecuteApi` with the two internals a plugin
 * does not need (the raw context and the workflow metadata).
 */
export interface IExecuteFunctions extends NodeExecuteApi {
  getContext(): ExecutionContext;
  getWorkflow(): { id?: string; name?: string; active?: boolean };
}

/** A node type as the engine executes it. */
export interface INodeType {
  description: INodeTypeDescription;
  /** Trigger nodes produce data when the workflow starts. */
  trigger?: (this: IExecuteFunctions) => Promise<NodeOutputData>;
  /** Regular nodes transform incoming items. */
  execute?: (this: IExecuteFunctions) => Promise<NodeOutputData>;
}
