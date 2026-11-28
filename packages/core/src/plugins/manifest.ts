import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INodeTypeDescription } from '../types.js';

/** The file name a plugin folder has to contain. */
export const MANIFEST_FILE = 'autoloop-plugin.json';

/** How a plugin is executed. */
export type PluginType = 'node' | 'sandbox';

/** Which sandbox a `sandbox` plugin runs in. */
export type PluginRuntime = 'vmm' | 'container' | 'inprocess';

/** A parameter of a sandbox node — a flat key/value description. */
export interface SandboxParameter {
  type?: 'string' | 'number' | 'boolean' | 'json';
  default?: any;
  description?: string;
}

/** The declaration of a node provided by a sandbox plugin. */
export interface SandboxNodeSpec {
  /** Node type key, e.g. `acme.upper`. */
  type: string;
  displayName: string;
  description?: string;
  group?: string[];
  color?: string;
  icon?: string;
  /** Parameters the node exposes in the editor. */
  parameters?: Record<string, SandboxParameter>;
  /** How many items are handed to the plugin at once. */
  batchSize?: number;
}

/** The `autoloop-plugin.json` of a plugin folder. */
export interface PluginManifest {
  /** Unique plugin name, e.g. `acme-tools`. */
  name: string;
  version: string;
  description?: string;
  /**
   * `node` — the entry is a Node module running inside the backend process
   *          (full Node API, trusted plugin).
   * `sandbox` — the entry is a plain JavaScript file executed inside the
   *             Coral sandbox (no Node API, untrusted plugin).
   */
  type: PluginType;
  /** Entry file, relative to the plugin folder. */
  entry: string;
  /** Sandbox used by a `sandbox` plugin. */
  runtime?: PluginRuntime;
  /** Node declarations of a `sandbox` plugin. */
  nodes?: SandboxNodeSpec[];
  /** Credential types the plugin understands. */
  credentials?: { name: string; displayName: string; type?: string }[];
}

/** Thrown when a manifest cannot be used. */
export class PluginManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PluginManifestError';
  }
}

/** Validates a parsed manifest and returns it with the defaults applied. */
export function parseManifest(raw: unknown, source = MANIFEST_FILE): PluginManifest {
  if (!raw || typeof raw !== 'object') {
    throw new PluginManifestError(`${source} is not an object`);
  }

  const manifest = raw as Record<string, any>;

  if (typeof manifest.name !== 'string' || manifest.name.trim() === '') {
    throw new PluginManifestError(`${source} is missing "name"`);
  }
  if (typeof manifest.version !== 'string' || manifest.version.trim() === '') {
    throw new PluginManifestError(`${source} is missing "version"`);
  }
  if (manifest.type !== 'node' && manifest.type !== 'sandbox') {
    throw new PluginManifestError(`${source} has an unknown "type" (use "node" or "sandbox")`);
  }
  if (typeof manifest.entry !== 'string' || manifest.entry.trim() === '') {
    throw new PluginManifestError(`${source} is missing "entry"`);
  }

  const runtime = manifest.runtime;
  if (runtime !== undefined && !['vmm', 'container', 'inprocess'].includes(runtime)) {
    throw new PluginManifestError(`${source} has an unknown "runtime"`);
  }

  if (manifest.type === 'sandbox' && !Array.isArray(manifest.nodes)) {
    throw new PluginManifestError(`${source} is a sandbox plugin but declares no "nodes"`);
  }

  return {
    name: manifest.name,
    version: manifest.version,
    description: typeof manifest.description === 'string' ? manifest.description : undefined,
    type: manifest.type,
    entry: manifest.entry,
    runtime: runtime as PluginRuntime | undefined,
    nodes: manifest.nodes as SandboxNodeSpec[] | undefined,
    credentials: manifest.credentials,
  };
}

/** Reads and validates the manifest of a plugin folder. */
export function readManifest(pluginDir: string): PluginManifest {
  const file = join(pluginDir, MANIFEST_FILE);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new PluginManifestError(`cannot read ${file}: ${(error as Error).message}`);
  }
  return parseManifest(raw, file);
}

/** Builds the editor descriptor of a sandbox node. */
export function sandboxNodeDescription(
  spec: SandboxNodeSpec,
  manifest: PluginManifest,
): INodeTypeDescription {
  const properties = Object.entries(spec.parameters ?? {}).map(([name, parameter]) => ({
    displayName: name,
    name,
    type: parameter.type ?? 'string',
    default: parameter.default ?? '',
    description: parameter.description,
  }));

  return {
    displayName: spec.displayName,
    name: spec.type,
    group: spec.group ?? ['transform'],
    version: 1,
    description: spec.description ?? `${spec.displayName} — provided by the ${manifest.name} plugin`,
    defaults: {
      name: spec.displayName,
      color: spec.color ?? '#7B61FF',
      icon: spec.icon ?? 'fa-solid-plug',
    },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties,
  };
}
