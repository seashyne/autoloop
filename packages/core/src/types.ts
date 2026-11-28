/**
 * autoloop core types.
 *
 * The data model intentionally mirrors n8n's shape (nodes / connections /
 * INodeTypeDescription) so that concepts transfer directly, while staying
 * small enough to reason about as a standalone implementation.
 */

/* ------------------------------------------------------------------ */
/* Workflow model                                                      */
/* ------------------------------------------------------------------ */

export type NodeErrorPolicy = 'stopWorkflow' | 'continueRegularOutput' | 'continueErrorOutput';

export interface WorkflowNode {
  id: string;
  name: string;
  /** Node type key, e.g. `autoloop.httpRequest` */
  type: string;
  typeVersion: number;
  /** [x, y] on the canvas */
  position: [number, number];
  parameters: Record<string, any>;
  credentials?: Record<string, { id: string; name: string }>;
  disabled?: boolean;
  notes?: string;
  onError?: NodeErrorPolicy;
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
  alwaysOutputData?: boolean;
  /** Estimated execution order, purely informational for the UI */
  executionOrder?: number;
}

export interface WorkflowConnectionTarget {
  node: string;
  type: string;
  index: number;
}

/** connections[nodeName].main[outputIndex] -> list of targets */
export interface WorkflowConnections {
  [nodeName: string]: {
    main?: WorkflowConnectionTarget[][];
    [connectionType: string]: WorkflowConnectionTarget[][] | undefined;
  };
}

export interface WorkflowSettings {
  executionOrder?: 'v1';
  saveManualExecutions?: boolean;
  saveDataErrorExecution?: 'all' | 'none';
  saveDataSuccessExecution?: 'all' | 'none';
  timezone?: string;
  [key: string]: any;
}

export interface Workflow {
  id?: string;
  name: string;
  nodes: WorkflowNode[];
  connections: WorkflowConnections;
  settings?: WorkflowSettings;
  active?: boolean;
  staticData?: Record<string, any>;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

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

/** ------------------------------------------------------------------ */
/* Node type definitions                                               */
/* ------------------------------------------------------------------ */

export type NodePropertyType =
  | 'string'
  | 'text'
  | 'number'
  | 'boolean'
  | 'options'
  | 'multiOptions'
  | 'json'
  | 'code'
  | 'expression'
  | 'dateTime'
  | 'resourceLocator'
  | 'color'
  | 'fixedCollection'
  | 'collection';

export interface NodePropertyOption {
  name: string;
  value: any;
  description?: string;
}

export interface NodeProperty {
  displayName: string;
  name: string;
  type: NodePropertyType;
  default?: any;
  description?: string;
  placeholder?: string;
  required?: boolean;
  options?: NodePropertyOption[];
  typeOptions?: {
    minValue?: number;
    maxValue?: number;
    minLength?: number;
    maxLength?: number;
    numberPrecision?: number;
    multipleValues?: boolean;
    values?: any[];
    password?: boolean;
    rows?: number;
  };
  displayOptions?: {
    show?: Record<string, any>;
    hide?: Record<string, any>;
  };
  defaultValue?: any;
}

export interface NodeConnectionSpec {
  type: string;
  displayName?: string;
  required?: boolean;
  maxConnections?: number;
}

export interface CredentialSpec {
  name: string;
  displayName: string;
  /** Where the credential comes from, e.g. `httpHeaderAuth` */
  type?: string;
}

export interface NodeDefaults {
  name: string;
  color: string;
  icon?: string;
  credentials?: CredentialSpec[];
}

export interface INodeTypeDescription {
  displayName: string;
  name: string;
  group: string[];
  version: number;
  description: string;
  defaults: NodeDefaults;
  inputs: NodeConnectionSpec[];
  outputs: NodeConnectionSpec[];
  properties: NodeProperty[];
  /** Marks the node as a trigger / entry point */
  trigger?: boolean;
  /** Webhook nodes register an HTTP endpoint */
  webhook?: boolean;
  credentials?: CredentialSpec[];
}

/* ------------------------------------------------------------------ */
/* Execution data                                                      */
/* ------------------------------------------------------------------ */

export interface INodeExecutionData {
  json: Record<string, any>;
  binary?: Record<string, any>;
  pairedItem?: { item: number } | { item: number }[];
}

export type NodeOutputData = INodeExecutionData[][];

export type ExecutionMode = 'manual' | 'trigger' | 'webhook' | 'internal';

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

export interface CredentialValue {
  id: string;
  name: string;
  type: string;
  data: Record<string, any>;
}

/* ------------------------------------------------------------------ */
/* Code execution runtimes                                             */
/* ------------------------------------------------------------------ */

export interface CodeExecutionRequest {
  /** User code, executed as the body of a function (so `return` works). */
  code: string;
  /** Items handed to the code as `$input.all()`. */
  items: INodeExecutionData[];
  /** Environment exposed as `$env`. */
  env?: Record<string, string>;
  /** Hard wall-clock timeout in ms. */
  timeoutMs?: number;
}

export interface CodeExecutionResult {
  ok: boolean;
  items: INodeExecutionData[];
  error?: string;
  runtime: string;
  durationMs?: number;
  exitCode?: number;
  fuelConsumed?: number;
}

/** A sandbox that can execute user-authored code. */
export interface CodeRuntime {
  readonly id: string;
  readonly label: string;
  /** Whether this runtime can be used on the current machine. */
  isAvailable(): Promise<boolean>;
  run(request: CodeExecutionRequest): Promise<CodeExecutionResult>;
}

/** Looks up a runtime by name; `auto` picks the strongest available one. */
export type CodeRuntimeResolver = (name?: string) => CodeRuntime | undefined;

export interface Helpers {
  httpRequest: (options: {
    method?: string;
    url: string;
    headers?: Record<string, any>;
    body?: any;
    timeout?: number;
    responseFormat?: 'json' | 'text' | 'binary';
  }) => Promise<{ statusCode: number; headers: Record<string, any>; body: any }>;
  getBinaryDataBuffer: (itemIndex: number, propertyName: string) => Promise<Buffer>;
}

export interface IExecuteFunctions {
  getInputData(): INodeExecutionData[][];
  getMode(): ExecutionMode;
  getContext(): ExecutionContext;
  getWorkflow(): { id?: string; name?: string; active?: boolean };
  /** Reads a parameter, resolving `{{ }}` expressions against the current item. */
  getNodeParameter(name: string, defaultValue?: any, itemIndex?: number): any;
  getCredentials(type: string): CredentialValue | undefined;
  getWorkflowStaticData(scope: string): Record<string, any>;
  /** Resolves a code sandbox runtime (`auto` picks the strongest one). */
  getRuntime(name?: string): CodeRuntime | undefined;
  helpers: Helpers;
  /** Marks the current node as failed-but-continuing */
  continueOnFail(): void;
  log(message: string, ...args: any[]): void;
}

export interface INodeType {
  description: INodeTypeDescription;
  /** Trigger nodes produce data when the workflow starts. */
  trigger?: (this: IExecuteFunctions) => Promise<NodeOutputData>;
  /** Regular nodes transform incoming items. */
  execute?: (this: IExecuteFunctions) => Promise<NodeOutputData>;
}

/* ------------------------------------------------------------------ */
/* Executions                                                          */
/* ------------------------------------------------------------------ */

export type ExecutionStatus = 'running' | 'success' | 'error' | 'canceled' | 'waiting';

export interface ExecutionError {
  message: string;
  node?: string;
  stack?: string;
}

export interface ExecutionRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  status: ExecutionStatus;
  mode: ExecutionMode;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  error?: ExecutionError;
  /** nodeName -> output branches -> items */
  data?: Record<string, NodeOutputData>;
  logs?: ExecutionLogEntry[];
}

export interface ExecutionLogEntry {
  time: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  node?: string;
}

export interface ExecutionEvent {
  type:
    | 'execution-started'
    | 'node-started'
    | 'node-finished'
    | 'node-failed'
    | 'execution-finished'
    | 'workflow-updated'
    | 'log';
  executionId: string;
  node?: string;
  status?: ExecutionStatus;
  data?: NodeOutputData;
  error?: ExecutionError;
  message?: string;
  /** Present on `workflow-updated` events. */
  workflowId?: string;
  timestamp: string;
}
