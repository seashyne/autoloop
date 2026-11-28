import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

import type {
  CodeExecutionRequest,
  CodeExecutionResult,
  CodeRuntime,
  INodeExecutionData,
} from '../types.js';
import { normalizeItems } from './inProcess.js';
import { runProcess } from './coralWasm.js';

/** Image built from `Coralfile.runner`. */
export const DEFAULT_RUNNER_IMAGE = 'autoloop-js-runner:latest';
/** Path of the JavaScript runner inside that image. */
export const DEFAULT_RUNNER_BINARY = '/usr/local/bin/autoloop-js-runner';

export interface CoralVmRuntimeOptions {
  /**
   * Image used for the isolated run. The MicroVM (`vmm`) and the plain
   * container (`oci`) runtimes both need an image that ships a JavaScript
   * engine — `node:22-alpine` works.
   */
  image?: string;
  /** Which Coral runtime backend to use. */
  mode?: 'vmm' | 'oci';
  /** Hard wall-clock timeout in ms. */
  timeoutMs?: number;
  /** Memory ceiling, e.g. `256M`. */
  memory?: string;
  /** CPU quota as a percentage of one core. */
  cpu?: number;
  /** Path to the `coral` binary. */
  coralBin?: string;
}

/**
 * Runs user code inside a Coral-managed isolated environment.
 *
 * - `vmm` — a full Linux MicroVM on `/dev/kvm` (hardware virtualization).
 *   Strongest isolation available: the guest kernel is separate, the guest
 *   has no access to the host's filesystem or network by default.
 * - `oci` — a rootless container managed by `coral-daemon`.
 *
 * This is the heavy tier: it costs a container/VM start (~100 ms+) but it can
 * run code that needs a real OS (native modules, package installs, network
 * access). Unlike Docker, everything is driven by the Coral runtime.
 */
export class CoralVmRuntime implements CodeRuntime {
  readonly id: string;
  readonly label: string;

  private readonly options: CoralVmRuntimeOptions;

  constructor(options: CoralVmRuntimeOptions = {}) {
    this.options = options;
    this.id = options.mode === 'oci' ? 'container' : 'vmm';
    this.label = options.mode === 'oci' ? 'Coral container (OCI)' : 'Coral MicroVM (KVM)';
  }

  async isAvailable(): Promise<boolean> {
    const probe = await runProcess(this.options.coralBin ?? 'coral', ['version'], {
      timeoutMs: 5000,
    });
    if (probe.code !== 0) return false;

    // The sandbox image has to be present — build it with
    // `coral build -f Coralfile.runner -t autoloop-js-runner:latest .`
    const image = this.options.image ?? DEFAULT_RUNNER_IMAGE;
    const images = await runProcess(this.options.coralBin ?? 'coral', ['images'], {
      timeoutMs: 5000,
    });
    return images.stdout.includes(image.split(':')[0]!);
  }

  async run(request: CodeExecutionRequest): Promise<CodeExecutionResult> {
    const startedAt = Date.now();
    const payload = JSON.stringify({
      code: request.code,
      items: (request.items ?? []).map((item) => item.json ?? {}),
      env: request.env ?? {},
    });

    const args = [
      'run',
      '--rm',
      '--runtime',
      this.options.mode ?? 'vmm',
      '--memory',
      this.options.memory ?? '512M',
      '--cpu',
      String(this.options.cpu ?? 100),
      '--network',
      'none',
      '-e',
      `AUTOLOOP_PAYLOAD=${Buffer.from(payload).toString('base64')}`,
      this.options.image ?? DEFAULT_RUNNER_IMAGE,
      DEFAULT_RUNNER_BINARY,
    ];

    const exec = await runProcess(this.options.coralBin ?? 'coral', args, {
      timeoutMs: request.timeoutMs ?? this.options.timeoutMs ?? 30_000,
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

    const parsed = parseVmOutput(exec.stdout);
    if (!parsed.ok) {
      return {
        ok: false,
        items: [],
        error: parsed.error ?? (exec.stderr.trim() || 'isolated run failed'),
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
}

/** Reads `{ ok, items | error }` from the in-container runner's stdout. */
export function parseVmOutput(stdout: string): {
  ok: boolean;
  items?: INodeExecutionData[];
  error?: string;
} {
  const text = stdout.trim();
  if (text === '') return { ok: false, error: 'isolated run produced no output' };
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

/** True when a runner script exists on disk. */
export function runnerExists(path: string): boolean {
  return existsSync(path);
}
