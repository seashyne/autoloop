import { inputItems } from './helpers.js';
import type { INodeType } from '../types.js';

/**
 * Code node — runs user-authored JavaScript in a sandbox.
 *
 * The runtime is selectable per node so a workflow can mix tiers:
 *   - `auto`     — the strongest runtime available on the host
 *   - `inprocess`— `node:vm` in the backend process (fast, trusted code only)
 *   - `wasm`     — a WebAssembly module executed by the Coral WASI runtime
 *   - `vmm`      — a full Linux MicroVM managed by Coral (KVM)
 *   - `container`— a rootless Coral container
 */
export const code: INodeType = {
  description: {
    displayName: 'Code',
    name: 'autoloop.code',
    group: ['transform'],
    version: 1,
    description: 'Runs custom JavaScript in an isolated sandbox',
    defaults: { name: 'Code', color: '#EBB239', icon: 'fa-solid-code' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Mode',
        name: 'mode',
        type: 'options',
        default: 'runAll',
        options: [
          { name: 'Run Once for All Items', value: 'runAll' },
          { name: 'Run Once for Each Item', value: 'runEach' },
        ],
      },
      {
        displayName: 'Runtime',
        name: 'runtime',
        type: 'options',
        default: 'auto',
        options: [
          { name: 'Auto (strongest available)', value: 'auto' },
          { name: 'WebAssembly (Coral WASI)', value: 'wasm' },
          { name: 'MicroVM (Coral KVM)', value: 'vmm' },
          { name: 'Container (Coral OCI)', value: 'container' },
          { name: 'In-process (node:vm)', value: 'inprocess' },
        ],
        description: 'Where the code is executed',
      },
      {
        displayName: 'Timeout (ms)',
        name: 'timeoutMs',
        type: 'number',
        default: 10000,
        typeOptions: { minValue: 100, maxValue: 120000 },
      },
      {
        displayName: 'Code',
        name: 'code',
        type: 'code',
        default: '',
        required: true,
        placeholder: '// items is the input array\nreturn items.map((item) => ({ json: item.json }));',
        description: 'JavaScript — the body of a function, `return` works',
      },
    ],
  },

  async execute() {
    const source = String(this.getNodeParameter('code', ''));
    if (source.trim() === '') throw new Error('Code node is empty');

    const mode = String(this.getNodeParameter('mode', 'runAll'));
    const runtimeName = String(this.getNodeParameter('runtime', 'auto'));
    const timeoutMs = Number(this.getNodeParameter('timeoutMs', 10000)) || 10000;

    const runtime = this.getRuntime(runtimeName);
    if (!runtime) {
      throw new Error(`Runtime "${runtimeName}" is not available on this host`);
    }

    const items = inputItems.call(this);

    if (mode === 'runEach') {
      const results: any[] = [];
      for (const item of items) {
        const result = await runtime.run({
          code: source,
          items: [item],
          env: this.getContext().staticData?.env as Record<string, string> | undefined,
          timeoutMs,
        });
        if (!result.ok) throw new Error(result.error ?? 'Code execution failed');
        results.push(...result.items);
      }
      return [results];
    }

    const result = await runtime.run({
      code: source,
      items,
      env: this.getContext().staticData?.env as Record<string, string> | undefined,
      timeoutMs,
    });

    if (!result.ok) {
      throw new Error(result.error ?? 'Code execution failed');
    }

    return [result.items];
  },
};
