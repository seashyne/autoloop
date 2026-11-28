import type { INodeType, INodeExecutionData } from '../types.js';
import type { PluginManifest, SandboxNodeSpec } from './manifest.js';
import { sandboxNodeDescription } from './manifest.js';

/**
 * Turns a sandbox plugin into a node type.
 *
 * The plugin file is plain JavaScript that exports one function:
 *
 * ```js
 * export default function (items, context) {
 *   return items.map((item) => ({ ...item.json, upper: String(item.json.name).toUpperCase() }));
 * }
 * ```
 *
 * The source is rewritten into a global assignment and executed inside the
 * Coral sandbox (MicroVM or container) — the plugin cannot touch the host.
 */
export function createSandboxNode(
  spec: SandboxNodeSpec,
  manifest: PluginManifest,
  source: string,
): INodeType {
  const prepared = prepareSandboxSource(source);
  const description = sandboxNodeDescription(spec, manifest);
  const runtimeName = manifest.runtime ?? 'vmm';

  return {
    description,
    async execute(this: any) {
      const runtime = this.getRuntime(runtimeName) ?? this.getRuntime('auto');
      if (!runtime) {
        throw new Error(
          `The sandbox runtime "${runtimeName}" is not available on this host — ` +
            'check the Coral setup (coral images / /dev/kvm).',
        );
      }

      const params: Record<string, any> = {};
      for (const [key, parameter] of Object.entries(spec.parameters ?? {})) {
        params[key] = this.getNodeParameter(key, parameter.default ?? '');
      }

      const items = (this.getInputData()[0] ?? []) as INodeExecutionData[];
      const payload = {
        items: items.map((item) => item.json ?? {}),
        params,
        now: new Date().toISOString(),
      };

      const code = [
        prepared,
        `return globalThis.__autoloop_plugin($input.all(), ${JSON.stringify(payload)});`,
      ].join('\n');

      const result = await runtime.run({
        code,
        items,
        timeoutMs: 30_000,
      });

      if (!result.ok) {
        throw new Error(result.error ?? 'The sandbox plugin failed');
      }

      return [result.items];
    },
  };
}

/**
 * Rewrites the plugin source so it can run without a module system.
 *
 * `export default function …` becomes a global assignment; other export
 * forms are stripped.
 */
export function prepareSandboxSource(source: string): string {
  return source
    .replace(/export\s+default\s+async\s+function/, 'globalThis.__autoloop_plugin = async function')
    .replace(/export\s+default\s+function/, 'globalThis.__autoloop_plugin = function')
    .replace(/export\s+default\s+/, 'globalThis.__autoloop_plugin = ')
    .replace(/^\s*export\s+\{[^}]*\};?\s*$/gm, '')
    .replace(/^\s*export\s+(const|let|var|function|class)\s+/gm, '$1 ');
}
