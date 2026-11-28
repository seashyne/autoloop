/**
 * Shared types for the autoloop editor UI.
 *
 * These mirror the backend HTTP contract exactly (see packages/backend) so the
 * editor can be typed against the real payloads without duplication.
 */

/* ------------------------------------------------------------------ */
/* Node type descriptors                                               */
/* ------------------------------------------------------------------ */

export interface NodePropertyOption {
  name: string;
  value: unknown;
  description?: string;
}

export interface NodePropertyTypeOptions {
  minValue?: number;
  maxValue?: number;
  minLength?: number;
  maxLength?: number;
  numberPrecision?: number;
  multipleValues?: boolean;
  values?: unknown[];
  password?: boolean;
  rows?: number;
}

export interface NodePropertyDisplayOptions {
  show?: Record<string, unknown>;
  hide?: Record<string, unknown>;
}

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

export interface NodeProperty {
  displayName: string;
  name: string;
  type: NodePropertyType;
  default?: unknown;
  description?: string;
  placeholder?: string;
  required?: boolean;
  options?: NodePropertyOption[];
  typeOptions?: NodePropertyTypeOptions;
  displayOptions?: NodePropertyDisplayOptions;
  defaultValue?: unknown;
}

export interface NodePortDescriptor {
  type: string;
  displayName?: string;
  required?: boolean;
}

export interface NodeDescriptor {
  displayName: string;
  name: string;
  group: string[];
  version: number;
  description: string;
  defaults: { name: string; color: string; icon?: string };
  inputs: NodePortDescriptor[];
  outputs: NodePortDescriptor[];
  properties: NodeProperty[];
  trigger?: boolean;
  webhook?: boolean;
}

/* ------------------------------------------------------------------ */
/* Workflow model                                                      */
/* ------------------------------------------------------------------ */

export interface WorkflowNode {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, unknown>;
  credentials?: Record<string, { id: string; name: string }>;
  disabled?: boolean;
  notes?: string;
  onError?: 'stopWorkflow' | 'continueRegularOutput' | 'continueErrorOutput';
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
}

export interface WorkflowConnectionTarget {
  node: string;
  type: string;
  index: number;
}

export interface WorkflowConnectionMap {
  main?: WorkflowConnectionTarget[][];
}

export interface WorkflowConnections {
  [nodeName: string]: WorkflowConnectionMap;
}

export interface Workflow {
  id?: string;
  name: string;
  active?: boolean;
  nodes: WorkflowNode[];
  connections: WorkflowConnections;
  settings?: Record<string, unknown>;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkflowSummary {
  id: string;
  name: string;
  active?: boolean;
  nodeCount?: number;
  createdAt?: string;
  updatedAt?: string;
  tags?: string[];
}

/* ------------------------------------------------------------------ */
/* Executions                                                          */
/* ------------------------------------------------------------------ */

export interface ExecutionSummary {
  id: string;
  workflowId: string;
  workflowName: string;
  status: string;
  mode: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
}

export interface ExecutionLogEntry {
  time: string;
  level: string;
  message: string;
  node?: string;
}

export interface ExecutionRecord extends ExecutionSummary {
  data?: Record<string, unknown>;
  logs?: ExecutionLogEntry[];
  error?: { message: string; node?: string; stack?: string };
}

export type ExecutionEventType =
  | 'execution-started'
  | 'node-started'
  | 'node-finished'
  | 'node-failed'
  | 'execution-finished'
  | 'log'
  | 'workflow-updated';

export interface ExecutionEvent {
  type: ExecutionEventType;
  executionId?: string;
  workflowId?: string;
  node?: string;
  status?: string;
  data?: unknown;
  error?: { message: string };
  message?: string;
  timestamp: string;
}

export interface HealthResponse {
  ok: boolean;
  version: string;
  uptimeMs: number;
}

/** A code sandbox the backend can run user code in. */
export interface RuntimeInfo {
  id: string;
  label: string;
  available: boolean;
}

/** A plugin the backend loaded. */
export interface PluginInfo {
  name: string;
  version: string;
  description?: string;
  type: 'node' | 'sandbox';
  nodeTypes: string[];
  error?: string;
}
