import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { INodeType, NodeTypeRegistry } from '../types.js';
import { createSandboxNode } from './sandbox.js';
import { MANIFEST_FILE, readManifest, type PluginManifest } from './manifest.js';

export * from './manifest.js';
export * from './sandbox.js';

/** A plugin after it was loaded (or after it failed to load). */
export interface LoadedPlugin {
  name: string;
  version: string;
  description?: string;
  type: 'node' | 'sandbox';
  /** Folder the plugin was loaded from. */
  dir: string;
  /** Node types the plugin provides. */
  nodeTypes: string[];
  /** Set when the plugin could not be loaded. */
  error?: string;
}

export interface LoadPluginsOptions {
  /** Folder that contains the plugin folders. */
  dir: string;
  /** Registry the node types are added to. */
  registry: NodeTypeRegistry;
}

/**
 * Loads every plugin found in `dir`.
 *
 * A plugin is a folder with an `autoloop-plugin.json` manifest. Failures
 * are collected per plugin so one broken plugin never stops the others.
 */
export async function loadPlugins(options: LoadPluginsOptions): Promise<LoadedPlugin[]> {
  const plugins: LoadedPlugin[] = [];
  const root = resolve(options.dir);

  if (!existsDirectory(root)) return plugins;

  for (const pluginDir of candidatePluginDirs(root)) {
    try {
      plugins.push(await loadPlugin(pluginDir, options.registry));
    } catch (error) {
      plugins.push({
        name: pluginDir.split('/').pop() ?? pluginDir,
        version: '0.0.0',
        type: 'node',
        dir: pluginDir,
        nodeTypes: [],
        error: (error as Error).message,
      });
    }
  }

  return plugins;
}

/**
 * Every folder that could hold a plugin.
 *
 * Besides the plugin folders themselves, the `node_modules` of the plugin
 * folder is scanned — that is where `npm install <plugin> --prefix plugins/`
 * puts an installed plugin.
 */
export function candidatePluginDirs(root: string): string[] {
  const dirs: string[] = [];

  const add = (dir: string): void => {
    if (existsFile(join(dir, MANIFEST_FILE))) dirs.push(dir);
  };

  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'node_modules') continue;
    add(join(root, entry.name));
  }

  const modules = join(root, 'node_modules');
  if (!existsDirectory(modules)) return dirs;

  for (const entry of readdirSync(modules, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('@')) {
      // scoped packages live one level deeper
      const scope = join(modules, entry.name);
      for (const scoped of readdirSync(scope, { withFileTypes: true })) {
        if (scoped.isDirectory()) add(join(scope, scoped.name));
      }
      continue;
    }
    add(join(modules, entry.name));
  }

  return dirs;
}

/** Loads a single plugin folder. */
export async function loadPlugin(
  pluginDir: string,
  registry: NodeTypeRegistry,
): Promise<LoadedPlugin> {
  const manifest = readManifest(pluginDir);
  const nodeTypes =
    manifest.type === 'sandbox'
      ? await loadSandboxPlugin(manifest, pluginDir, registry)
      : await loadNodePlugin(manifest, pluginDir, registry);

  return {
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    type: manifest.type,
    dir: pluginDir,
    nodeTypes,
  };
}

/** Loads a plugin whose entry is a Node module (trusted, full Node API). */
async function loadNodePlugin(
  manifest: PluginManifest,
  pluginDir: string,
  registry: NodeTypeRegistry,
): Promise<string[]> {
  const entry = resolve(pluginDir, manifest.entry);
  if (!existsFile(entry)) {
    throw new Error(`the entry file "${manifest.entry}" does not exist`);
  }

  const module = (await import(pathToFileURL(entry).href)) as Record<string, any>;
  const nodes = extractNodeTypes(module);

  if (nodes.length === 0) {
    throw new Error('the plugin does not export any node type');
  }

  const registered: string[] = [];
  for (const node of nodes) {
    if (!node?.description?.name) {
      throw new Error('a node type is missing its description.name');
    }
    registry.register(node);
    registered.push(node.description.name);
  }
  return registered;
}

/** Loads a plugin whose entry runs inside the Coral sandbox. */
async function loadSandboxPlugin(
  manifest: PluginManifest,
  pluginDir: string,
  registry: NodeTypeRegistry,
): Promise<string[]> {
  const entry = resolve(pluginDir, manifest.entry);
  let source: string;
  try {
    source = readFileSync(entry, 'utf8');
  } catch (error) {
    throw new Error(`cannot read the entry file "${manifest.entry}": ${(error as Error).message}`);
  }

  const registered: string[] = [];
  for (const spec of manifest.nodes ?? []) {
    const node = createSandboxNode(spec, manifest, source);
    registry.register(node);
    registered.push(node.description.name);
  }
  return registered;
}

/** Finds the node types inside a plugin module. */
export function extractNodeTypes(module: Record<string, any>): INodeType[] {
  const candidates: any[] = [
    module.nodes,
    module.default?.nodes,
    module.default,
    module.nodeTypes,
    module.default,
  ];

  const nodes: INodeType[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (Array.isArray(candidate)) {
      for (const entry of candidate) {
        if (entry?.description?.name) nodes.push(entry as INodeType);
      }
      if (nodes.length > 0) return nodes;
      continue;
    }
    if (candidate.description?.name) {
      nodes.push(candidate as INodeType);
      return nodes;
    }
  }
  return nodes;
}

function existsDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function existsFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
