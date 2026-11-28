import { cronMatches, type Workflow, type WorkflowNode } from '@autoloop/core';

import { Executor } from './executor.js';
import { Store } from './store.js';

/** Reads the cron expression configured on a schedule trigger node. */
export function cronExpressionOf(node: WorkflowNode): string | undefined {
  const rule = node.parameters?.rule as any;
  const intervals = rule?.interval;
  if (!Array.isArray(intervals) || intervals.length === 0) return undefined;
  const first = intervals[0];
  return first?.cronExpression ?? first?.value ?? undefined;
}

/** Every schedule trigger of a workflow that carries a cron expression. */
export function scheduleTriggersOf(workflow: Workflow): { node: WorkflowNode; cron: string }[] {
  const result: { node: WorkflowNode; cron: string }[] = [];
  for (const node of workflow.nodes ?? []) {
    if (!node.type.endsWith('scheduleTrigger')) continue;
    const cron = cronExpressionOf(node);
    if (cron) result.push({ node, cron });
  }
  return result;
}

/**
 * Fires workflows whose schedule trigger is due.
 *
 * The scheduler ticks once a minute and keeps track of the minute it has
 * already handled, so a workflow never runs twice for the same minute even
 * if the tick is delayed.
 */
export class Scheduler {
  private timer: NodeJS.Timeout | undefined;
  private lastMinute = '';
  private readonly store: Store;
  private readonly executor: Executor;

  constructor(store: Store, executor: Executor) {
    this.store = store;
    this.executor = executor;
  }

  start(intervalMs = 30_000): void {
    this.stop();
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Runs every workflow that is due. Exposed so it can be tested directly. */
  async tick(now = new Date()): Promise<string[]> {
    const minuteKey = now.toISOString().slice(0, 16);
    if (minuteKey === this.lastMinute) return [];
    this.lastMinute = minuteKey;

    const started: string[] = [];
    for (const summary of this.store.listWorkflows()) {
      if (!summary.active) continue;
      const workflow = this.store.getWorkflow(summary.id);
      if (!workflow) continue;

      for (const { node, cron } of scheduleTriggersOf(workflow)) {
        if (!cronMatches(cron, now)) continue;
        await this.executor.run(workflow, {
          mode: 'trigger',
          payload: { timestamp: now.toISOString(), trigger: node.name },
        });
        started.push(workflow.name ?? workflow.id ?? 'workflow');
        break;
      }
    }
    return started;
  }
}
