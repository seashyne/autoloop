import type { CodeRuntime, CodeRuntimeResolver } from '../types.js';
import { CoralVmRuntime } from './coralVm.js';
import { CoralWasmRuntime } from './coralWasm.js';
import { InProcessRuntime } from './inProcess.js';

export * from './coralVm.js';
export * from './coralWasm.js';
export * from './inProcess.js';

export interface RuntimeRegistryOptions {
  /** Path to the WASI module hosting the JavaScript engine. */
  wasmModulePath?: string;
  /** Image used by the MicroVM / container tier. */
  vmImage?: string;
  /** Which Coral backend the VM tier should use. */
  vmMode?: 'vmm' | 'oci';
  /** Fuel budget handed to the WASM runtime. */
  fuel?: number;
  /** Memory ceiling in MB for the WASM runtime. */
  memoryMb?: number;
}

/**
 * Where a WASI kernel module is looked up. Nothing ships by default — the
 * WASM tier is for custom kernels, not for JavaScript (Coral's WASI runtime
 * does not implement `poll_oneoff`, which every JavaScript engine built on
 * the Rust standard library needs).
 */
export const DEFAULT_WASM_MODULE_PATH = '';

/**
 * The set of runtimes the Code node can execute in.
 *
 * `auto` picks the strongest runtime that is actually usable on this
 * machine: WASM first (fastest + already sandboxed), then the Coral
 * MicroVM, then the in-process fallback.
 */
export class RuntimeRegistry {
  private readonly runtimes = new Map<string, CodeRuntime>();
  private readonly options: RuntimeRegistryOptions;

  constructor(options: RuntimeRegistryOptions = {}) {
    this.options = options;

    const wasm = new CoralWasmRuntime({
      modulePath: options.wasmModulePath ?? DEFAULT_WASM_MODULE_PATH,
      fuel: options.fuel,
      memoryMb: options.memoryMb,
    });
    this.runtimes.set(wasm.id, wasm);

    const vm = new CoralVmRuntime({
      image: options.vmImage,
      mode: options.vmMode,
    });
    this.runtimes.set(vm.id, vm);

    const inProcess = new InProcessRuntime();
    this.runtimes.set(inProcess.id, inProcess);
  }

  get(name: string): CodeRuntime | undefined {
    return this.runtimes.get(name);
  }

  list(): CodeRuntime[] {
    return [...this.runtimes.values()];
  }

  /**
   * Resolver handed to the engine. `auto` walks the preferred order and
   * returns the first runtime that reports itself as available.
   */
  resolver(): CodeRuntimeResolver {
    return (name?: string) => this.resolveSync(name);
  }

  private resolveSync(name?: string): CodeRuntime | undefined {
    if (!name || name === 'auto') {
      const preferred = ['vmm', 'container', 'wasm', 'inprocess'];
      for (const id of preferred) {
        const runtime = this.runtimes.get(id);
        if (runtime) return runtime;
      }
      return this.runtimes.get('inprocess');
    }
    return this.runtimes.get(name);
  }

  /** Async variant used by the API to report which runtimes are usable. */
  async describe(): Promise<
    { id: string; label: string; available: boolean }[]
  > {
    const result: { id: string; label: string; available: boolean }[] = [];
    for (const runtime of this.runtimes.values()) {
      let available = false;
      try {
        available = await runtime.isAvailable();
      } catch {
        available = false;
      }
      result.push({ id: runtime.id, label: runtime.label, available });
    }
    return result;
  }
}
