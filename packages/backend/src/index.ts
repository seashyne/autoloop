import { resolve } from 'node:path';

import { createDefaultRegistry, loadPlugins, RuntimeRegistry, type LoadedPlugin } from '@autoloop/core';

import { EventHub } from './events.js';
import { Executor } from './executor.js';
import { Scheduler } from './scheduler.js';
import { createAutoloopServer } from './server.js';
import { Store } from './store.js';

export * from './events.js';
export * from './executor.js';
export * from './scheduler.js';
export * from './server.js';
export * from './store.js';

const PORT = Number(process.env.PORT ?? 5678);
const HOST = process.env.HOST ?? '127.0.0.1';
const DATA_FILE = resolve(process.env.AUTOLOOP_DATA ?? 'data/autoloop.db');
const STATIC_ROOT = process.env.AUTOLOOP_STATIC
  ? resolve(process.env.AUTOLOOP_STATIC)
  : resolve(process.cwd(), 'packages/editor-ui');
const PLUGIN_DIR = resolve(process.env.AUTOLOOP_PLUGIN_DIR ?? 'plugins');

async function main(): Promise<void> {
  const store = new Store(DATA_FILE);
  const hub = new EventHub();
  const registry = createDefaultRegistry();

  const runtimeRegistry = new RuntimeRegistry({
    wasmModulePath: process.env.AUTOLOOP_WASM_MODULE,
    vmImage: process.env.AUTOLOOP_VM_IMAGE,
    vmMode: (process.env.AUTOLOOP_VM_MODE as 'vmm' | 'oci') ?? 'vmm',
  });

  let plugins: LoadedPlugin[] = await loadPlugins({ dir: PLUGIN_DIR, registry });
  for (const plugin of plugins) {
    if (plugin.error) {
      console.error(`plugin "${plugin.name}" failed to load: ${plugin.error}`);
      continue;
    }
    console.log(`plugin ${plugin.name} v${plugin.version} — ${plugin.nodeTypes.join(', ')}`);
  }

  const executor = new Executor({
    store,
    hub,
    registry,
    runtimes: runtimeRegistry.resolver(),
  });

  const scheduler = new Scheduler(store, executor);
  scheduler.start();

  const server = createAutoloopServer({
    store,
    hub,
    executor,
    registry,
    runtimeRegistry,
    staticRoot: STATIC_ROOT,
    pluginDir: PLUGIN_DIR,
    plugins: () => plugins,
    reloadPlugins: async () => {
      plugins = await loadPlugins({ dir: PLUGIN_DIR, registry });
      return plugins;
    },
  });

  server.listen(PORT, HOST, () => {
    console.log(`autoloop backend listening on http://${HOST}:${PORT}`);
    console.log(`  data file : ${DATA_FILE}`);
    console.log(`  editor ui : ${STATIC_ROOT}`);
    console.log(`  plugins   : ${PLUGIN_DIR}`);
    console.log(`  api       : http://${HOST}:${PORT}/api/health`);
  });

  const shutdown = (): void => {
    scheduler.stop();
    server.close(() => {
      store.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  console.error('autoloop failed to start:', error);
  process.exit(1);
});
