import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

import type {
  CodeExecutionRequest,
  CodeExecutionResult,
  CodeRuntime,
  INodeExecutionData,
} from '../types.js';
import { normalizeItems } from './inProcess.js';

export interface CoralWasmRuntimeOptions {
  /** Path to the `.wasm` module that hosts the JavaScript engine. */
  modulePath: string;
  /** Deterministic CPU budget — the sandbox dies on fuel, not on a clock. */
  fuel?: number;
  /** Linear memory ceiling in MB. */
  memoryMb?: number;
  /** Hard wall-clock timeout in ms. */
  timeoutMs?: number;
  /** Path to the `coral` binary. */
  coralBin?: string;
}

/**
 * Runs user code inside a WebAssembly sandbox hosted by the Coral runtime.
 *
 * `coral wasm run` boots a WASI module in microseconds, meters its fuel
 * consumption and caps its memory — so user code gets real isolation
 * (no host filesystem, no network, no `process`, no `require`) at a cost
 * far below starting a container.
 *
 * The module is a self-contained JavaScript engine (Boa) that reads the
 * payload from argv and writes the result to stdout.
 */
export class CoralWasmRuntime implements CodeRuntime {
  readonly id = 'wasm';
  readonly label = 'Coral WASM (WASI sandbox)';

  private readonly options: CoralWasmRuntimeOptions;

  constructor(options: CoralWasmRuntimeOptions) {
    this.options = options;
  }

  async isAvailable(): Promise<boolean> {
    if (!existsSync(this.options.modulePath)) return false;
    return await this.coralAvailable();
  }

  async run(request: CodeExecutionRequest): Promise<CodeExecutionResult> {
    const startedAt = Date.now();
    const payload = JSON.stringify({
      code: request.code,
      items: (request.items ?? []).map((item) => item.json ?? {}),
      env: request.env ?? {},
      now: new Date().toISOString(),
    });

    const args = [
      'wasm',
      'run',
      this.options.modulePath,
      '--',
      payload,
      '--fuel',
      String(this.options.fuel ?? 50_000_000),
      '--memory',
      String(this.options.memoryMb ?? 64),
    ];

    const exec = await runProcess(this.options.coralBin ?? 'coral', args, {
      timeoutMs: request.timeoutMs ?? this.options.timeoutMs ?? 10_000,
    });

    if (exec.error) {
      return {
        ok: false,
        items: [],
        error: exec.error,
        runtime: this.id,
        durationMs: Date.now() - startedAt,
        exitCode: exec.code ?? undefined,
      };
    }

    const parsed = parseRunnerOutput(exec.stdout);
    if (!parsed.ok) {
      return {
        ok: false,
        items: [],
        error: parsed.error ?? 'unknown runner error',
        runtime: this.id,
        durationMs: Date.now() - startedAt,
        exitCode: exec.code ?? undefined,
      };
    }

    return {
      ok: true,
      items: normalizeItems(parsed.items),
      runtime: this.id,
      durationMs: Date.now() - startedAt,
      exitCode: exec.code ?? undefined,
    };
  }

  private async coralAvailable(): Promise<boolean> {
    const exec = await runProcess(this.options.coralBin ?? 'coral', ['--version'], {
      timeoutMs: 5000,
    });
    return exec.code === 0;
  }
}

/** Reads `{ ok, items | error }` from the runner's stdout. */
export function parseRunnerOutput(stdout: string): {
  ok: boolean;
  items?: INodeExecutionData[];
  error?: string;
} {
  const text = stdout.trim();
  if (text === '') return { ok: false, error: 'runner produced no output' };

  // The runner prints a single JSON line; be tolerant of extra noise.
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) return { ok: false, error: `runner output was not JSON: ${text}` };

  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    if (parsed.ok === true) return { ok: true, items: parsed.items ?? [] };
    return { ok: false, error: String(parsed.error ?? 'runner reported failure') };
  } catch (error) {
    return { ok: false, error: `runner output was not valid JSON: ${(error as Error).message}` };
  }
}

export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

/** Spawns a process and captures its output, with a hard timeout. */
export function runProcess(
  bin: string,
  args: string[],
  options: { timeoutMs?: number; input?: string; cwd?: string } = {},
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: options.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      finish(null, stdout, stderr, `timed out after ${options.timeoutMs}ms`);
    }, options.timeoutMs ?? 30_000);

    function finish(
      code: number | null,
      out: string,
      err: string,
      error?: string,
    ): void {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ code, stdout: out, stderr: err, error });
    }

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => finish(null, stdout, stderr, error.message));
    child.on('close', (code) => {
      if (code !== 0 && stdout.trim() === '' && stderr.trim() !== '') {
        finish(code, stdout, stderr, stderr.trim().split('\n').slice(-3).join(' | '));
        return;
      }
      finish(code, stdout, stderr);
    });

    if (options.input !== undefined) {
      child.stdin.write(options.input);
      child.stdin.end();
    } else {
      child.stdin.end();
    }
  });
}
