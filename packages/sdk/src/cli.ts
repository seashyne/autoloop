#!/usr/bin/env node
/**
 * `autoloop-plugin` — the plugin command line.
 *
 *   autoloop-plugin init <name> [--sandbox] [--dir <folder>]
 *
 * Creates a plugin folder with a manifest, an implementation and a README.
 */
import { resolve } from 'node:path';

import { scaffoldPlugin, type ScaffoldKind } from './scaffold.js';

function usage(): string {
  return [
    'autoloop-plugin — build autoloop plugins',
    '',
    'Usage:',
    '  autoloop-plugin init <name> [--sandbox] [--dir <folder>]',
    '',
    'Options:',
    '  --sandbox      create a sandboxed plugin (runs in the Coral MicroVM)',
    '  --dir <path>   folder the plugin is created in (default: plugins)',
    '  -h, --help     show this help',
  ].join('\n');
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;

  if (!command || command === '-h' || command === '--help') {
    console.log(usage());
    return;
  }

  if (command !== 'init') {
    console.error(`Unknown command "${command}".\n`);
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  const name = rest.find((arg) => !arg.startsWith('-'));
  if (!name) {
    console.error('A plugin name is required.\n');
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  const kind: ScaffoldKind = rest.includes('--sandbox') ? 'sandbox' : 'node';
  const dirIndex = rest.indexOf('--dir');
  const dir = dirIndex !== -1 && rest[dirIndex + 1] ? rest[dirIndex + 1]! : 'plugins';

  const result = scaffoldPlugin({ dir: resolve(dir), name, kind });

  console.log(`Created the ${kind} plugin "${name}":`);
  for (const file of result.files) console.log(`  ${file}`);
  console.log('');
  console.log('Restart the backend or POST /api/plugins/reload to load it.');
}

main(process.argv.slice(2)).catch((error) => {
  console.error(`autoloop-plugin: ${(error as Error).message}`);
  process.exitCode = 1;
});
