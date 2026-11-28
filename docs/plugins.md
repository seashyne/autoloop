# Plugins

autoloop lets you add your own node types without touching the core. A plugin is a folder with a
manifest; the backend loads every plugin it finds at startup and the node types show up in the
editor palette right away.

```
plugins/
├── autoloop-hello/           ← a trusted plugin (runs in the backend process)
│   ├── autoloop-plugin.json
│   └── index.js
└── autoloop-hello-sandbox/   ← an untrusted plugin (runs inside a Coral MicroVM)
    ├── autoloop-plugin.json
    └── index.js
```

The folder is configured with `AUTOLOOP_PLUGIN_DIR` (default: `plugins`).

---

## Two kinds of plugins

| | `type: "node"` | `type: "sandbox"` |
|---|---|---|
| Where the code runs | inside the backend process | inside a Coral MicroVM / container |
| Node API | full (`fetch`, `fs`, npm packages) | none |
| Network | yes | no (`--network none`) |
| Host filesystem | yes | no |
| Trust | **only install plugins you trust** | safe for untrusted code |
| Startup cost | ~0 ms | ~30 ms (MicroVM boot) |

A sandbox plugin cannot escape its guest: it has its own kernel, no host filesystem and no network.

---

## The manifest

`autoloop-plugin.json` in the plugin folder:

```json
{
  "name": "acme-tools",
  "version": "1.0.0",
  "description": "ACME integrations",
  "type": "sandbox",
  "entry": "index.js",
  "runtime": "vmm",
  "nodes": [
    {
      "type": "acme.upper",
      "displayName": "Uppercase",
      "description": "Uppercases every string field",
      "group": ["transform"],
      "color": "#F56400",
      "icon": "fa-solid-font",
      "parameters": {
        "suffix": { "type": "string", "default": "!", "description": "Appended to every value" }
      }
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `name` | unique plugin name (also the folder name by convention) |
| `version` | semantic version |
| `type` | `node` or `sandbox` |
| `entry` | the implementation file, relative to the plugin folder |
| `runtime` | sandbox only: `vmm` (MicroVM), `container` or `inprocess` |
| `nodes` | sandbox only: the node declarations |
| `credentials` | optional credential types the plugin understands |

---

## Writing a node plugin

Node plugins are ordinary ES modules. Use the SDK for the boilerplate:

```js
import { defineNode } from '@autoloop/sdk';

export default defineNode({
  type: 'acme.greet',
  displayName: 'Greet',
  group: ['transform'],
  version: 1,
  description: 'Greets every incoming item',
  defaults: { name: 'Greet', color: '#16a085', icon: 'fa-solid-hand' },
  inputs: [{ type: 'main', displayName: '' }],
  outputs: [{ type: 'main', displayName: '' }],
  properties: [
    { displayName: 'Greeting', name: 'greeting', type: 'string', default: 'Hello' },
  ],

  async execute({ getInputData, getNodeParameter, helpers }) {
    const greeting = String(getNodeParameter('greeting', 'Hello'));
    const items = getInputData()[0] ?? [];

    return [items.map((item) => ({ json: { ...item.json, greeting: `${greeting}!` } }))];
  },
});
```

The `execute` callback receives the node API: `getInputData()`, `getNodeParameter()`, `getCredentials()`,
`getWorkflowStaticData()`, `getRuntime()`, `helpers.httpRequest()`, `log()`, `continueOnFail()`.

A plugin may export several nodes at once:

```js
export const nodes = [greetNode, shoutNode];
// or: export default { nodes: [greetNode, shoutNode] };
```

---

## Writing a sandbox plugin

A sandbox plugin is a single JavaScript file with one exported function. No imports, no Node API:

```js
export default function (items, context) {
  const suffix = context.params.suffix ?? '!';
  return items.map((item) => ({ ...item, upper: String(item.value).toUpperCase() + suffix }));
};
```

- `items` — the items of the first input as plain objects
- `context.params` — the resolved parameter values
- `context.now` — an ISO timestamp
- the return value — the new items

The source is shipped into the Coral sandbox and evaluated there, so it never touches the host.

---

## Installing a plugin

Plugins are ordinary npm packages. Install one into the plugin folder:

```bash
npm install acme-tools --prefix plugins/
```

The loader scans `plugins/node_modules` as well, so the node type shows up immediately —
no copying files around. A published plugin package looks like this:

```json
{
  "name": "acme-tools",
  "version": "1.0.0",
  "type": "node",
  "main": "index.js",
  "files": ["autoloop-plugin.json", "index.js", "dist"]
}
```

Sandbox plugins need no dependencies at all — a single JavaScript file is enough.

---

## Scaffolding

```bash
npx autoloop-plugin init acme-tools            # a node plugin
npx autoloop-plugin init acme-tools --sandbox  # a sandboxed plugin
```

This creates the folder with a manifest, an implementation and a README.

---

## Loading and reloading

Plugins are loaded when the backend starts. To pick up changes without a restart:

```bash
curl -X POST http://127.0.0.1:5678/api/plugins/reload
```

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/plugins` | the loaded plugins and the node types they provide |
| `POST` | `/api/plugins/reload` | re-scan the plugin folder |
| `GET` | `/api/nodes` | every node type, including the plugin ones |

A plugin that fails to load is reported with its error message in `/api/plugins` — the other plugins
keep working.

---

## The SDK

```bash
npm install @autoloop/sdk          # defineNode(), the node API, the CLI
npm install --save-dev @autoloop/sdk-types   # types only
```

Both packages are public on npm; the core stays private. See
[publishing.md](publishing.md) for how the packages are released.

---

## Building the sandbox

Sandbox plugins need the runner image:

```bash
cargo build --release --target x86_64-unknown-linux-musl --manifest-path packages/js-runner/Cargo.toml
coral build -f Coralfile.runner -t autoloop-js-runner:latest .
```

Without that image the sandbox runtime reports itself as unavailable and the node fails with a clear
message instead of silently falling back to the host process.
