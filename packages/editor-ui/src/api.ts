import type {
  ExecutionRecord,
  PluginInfo,
  RuntimeInfo,
  ExecutionSummary,
  HealthResponse,
  NodeDescriptor,
  Workflow,
  WorkflowSummary,
} from './types.js';

/** Error thrown for every non-2xx / failed API call. */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function extractMessage(body: unknown, fallback: string): string {
  if (typeof body === 'string') {
    const trimmed = body.trim();
    // An HTML error page (e.g. a static server 404) is not a useful message.
    if (!trimmed || /^<(!doctype|html)/i.test(trimmed)) return fallback;
    return trimmed.length > 300 ? `${trimmed.slice(0, 300)}…` : trimmed;
  }
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    for (const key of ['error', 'message', 'detail', 'reason']) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (value && typeof value === 'object') {
        const nested = (value as Record<string, unknown>)['message'];
        if (typeof nested === 'string' && nested.trim()) return nested.trim();
      }
    }
  }
  return fallback;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers as Record<string, string> | undefined) },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new ApiError(`Could not reach the API (${path}): ${reason}`, 0);
  }

  const raw = await response.text();
  let body: unknown;
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = raw;
    }
  }

  if (!response.ok) {
    throw new ApiError(extractMessage(body, `${response.status} ${response.statusText}`), response.status);
  }
  return body as T;
}

export interface RunRequest {
  mode?: 'manual' | 'trigger' | 'webhook';
  payload?: Record<string, unknown>;
  startNode?: string;
}

/** Thin, typed wrapper around the autoloop HTTP API. */
export const api = {
  async health(): Promise<HealthResponse> {
    return request<HealthResponse>('/api/health');
  },

  async nodes(): Promise<NodeDescriptor[]> {
    const body = await request<{ nodes: NodeDescriptor[] }>('/api/nodes');
    return Array.isArray(body?.nodes) ? body.nodes : [];
  },

  async workflows(): Promise<WorkflowSummary[]> {
    const body = await request<{ workflows: WorkflowSummary[] }>('/api/workflows');
    return Array.isArray(body?.workflows) ? body.workflows : [];
  },

  async workflow(id: string): Promise<Workflow> {
    const body = await request<{ workflow: Workflow }>(`/api/workflows/${encodeURIComponent(id)}`);
    return body.workflow;
  },

  async createWorkflow(workflow: Workflow): Promise<Workflow> {
    const body = await request<{ workflow: Workflow }>('/api/workflows', {
      method: 'POST',
      body: JSON.stringify(workflow),
    });
    return body.workflow;
  },

  async updateWorkflow(id: string, workflow: Workflow): Promise<Workflow> {
    const body = await request<{ workflow: Workflow }>(`/api/workflows/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(workflow),
    });
    return body.workflow;
  },

  async deleteWorkflow(id: string): Promise<void> {
    await request<{ ok: boolean }>(`/api/workflows/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async runWorkflow(id: string, payload: RunRequest = { mode: 'manual' }): Promise<ExecutionRecord> {
    const body = await request<{ execution: ExecutionRecord }>(
      `/api/workflows/${encodeURIComponent(id)}/run`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
    return body.execution;
  },

  async executions(): Promise<ExecutionSummary[]> {
    const body = await request<{ executions: ExecutionSummary[] }>('/api/executions');
    return Array.isArray(body?.executions) ? body.executions : [];
  },

  async execution(id: string): Promise<ExecutionRecord> {
    const body = await request<{ execution: ExecutionRecord }>(`/api/executions/${encodeURIComponent(id)}`);
    return body.execution;
  },

  async runtimes(): Promise<RuntimeInfo[]> {
    const body = await request<{ runtimes: RuntimeInfo[] }>('/api/runtimes');
    return Array.isArray(body?.runtimes) ? body.runtimes : [];
  },

  async plugins(): Promise<PluginInfo[]> {
    const body = await request<{ plugins: PluginInfo[] }>('/api/plugins');
    return Array.isArray(body?.plugins) ? body.plugins : [];
  },
};

/** Human readable message for any thrown value. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}
