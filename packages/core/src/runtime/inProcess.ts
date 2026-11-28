import vm from 'node:vm';

import type {
  CodeExecutionRequest,
  CodeExecutionResult,
  CodeRuntime,
  INodeExecutionData,
} from '../types.js';

/**
 * Runs user code inside a `node:vm` context in the host process.
 *
 * Fastest option (no process spawn) but the weakest isolation — `node:vm` is
 * not a security boundary, it only prevents accidental access to host
 * globals. Use it for trusted code only; the Code node defaults to the
 * Coral WASM runtime for anything a user typed.
 */
export class InProcessRuntime implements CodeRuntime {
  readonly id = 'inprocess';
  readonly label = 'In-process (node:vm)';

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async run(request: CodeExecutionRequest): Promise<CodeExecutionResult> {
    const startedAt = Date.now();
    const items = request.items ?? [];

    const sandbox = {
      $input: {
        all: () => items.map((item) => item.json ?? {}),
        first: () => items[0]?.json ?? {},
      },
      $json: items[0]?.json ?? {},
      $env: request.env ?? {},
      console: { log: () => {}, warn: () => {}, error: () => {} },
      JSON,
      Math,
      Date,
      Object,
      Array,
      String,
      Number,
      Boolean,
      isNaN,
      parseInt,
      parseFloat,
    };

    try {
      const script = new vm.Script(
        `(function () {\n${request.code}\n})()`,
        { filename: 'autoloop-code' },
      );
      const context = vm.createContext(sandbox, { name: 'autoloop-code' });
      const value = script.runInContext(context, {
        timeout: request.timeoutMs ?? 5000,
      });
      return {
        ok: true,
        items: normalizeItems(value),
        runtime: this.id,
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        ok: false,
        items: [],
        error: (error as Error).message ?? String(error),
        runtime: this.id,
        durationMs: Date.now() - startedAt,
      };
    }
  }
}

/** Accepts an array, a single item or `{ items: [...] }` and returns items. */
export function normalizeItems(value: any): INodeExecutionData[] {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as any).items)
      ? (value as any).items
      : value === undefined || value === null
        ? []
        : [value];

  return list
    .filter((entry: any) => entry !== null && entry !== undefined)
    .map((entry: any) =>
      entry && typeof entry === 'object' && 'json' in entry
        ? (entry as INodeExecutionData)
        : { json: entry as Record<string, any> },
    );
}
