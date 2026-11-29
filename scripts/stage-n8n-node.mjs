#!/usr/bin/env node
/**
 * scripts/stage-n8n-node.mjs — install our community node package into an n8n
 * user folder.
 *
 * n8n loads community packages from `<userFolder>/.n8n/nodes/node_modules/<pkg>`.
 * The package is copied there together with the autoloop packages it depends
 * on, so it works without a registry (our packages are not published yet).
 *
 * Usage:
 *   N8N_USER_FOLDER=/home/user/n8n-data node scripts/stage-n8n-node.mjs
 */

import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const userFolder = process.env.N8N_USER_FOLDER ?? path.join(repoRoot, '.n8n-data');
const target = path.join(userFolder, '.n8n', 'nodes', 'node_modules', 'n8n-nodes-autoloop-hello');

const source = path.join(repoRoot, 'packages', 'n8n-nodes-autoloop-hello');
const sdk = path.join(repoRoot, 'packages', 'sdk');
const plugin = path.join(repoRoot, 'packages', 'plugin-hello');

if (!existsSync(path.join(sdk, 'dist', 'index.js'))) {
  console.error('the SDK is not built yet — run: npm run build:sdk');
  process.exit(1);
}

await rm(target, { recursive: true, force: true });
await mkdir(path.join(target, 'icons'), { recursive: true });

for (const file of ['AutoloopHello.js', 'adapter.js', 'icons/autoloop-hello.svg', 'package.json', 'README.md']) {
  const from = path.join(source, file);
  if (existsSync(from)) await cp(from, path.join(target, file));
}

// vendor the autoloop packages the node needs at runtime
const vendor = path.join(target, 'node_modules', '@autoloop');
await mkdir(path.join(vendor, 'sdk'), { recursive: true });
await cp(path.join(sdk, 'dist'), path.join(vendor, 'sdk', 'dist'), { recursive: true });
await cp(path.join(sdk, 'package.json'), path.join(vendor, 'sdk', 'package.json'));

await mkdir(path.join(vendor, 'plugin-hello'), { recursive: true });
for (const file of ['index.js', 'package.json', 'autoloop-plugin.json']) {
  await cp(path.join(plugin, file), path.join(vendor, 'plugin-hello', file));
}

console.log(`staged n8n-nodes-autoloop-hello -> ${target}`);
