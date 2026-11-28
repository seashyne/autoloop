import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import type {
  CredentialValue,
  ExecutionRecord,
  Workflow,
} from '@autoloop/core';

export interface WorkflowSummary {
  id: string;
  name: string;
  active: boolean;
  nodeCount: number;
  createdAt?: string;
  updatedAt?: string;
}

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

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workflows (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 0,
  data        TEXT NOT NULL,
  created_at  TEXT,
  updated_at  TEXT
);

CREATE TABLE IF NOT EXISTS executions (
  id            TEXT PRIMARY KEY,
  workflow_id   TEXT,
  workflow_name TEXT,
  status        TEXT,
  mode          TEXT,
  started_at    TEXT,
  finished_at   TEXT,
  duration_ms   INTEGER,
  data          TEXT,
  logs          TEXT,
  error         TEXT
);

CREATE INDEX IF NOT EXISTS executions_workflow_idx ON executions (workflow_id, started_at DESC);

CREATE TABLE IF NOT EXISTS credentials (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL
);
`;

/** SQLite-backed persistence for workflows, executions and credentials. */
export class Store {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  /* -------------------------------------------------------------- */
  /* Workflows                                                       */
  /* -------------------------------------------------------------- */

  listWorkflows(): WorkflowSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, active, data, created_at, updated_at
         FROM workflows ORDER BY updated_at DESC, name ASC`,
      )
      .all() as any[];

    return rows.map((row) => {
      const workflow = JSON.parse(row.data) as Workflow;
      return {
        id: row.id,
        name: row.name,
        active: Boolean(row.active),
        nodeCount: workflow.nodes?.length ?? 0,
        createdAt: row.created_at ?? undefined,
        updatedAt: row.updated_at ?? undefined,
      };
    });
  }

  getWorkflow(id: string): Workflow | undefined {
    const row = this.db.prepare('SELECT data FROM workflows WHERE id = ?').get(id) as any;
    if (!row) return undefined;
    return JSON.parse(row.data) as Workflow;
  }

  saveWorkflow(workflow: Workflow): Workflow {
    const now = new Date().toISOString();
    const id = workflow.id ?? randomId();
    const record: Workflow = {
      ...workflow,
      id,
      createdAt: workflow.createdAt ?? now,
      updatedAt: now,
    };

    this.db
      .prepare(
        `INSERT INTO workflows (id, name, active, data, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           active = excluded.active,
           data = excluded.data,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        record.name,
        record.active ? 1 : 0,
        JSON.stringify(record),
        record.createdAt ?? now,
        now,
      );

    return record;
  }

  deleteWorkflow(id: string): boolean {
    const result = this.db.prepare('DELETE FROM workflows WHERE id = ?').run(id);
    return Number(result.changes ?? 0) > 0;
  }

  /* -------------------------------------------------------------- */
  /* Executions                                                      */
  /* -------------------------------------------------------------- */

  listExecutions(workflowId?: string, limit = 50): ExecutionSummary[] {
    const rows = (workflowId
      ? this.db
          .prepare(
            `SELECT id, workflow_id, workflow_name, status, mode, started_at, finished_at, duration_ms
             FROM executions WHERE workflow_id = ? ORDER BY started_at DESC LIMIT ?`,
          )
          .all(workflowId, limit)
      : this.db
          .prepare(
            `SELECT id, workflow_id, workflow_name, status, mode, started_at, finished_at, duration_ms
             FROM executions ORDER BY started_at DESC LIMIT ?`,
          )
          .all(limit)) as any[];

    return rows.map((row) => ({
      id: row.id,
      workflowId: row.workflow_id ?? '',
      workflowName: row.workflow_name ?? '',
      status: row.status ?? 'unknown',
      mode: row.mode ?? 'manual',
      startedAt: row.started_at ?? '',
      finishedAt: row.finished_at ?? undefined,
      durationMs: row.duration_ms ?? undefined,
    }));
  }

  getExecution(id: string): ExecutionRecord | undefined {
    const row = this.db.prepare('SELECT * FROM executions WHERE id = ?').get(id) as any;
    if (!row) return undefined;
    return {
      id: row.id,
      workflowId: row.workflow_id ?? '',
      workflowName: row.workflow_name ?? '',
      status: row.status ?? 'unknown',
      mode: row.mode ?? 'manual',
      startedAt: row.started_at ?? '',
      finishedAt: row.finished_at ?? undefined,
      durationMs: row.duration_ms ?? undefined,
      data: row.data ? JSON.parse(row.data) : undefined,
      logs: row.logs ? JSON.parse(row.logs) : undefined,
      error: row.error ? JSON.parse(row.error) : undefined,
    };
  }

  saveExecution(execution: ExecutionRecord): void {
    this.db
      .prepare(
        `INSERT INTO executions
           (id, workflow_id, workflow_name, status, mode, started_at, finished_at, duration_ms, data, logs, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           finished_at = excluded.finished_at,
           duration_ms = excluded.duration_ms,
           data = excluded.data,
           logs = excluded.logs,
           error = excluded.error`,
      )
      .run(
        execution.id,
        execution.workflowId,
        execution.workflowName,
        execution.status,
        execution.mode,
        execution.startedAt,
        execution.finishedAt ?? null,
        execution.durationMs ?? null,
        execution.data ? JSON.stringify(execution.data) : null,
        execution.logs ? JSON.stringify(execution.logs) : null,
        execution.error ? JSON.stringify(execution.error) : null,
      );
  }

  /* -------------------------------------------------------------- */
  /* Credentials                                                     */
  /* -------------------------------------------------------------- */

  listCredentials(): CredentialValue[] {
    const rows = this.db.prepare('SELECT * FROM credentials ORDER BY name').all() as any[];
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      data: JSON.parse(row.data),
    }));
  }

  getCredential(type: string, name: string): CredentialValue | undefined {
    const row = this.db
      .prepare('SELECT * FROM credentials WHERE type = ? AND name = ?')
      .get(type, name) as any;
    if (!row) return undefined;
    return { id: row.id, name: row.name, type: row.type, data: JSON.parse(row.data) };
  }
}

function randomId(): string {
  return `wf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
