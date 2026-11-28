import { api, errorMessage } from './api.js';
import type { Store } from './state.js';
import type { ExecutionEvent } from './types.js';
import { icon } from './icons.js';
import { el, formatJson, formatTime, toast } from './ui.js';

/**
 * Bottom drawer: live execution feed (SSE) + execution history.
 */
export class ExecutionsView {
  private live: HTMLElement;
  private history: HTMLElement;
  private badge: HTMLElement;
  private source: EventSource | null = null;

  constructor(private store: Store, private root: HTMLElement) {
    this.root.classList.add('drawer');
    // The panel takes a third of the screen — keep it out of the way until
    // there is something to show.
    this.root.classList.add('is-collapsed');

    const header = el('div', 'drawer-header');
    const title = el('span', 'panel-title', 'Executions');
    this.badge = el('span', 'drawer-badge', 'idle');
    header.append(title, this.badge);

    const actions = el('div', 'drawer-actions');
    const refresh = el('button', 'btn btn-ghost btn-sm');
    refresh.type = 'button';
    refresh.title = 'Refresh the execution history';
    refresh.appendChild(icon('refresh'));
    refresh.addEventListener('click', () => {
      void this.loadHistory();
    });

    const toggle = el('button', 'btn btn-ghost btn-sm btn-icon-only drawer-toggle');
    toggle.type = 'button';
    const chevron = icon('chevron');
    toggle.appendChild(chevron);
    toggle.addEventListener('click', () => {
      this.root.classList.toggle('is-collapsed');
      this.updateToggle();
    });

    actions.append(refresh, toggle);
    header.appendChild(actions);
    this.root.appendChild(header);

    const body = el('div', 'drawer-body');
    this.live = el('div', 'exec-live');
    this.history = el('div', 'exec-history');
    body.append(this.live, this.history);
    this.root.appendChild(body);

    this.store.on('execution', () => this.renderLive());
    this.store.on('executions', () => this.renderHistory());
    this.store.on('nodes', () => this.renderLive());

    this.renderLive();
    this.renderHistory();
  }

  /* ---------------------------------------------------------------- */
  /* SSE                                                               */
  /* ---------------------------------------------------------------- */

  connect(): void {
    if (this.source) return;
    try {
      const source = new EventSource('/api/events');
      this.source = source;
      source.onopen = () => {
        this.store.connectionState = 'live';
        this.updateBadge();
      };
      source.onerror = () => {
        this.store.connectionState = 'reconnecting';
        this.updateBadge();
      };
      source.onmessage = (event: MessageEvent<string>) => {
        let payload: ExecutionEvent;
        try {
          payload = JSON.parse(event.data) as ExecutionEvent;
        } catch (err) {
          console.warn('[autoloop] could not parse SSE payload', err);
          return;
        }
        this.handleEvent(payload);
      };
    } catch (err) {
      this.store.connectionState = 'reconnecting';
      this.updateBadge();
      toast(`Could not open the event stream: ${errorMessage(err)}`, 'error');
    }
  }

  private handleEvent(payload: ExecutionEvent): void {
    const store = this.store;
    switch (payload.type) {
      case 'execution-started': {
        this.expand();
        store.nodeStatus.clear();
        store.logs = [];
        store.execution = {
          id: payload.executionId ?? '',
          workflowId: store.workflow?.id ?? '',
          workflowName: store.workflow?.name ?? '',
          status: 'running',
          mode: 'manual',
          startedAt: payload.timestamp,
        };
        store.emit('execution');
        break;
      }
      case 'node-started': {
        if (payload.node) {
          store.nodeStatus.set(payload.node, {
            status: 'running',
            updatedAt: payload.timestamp,
          });
        }
        store.emit('execution');
        break;
      }
      case 'node-finished': {
        if (payload.node) {
          store.nodeStatus.set(payload.node, {
            status: 'success',
            data: payload.data,
            updatedAt: payload.timestamp,
          });
        }
        store.emit('execution');
        break;
      }
      case 'node-failed': {
        if (payload.node) {
          store.nodeStatus.set(payload.node, {
            status: 'error',
            error: payload.error?.message ?? 'Node failed',
            updatedAt: payload.timestamp,
          });
        }
        store.emit('execution');
        break;
      }
      case 'execution-finished': {
        if (store.execution) {
          store.execution.status = payload.status ?? 'success';
          store.execution.finishedAt = payload.timestamp;
        }
        store.emit('execution');
        void this.loadHistory();
        break;
      }
      case 'log': {
        store.logs.push({
          time: payload.timestamp,
          level: payload.status ?? 'info',
          message: payload.message ?? '',
          node: payload.node,
        });
        store.emit('execution');
        break;
      }
      case 'workflow-updated': {
        void this.refreshWorkflowList();
        break;
      }
      default:
        break;
    }
  }

  /** Opens the drawer and syncs the toggle button. */
  private expand(): void {
    this.root.classList.remove('is-collapsed');
    this.updateToggle();
  }

  private updateToggle(): void {
    const toggle = this.root.querySelector<HTMLElement>('.drawer-toggle');
    if (!toggle) return;
    const collapsed = this.root.classList.contains('is-collapsed');
    toggle.title = collapsed ? 'Expand the execution panel' : 'Collapse the execution panel';
    toggle.classList.toggle('is-collapsed', collapsed);
  }

  private async refreshWorkflowList(): Promise<void> {
    try {
      const workflows = await api.workflows();
      this.store.setWorkflows(workflows);
    } catch (err) {
      toast(`Could not refresh the workflow list: ${errorMessage(err)}`, 'error');
    }
  }

  /* ---------------------------------------------------------------- */
  /* Data                                                              */
  /* ---------------------------------------------------------------- */

  async loadHistory(): Promise<void> {
    try {
      const executions = await api.executions();
      this.store.executions = executions;
      this.store.emit('executions');
    } catch (err) {
      toast(`Could not load the execution history: ${errorMessage(err)}`, 'error');
    }
  }

  async loadExecution(id: string): Promise<void> {
    try {
      const execution = await api.execution(id);
      this.store.execution = execution;
      this.store.logs = execution.logs ?? [];
      this.store.nodeStatus.clear();
      this.store.emit('execution');
    } catch (err) {
      toast(`Could not load execution ${id}: ${errorMessage(err)}`, 'error');
    }
  }

  /* ---------------------------------------------------------------- */
  /* Rendering                                                         */
  /* ---------------------------------------------------------------- */

  private updateBadge(): void {
    const execution = this.store.execution;
    if (execution) {
      this.badge.textContent = execution.status;
      this.badge.className = `drawer-badge exec-status-${execution.status}`;
      return;
    }
    const state = this.store.connectionState;
    this.badge.textContent =
      state === 'live' ? 'live' : state === 'reconnecting' ? 'reconnecting…' : 'offline';
    this.badge.className = `drawer-badge drawer-badge-${state}`;
  }

  renderLive(): void {
    this.updateBadge();
    this.live.innerHTML = '';
    const execution = this.store.execution;

    if (!execution) {
      this.live.appendChild(el('div', 'exec-empty', 'No execution running yet. Press Run in the toolbar.'));
      this.renderNodeStatuses();
      return;
    }

    const summary = el('div', 'exec-summary');
    summary.appendChild(el('span', 'exec-summary-item', `#${execution.id || '—'}`));
    summary.appendChild(el('span', 'exec-summary-item', execution.workflowName || '—'));
    summary.appendChild(el('span', `exec-summary-status exec-status-${execution.status}`, execution.status));
    summary.appendChild(el('span', 'exec-summary-item', `mode: ${execution.mode}`));
    summary.appendChild(el('span', 'exec-summary-item', `started ${formatTime(execution.startedAt)}`));
    if (execution.finishedAt) {
      summary.appendChild(el('span', 'exec-summary-item', `finished ${formatTime(execution.finishedAt)}`));
    }
    if (typeof execution.durationMs === 'number') {
      summary.appendChild(el('span', 'exec-summary-item', `${execution.durationMs} ms`));
    }
    this.live.appendChild(summary);

    if (execution.error?.message) {
      const error = el('div', 'exec-error');
      error.appendChild(el('span', 'exec-error-title', 'Error'));
      error.appendChild(el('span', 'exec-error-text', execution.error.message));
      this.live.appendChild(error);
    }

    this.renderNodeStatuses();

    if (this.store.logs.length > 0) {
      const logs = el('div', 'exec-logs');
      for (const entry of this.store.logs.slice(-50)) {
        const line = el('div', `exec-log exec-log-${entry.level}`);
        line.appendChild(el('span', 'exec-log-time', formatTime(entry.time)));
        if (entry.node) line.appendChild(el('span', 'exec-log-node', entry.node));
        line.appendChild(el('span', 'exec-log-message', entry.message));
        logs.appendChild(line);
      }
      this.live.appendChild(logs);
    }
  }

  private renderNodeStatuses(): void {
    const existing = this.live.querySelector('.exec-nodes');
    const container = existing ?? el('div', 'exec-nodes');
    container.innerHTML = '';
    container.appendChild(el('div', 'exec-section-title', 'Nodes'));

    const statuses = Array.from(this.store.nodeStatus.entries());
    if (statuses.length === 0) {
      container.appendChild(el('div', 'exec-empty', 'No node activity yet.'));
    } else {
      for (const [nodeName, status] of statuses) {
        const row = el('div', `exec-node exec-node-${status.status}`);
        const head = el('div', 'exec-node-head');
        head.appendChild(el('span', 'exec-node-name', nodeName));
        head.appendChild(el('span', `exec-node-status exec-status-${status.status}`, status.status));
        const details = el('details', 'exec-node-output');
        const summary = el('summary', 'exec-node-output-summary', 'output');
        details.appendChild(summary);
        if (status.data !== undefined) {
          details.appendChild(el('pre', 'exec-json', formatJson(status.data)));
        } else if (status.error) {
          details.appendChild(el('pre', 'exec-json exec-json-error', status.error));
        } else {
          details.appendChild(el('pre', 'exec-json', '—'));
        }
        row.append(head, details);
        container.appendChild(row);
      }
    }
    if (!existing) this.live.appendChild(container);
  }

  renderHistory(): void {
    this.history.innerHTML = '';
    this.history.appendChild(el('div', 'exec-section-title', 'History'));
    const executions = this.store.executions;
    if (executions.length === 0) {
      this.history.appendChild(el('div', 'exec-empty', 'No executions recorded yet.'));
      return;
    }
    const list = el('div', 'exec-history-list');
    for (const execution of executions) {
      const row = el('button', 'exec-history-row');
      row.type = 'button';
      row.appendChild(el('span', 'exec-history-name', execution.workflowName || execution.workflowId));
      row.appendChild(el('span', `exec-summary-status exec-status-${execution.status}`, execution.status));
      row.appendChild(el('span', 'exec-history-time', formatTime(execution.startedAt)));
      row.addEventListener('click', () => {
        void this.loadExecution(execution.id);
      });
      list.appendChild(row);
    }
    this.history.appendChild(list);
  }
}
