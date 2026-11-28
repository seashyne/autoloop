import type {
  ExecutionLogEntry,
  ExecutionRecord,
  ExecutionSummary,
  NodeDescriptor,
  Workflow,
  WorkflowNode,
  WorkflowSummary,
} from './types.js';

export interface NodeRuntimeStatus {
  status: 'idle' | 'running' | 'success' | 'error';
  data?: unknown;
  error?: string;
  updatedAt?: string;
}

export type StoreEvent =
  | 'descriptors'
  | 'workflows'
  | 'workflow'
  | 'selection'
  | 'nodes'
  | 'executions'
  | 'execution';

type Listener = () => void;

/** Central, observable application state. */
export class Store {
  readonly descriptors = new Map<string, NodeDescriptor>();
  workflows: WorkflowSummary[] = [];
  workflow: Workflow | null = null;
  selectedNodeId: string | null = null;
  executions: ExecutionSummary[] = [];
  execution: ExecutionRecord | null = null;
  logs: ExecutionLogEntry[] = [];
  readonly nodeStatus = new Map<string, NodeRuntimeStatus>();
  connectionState: 'idle' | 'live' | 'reconnecting' = 'idle';

  private listeners = new Map<StoreEvent, Set<Listener>>();

  /* undo / redo ---------------------------------------------------- */
  private past: string[] = [];
  private future: string[] = [];

  /** Nodes copied to the clipboard (editor level, not the system one). */
  clipboard: WorkflowNode[] = [];

  on(event: StoreEvent, listener: Listener): () => void {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    this.listeners.set(event, set);
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  emit(event: StoreEvent): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of Array.from(set)) {
      try {
        listener();
      } catch (err) {
        console.error(`[autoloop] listener for "${event}" failed`, err);
      }
    }
  }

  setDescriptors(descriptors: NodeDescriptor[]): void {
    this.descriptors.clear();
    for (const descriptor of descriptors) {
      this.descriptors.set(descriptor.name, descriptor);
    }
    this.emit('descriptors');
  }

  descriptor(type: string): NodeDescriptor | undefined {
    return this.descriptors.get(type);
  }

  setWorkflow(workflow: Workflow | null): void {
    this.workflow = workflow;
    this.selectedNodeId = null;
    this.nodeStatus.clear();
    this.logs = [];
    this.resetHistory();
    this.emit('workflow');
    this.emit('selection');
  }

  /* ---------------------------------------------------------------- */
  /* Undo / redo                                                       */
  /* ---------------------------------------------------------------- */

  /** The serialised graph — nodes and connections. */
  private snapshot(): string {
    return JSON.stringify({
      nodes: this.workflow?.nodes ?? [],
      connections: this.workflow?.connections ?? {},
    });
  }

  private applySnapshot(snapshot: string): void {
    if (!this.workflow) return;
    const parsed = JSON.parse(snapshot) as { nodes: WorkflowNode[]; connections: Workflow['connections'] };
    this.workflow.nodes = parsed.nodes;
    this.workflow.connections = parsed.connections;
    this.emit('nodes');
  }

  /** Starts the history with the state the workflow was loaded in. */
  resetHistory(): void {
    this.past = this.workflow ? [this.snapshot()] : [];
    this.future = [];
  }

  /**
   * Records the current graph as a history entry.
   *
   * Call it *after* a change — undo then steps back to the previous entry.
   */
  commit(): void {
    if (!this.workflow) return;
    const snapshot = this.snapshot();
    if (this.past[this.past.length - 1] === snapshot) return;
    this.past.push(snapshot);
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.emit('nodes');
  }

  canUndo(): boolean {
    return this.past.length > 1;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(): boolean {
    if (!this.canUndo()) return false;
    this.future.push(this.past.pop()!);
    this.applySnapshot(this.past[this.past.length - 1]!);
    return true;
  }

  redo(): boolean {
    if (!this.canRedo()) return false;
    this.past.push(this.future.pop()!);
    this.applySnapshot(this.past[this.past.length - 1]!);
    return true;
  }

  setWorkflows(workflows: WorkflowSummary[]): void {
    this.workflows = workflows;
    this.emit('workflows');
  }

  select(nodeId: string | null): void {
    if (this.selectedNodeId === nodeId) return;
    this.selectedNodeId = nodeId;
    this.emit('selection');
  }

  selectedNode(): WorkflowNode | null {
    if (!this.workflow || !this.selectedNodeId) return null;
    return this.workflow.nodes.find((node) => node.id === this.selectedNodeId) ?? null;
  }

  findNode(nodeId: string): WorkflowNode | null {
    return this.workflow?.nodes.find((node) => node.id === nodeId) ?? null;
  }
}

/* ------------------------------------------------------------------ */
/* Workflow mutation helpers                                           */
/* ------------------------------------------------------------------ */

export function removeNode(workflow: Workflow, nodeId: string): void {
  const target = workflow.nodes.find((node) => node.id === nodeId);
  if (!target) return;
  const removedName = target.name;
  workflow.nodes = workflow.nodes.filter((node) => node.id !== nodeId);
  for (const key of Object.keys(workflow.connections)) {
    if (key === removedName) {
      delete workflow.connections[key];
      continue;
    }
    const map = workflow.connections[key];
    if (!map?.main) continue;
    map.main = map.main.map((targets) => targets.filter((target2) => target2.node !== removedName));
  }
}

export function renameNode(workflow: Workflow, nodeId: string, nextName: string): void {
  const node = workflow.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  const trimmed = nextName.trim();
  if (!trimmed || trimmed === node.name) return;
  const oldName = node.name;
  node.name = trimmed;

  for (const key of Object.keys(workflow.connections)) {
    const map = workflow.connections[key];
    if (!map?.main) continue;
    map.main = map.main.map((targets) =>
      targets.map((target) => (target.node === oldName ? { ...target, node: trimmed } : target)),
    );
    if (key === oldName) {
      workflow.connections[trimmed] = map;
      delete workflow.connections[oldName];
    }
  }
}

export function uniqueNodeName(workflow: Workflow, base: string): string {
  const taken = new Set(workflow.nodes.map((node) => node.name));
  if (!taken.has(base)) return base;
  let index = 1;
  while (taken.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

export function connectNodes(
  workflow: Workflow,
  sourceName: string,
  outputIndex: number,
  targetName: string,
): boolean {
  if (sourceName === targetName) return false;
  const source = workflow.nodes.find((node) => node.name === sourceName);
  const target = workflow.nodes.find((node) => node.name === targetName);
  if (!source || !target) return false;

  const connectionMap = workflow.connections[sourceName] ?? (workflow.connections[sourceName] = {});
  const main = connectionMap.main ?? (connectionMap.main = []);
  while (main.length <= outputIndex) main.push([]);
  const targets = main[outputIndex];
  if (!targets) return false;
  if (targets.some((item) => item.node === targetName)) return false;
  targets.push({ node: targetName, type: 'main', index: 0 });
  return true;
}

export function disconnect(
  workflow: Workflow,
  sourceName: string,
  outputIndex: number,
  targetName: string,
): void {
  const map = workflow.connections[sourceName];
  if (!map?.main?.[outputIndex]) return;
  map.main[outputIndex] = map.main[outputIndex].filter((target) => target.node !== targetName);
}

export function defaultParameters(descriptor: NodeDescriptor | undefined): Record<string, unknown> {
  const parameters: Record<string, unknown> = {};
  if (!descriptor) return parameters;
  for (const property of descriptor.properties) {
    if (property.default !== undefined) parameters[property.name] = property.default;
    else if (property.defaultValue !== undefined) parameters[property.name] = property.defaultValue;
  }
  return parameters;
}
