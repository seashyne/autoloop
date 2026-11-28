import {
  NodeRegistry,
  RuntimeRegistry,
  WorkflowEngine,
  type CodeRuntimeResolver,
  type ExecutionContext,
  type ExecutionEvent,
  type ExecutionMode,
  type ExecutionRecord,
  type WebhookResponse,
  type Workflow,
} from '@autoloop/core';

import { EventHub } from './events.js';
import { Store } from './store.js';

export interface RunOptions {
  mode: ExecutionMode;
  /** Payload injected by the trigger (webhook body, cron tick, ...). */
  payload?: Record<string, any>;
  /** Run only this node and everything downstream of it. */
  startNode?: string;
  /** Called by the "Respond to Webhook" node. */
  webhookResponder?: (response: WebhookResponse) => void;
  /** Static data persisted between runs of the same workflow. */
  staticData?: Record<string, any>;
}

/**
 * Runs workflows through the core engine, persists the result and streams
 * events to the connected clients.
 */
export class Executor {
  private readonly store: Store;
  private readonly hub: EventHub;
  private readonly registry: NodeRegistry;
  private readonly runtimes: CodeRuntimeResolver;

  constructor(options: {
    store: Store;
    hub: EventHub;
    registry: NodeRegistry;
    runtimes?: CodeRuntimeResolver;
  }) {
    this.store = options.store;
    this.hub = options.hub;
    this.registry = options.registry;
    this.runtimes = options.runtimes ?? (() => undefined);
  }

  async run(workflow: Workflow, options: RunOptions): Promise<ExecutionRecord> {
    const executionId = WorkflowEngine.createExecutionId();
    const context: ExecutionContext = {
      executionId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      mode: options.mode,
      startedAt: new Date().toISOString(),
      triggerPayload: options.payload,
      staticData: options.staticData ?? {},
      webhookResponder: options.webhookResponder,
    };

    const engine = new WorkflowEngine({
      workflow,
      registry: this.registry,
      context,
      runtimes: this.runtimes,
      startNode: options.startNode,
      emit: (event: ExecutionEvent) => this.hub.publish(event),
      resolveCredentials: (type, name) => this.store.getCredential(type, name),
    });

    const execution = await engine.run();
    this.store.saveExecution(execution);
    return execution;
  }
}
