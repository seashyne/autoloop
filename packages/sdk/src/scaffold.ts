import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The two flavours a plugin can have. */
export type ScaffoldKind = 'node' | 'sandbox';

export interface ScaffoldOptions {
  /** Folder the plugin is created in. */
  dir: string;
  /** Plugin name (used as the folder name). */
  name: string;
  /** Which kind of plugin to create. */
  kind: ScaffoldKind;
  /** One-line description used in the manifest and README. */
  description?: string;
}

export interface ScaffoldResult {
  dir: string;
  files: string[];
}

/** Creates a ready-to-run plugin folder. */
export function scaffoldPlugin(options: ScaffoldOptions): ScaffoldResult {
  const dir = resolve(options.dir, options.name);
  if (existsSync(dir)) {
    throw new Error(`"${dir}" already exists`);
  }

  mkdirSync(dir, { recursive: true });

  const files: string[] = [];

  const manifest =
    options.kind === 'sandbox'
      ? {
          name: options.name,
          version: '0.1.0',
          description: `${options.name} — sandboxed autoloop plugin`,
          type: 'sandbox',
          entry: 'index.js',
          runtime: 'vmm',
          nodes: [
            {
              type: `${options.name}.example`,
              displayName: 'Example',
              description: 'An example node running inside the Coral sandbox',
              group: ['transform'],
              color: '#7B61FF',
              icon: 'fa-solid-plug',
              parameters: {
                suffix: { type: 'string', default: '!', description: 'Appended to every value' },
              },
            },
          ],
        }
      : {
          name: options.name,
          version: '0.1.0',
          description: `${options.name} — autoloop plugin`,
          type: 'node',
          entry: 'index.js',
        };

  const manifestFile = join(dir, 'autoloop-plugin.json');
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  files.push(manifestFile);

  const entryFile = join(dir, 'index.js');
  writeFileSync(entryFile, options.kind === 'sandbox' ? sandboxTemplate(options.name) : nodeTemplate(options.name));
  files.push(entryFile);

  const readmeFile = join(dir, 'README.md');
  writeFileSync(readmeFile, readmeTemplate(options));
  files.push(readmeFile);

  return { dir, files };
}

function nodeTemplate(name: string): string {
  return `/**
 * ${name} — an autoloop node plugin.
 *
 * Node plugins run inside the backend process and may use the full Node API.
 */
import { defineNode } from '@autoloop/sdk';

export default defineNode({
  type: '${name}.example',
  displayName: 'Example',
  group: ['transform'],
  version: 1,
  description: 'An example node',
  defaults: { name: 'Example', color: '#16a085', icon: 'fa-solid-plug' },
  inputs: [{ type: 'main', displayName: '' }],
  outputs: [{ type: 'main', displayName: '' }],
  properties: [
    { displayName: 'Value', name: 'value', type: 'string', default: 'hello' },
  ],

  async execute({ getInputData, getNodeParameter }) {
    const value = String(getNodeParameter('value', 'hello'));
    const items = getInputData()[0] ?? [];
    return [items.map((item) => ({ json: { ...(item.json ?? {}), example: value } }))];
  },
});
`;
}

function sandboxTemplate(name: string): string {
  return `/**
 * ${name} — an autoloop *sandbox* plugin.
 *
 * This code runs inside the Coral sandbox (a MicroVM by default): no host
 * filesystem, no network, no Node API — only the items and the parameters.
 *
 * Contract: (items, context) => items
 */
export default function (items, context) {
  const suffix = context.params.suffix ?? '!';
  return items.map((item) => ({
    ...item,
    example: \`\${String(item.value ?? 'hello')}\${suffix}\`,
  }));
}
`;
}

function readmeTemplate(options: ScaffoldOptions): string {
  const trust =
    options.kind === 'sandbox'
      ? 'This plugin runs inside the Coral sandbox (MicroVM). It cannot access the host.'
      : 'This plugin runs inside the autoloop backend process and may use the Node API — only install plugins you trust.';

  return `# ${options.name}

${options.description ?? 'An autoloop plugin.'}

${trust}

## Files

- \`autoloop-plugin.json\` — the manifest (name, version, type, entry)
- \`index.js\` — the implementation

## Use it

Restart the backend or call \`POST /api/plugins/reload\`, then the node shows up in the editor palette.
`;
}
