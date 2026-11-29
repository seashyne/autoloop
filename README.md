# autoloop

**autoloop** — a workflow automation platform with an n8n-style visual editor, built on our own
[Coral](https://github.com/seashyne) container runtime. **No Docker anywhere**: images, stacks and
sandboxes are all handled by Coral.

```bash
# backend + editor UI on http://127.0.0.1:5678
npm install && npm run build && npm start
```

---

## What is in the box

| Package | What it does |
|---|---|
| `@autoloop/core` | The engine: graph traversal, expressions, cron, node types, code sandboxes |
| `@autoloop/backend` | HTTP API, SQLite persistence, cron scheduler, SSE event stream |
| `@autoloop/editor-ui` | The canvas editor (vanilla TypeScript, zero dependencies) |
| `@autoloop/sdk` | SDK for writing nodes and plugins + the `autoloop-plugin` CLI (published) |
| `@autoloop/sdk-types` | the public type surface plugin authors depend on (published) |
| `packages/js-runner` | Boa-based JavaScript runner (Rust) — the payload of the MicroVM sandbox |

Everything is zero-dependency at runtime: `node:http`, `node:sqlite`, `node:vm`, no framework.

---

## Architecture

```
editor-ui ──HTTP/SSE──▶ backend ──▶ core engine ──▶ node types
   (canvas)             (SQLite)      (graph)         │
                                    └──▶ code runtimes (inprocess | wasm | vmm)
```

The engine follows n8n's execution model: a node produces one *run* per incoming batch, branch `0`
is the main output, connections address a branch index, and a target's `index` selects which input
receives the data. Retries, per-node error policies (`stopWorkflow` / `continueRegularOutput` /
`continueErrorOutput`), loop protection and cancellation are built in.

---

## The editor

`packages/editor-ui` is a dependency-free TypeScript canvas editor:

- palette with search, grouped node types and colour-coded icons
- node cards with a trigger badge, parameter chips and a delete button
- drag to move, drag port-to-port to connect, click a curve to remove it
- **undo / redo** (⌘Z / ⌘⇧Z), **copy / paste / duplicate** (⌘C / ⌘V / ⌘D)
- **run the workflow from the selected node** (the backend supports `startNode`)
- parameter inspector built from the node type descriptors, with `displayOptions`
- live execution drawer (collapsed until a run starts) with node status and output
- dark and light theme, remembered in the browser

## Code execution: four tiers

The `Code` node can run user JavaScript in four different sandboxes:

| Runtime | Isolation | Speed | Use it for |
|---|---|---|---|
| `inprocess` | `node:vm` in the backend process — *not* a security boundary | ~0 ms | trusted code, quick previews |
| `wasm` | WebAssembly module executed by `coral wasm run` | ~0.7 ms | custom WASI kernels (fuel + memory ceilings) |
| `vmm` | **Full Linux MicroVM** on `/dev/kvm`, own kernel, no host filesystem | ~30 ms | untrusted code |
| `container` | rootless Coral container (`--runtime oci`) | ~40 ms | untrusted code with a lighter footprint |

`auto` picks the strongest runtime available on the host.

### Verified isolation

```bash
$ coral run --rm --runtime vmm alpine:3.20 /bin/cat /proc/version
Linux version 7.3.0-11-generic ...            # guest kernel, not the host's

$ coral run --rm --runtime vmm alpine:3.20 /bin/ls /home
                                                # empty — the host filesystem is invisible
```

### Why JavaScript does *not* run in WASM (yet)

The WASM tier works, but it cannot host a JavaScript engine: **Coral's WASI runtime does not
implement `poll_oneoff`**, and every JavaScript engine built on the Rust standard library pulls that
symbol in through `std::sync::Once`/`LazyLock`. A plain `println!` binary boots in ~700 µs, but as
soon as a JS engine is linked, the module fails to instantiate:

```
coral error: instantiate WebAssembly module: cannot find definition for import
(wasi_snapshot_preview1, poll_oneoff)
```

So the design is: **WASM for compute kernels, Coral MicroVM for untrusted JavaScript.** The
MicroVM is a real hardware-virtualized guest (own kernel, own rootfs, `--network none`), and it
boots fast enough to be usable per node execution.

---

## Quick start

```bash
npm install
npm run build          # core -> backend -> editor-ui
npm start              # http://127.0.0.1:5678
```

Open <http://127.0.0.1:5678> — the editor UI is served by the backend.

### Environment

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `5678` | HTTP port |
| `HOST` | `127.0.0.1` | bind address |
| `AUTOLOOP_DATA` | `data/autoloop.db` | SQLite file |
| `AUTOLOOP_STATIC` | `packages/editor-ui` | folder served as the editor UI |
| `AUTOLOOP_VM_MODE` | `vmm` | `vmm` (MicroVM) or `oci` (container) for the JS sandbox |
| `AUTOLOOP_VM_IMAGE` | `autoloop-js-runner:latest` | image used for the sandbox |
| `AUTOLOOP_WASM_MODULE` | — | path to a WASI kernel for the `wasm` runtime |
| `AUTOLOOP_PLUGIN_DIR` | `plugins` | folder the plugins are loaded from |

---

## Deploy with Coral (no Docker)

```bash
# the sandbox image used by the Code node
cargo build --release --target x86_64-unknown-linux-musl --manifest-path packages/js-runner/Cargo.toml
coral build -f Coralfile.runner -t autoloop-js-runner:latest .

# the backend stack
coral build -f Coralfile -t autoloop:latest .
coral compose up -d --build
coral compose ps
coral compose logs autoloop
```

`Coralfile` and `Coralfile.runner` are plain OCI build recipes — the same syntax Docker uses, but
executed by the Coral runtime (rootless, no daemon privileges required).

---

## Plugins

Add your own node types without touching the core — a plugin is a folder with an
`autoloop-plugin.json` manifest:

- **`type: "node"`** — an ES module running in the backend process (full Node API, trusted code)
- **`type: "sandbox"`** — plain JavaScript executed inside a Coral MicroVM (no host access, safe for
  untrusted code)

```bash
npx autoloop-plugin init acme-tools --sandbox
```

Plugins are loaded at startup and can be re-scanned with `POST /api/plugins/reload`.

```bash
npm install @autoloop/sdk              # defineNode(), the node API, the CLI
npm install acme-tools --prefix plugins/   # install a published plugin
```

`@autoloop/sdk` and `@autoloop/sdk-types` are public on npm — the core stays private.
Full reference: [docs/plugins.md](docs/plugins.md) · release steps: [docs/publishing.md](docs/publishing.md)

---

## Run inside n8n (community node)

A plugin written with `@autoloop/sdk` is not autoloop-only: the same node runs
inside a real n8n instance as a community node.
`packages/n8n-nodes-autoloop-hello` is such a package — it loads
`@autoloop/plugin-hello` and hands n8n's execution context to it. The only
translation needed: n8n 2.x returns `getInputData()` flat, autoloop returns one
array of items per input.

```bash
# stage the package into an n8n user folder
N8N_USER_FOLDER=/home/user/n8n-data npm run stage:n8n-node

# run the end-to-end test against a live n8n
N8N_URL=http://127.0.0.1:5680 npm run e2e:n8n
```

The test logs in, checks that the node type is registered, creates a workflow
(`Manual Trigger → Greet (autoloop plugin) → No Operation`), runs it and
asserts the plugin's output:

```
✓ node type "n8n-nodes-autoloop-hello.autoloopHello" exists — displayName: Greet (autoloop plugin)
✓ execution finished successfully — status: success
✓ the plugin produced its output — 1 item(s)
✓ the greeting text is correct — สวัสดี, world!
✓ the plugin ran the autoloop build — @autoloop/plugin-hello
✓ a native n8n node received the item — noOp items: 1
```

Verified against n8n 2.49.8 (installed with
`npm install n8n --ignore-scripts` plus `npm rebuild sqlite3` — the native
sqlite3 binding is not built when install scripts are skipped).

---

## HTTP API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | liveness + uptime |
| `GET` | `/api/nodes` | node type descriptors (the palette) |
| `GET` | `/api/runtimes` | which code sandboxes are available |
| `GET` | `/api/plugins` | the loaded plugins and the node types they provide |
| `POST` | `/api/plugins/reload` | re-scan the plugin folder |
| `GET` `POST` | `/api/workflows` | list / create workflows |
| `GET` `PUT` `DELETE` | `/api/workflows/:id` | read / update / delete |
| `POST` | `/api/workflows/:id/run` | run a workflow (`mode`, `payload`, `startNode`) |
| `GET` | `/api/workflows/:id/executions` | execution history of one workflow |
| `GET` | `/api/executions` | execution history |
| `GET` | `/api/executions/:id` | one execution (data, logs, error) |
| `GET` | `/api/events` | SSE stream of execution events |
| `POST` | `/webhook/:path` | webhook trigger, answered by a `Respond to Webhook` node |

---

## Node types

Triggers: `manualTrigger`, `scheduleTrigger` (cron), `webhook`, `respondToWebhook`
Data: `httpRequest`, `code`, `set`, `if`, `switch`, `merge`, `noOp`
Utility: `splitInBatches`, `filter`, `limit`, `sort`, `removeDuplicates`, `aggregate`,
`renameKeys`, `splitOut`, `dateTime`, `crypto`, `compress`, `json`, `wait`

Expressions follow n8n's syntax: `{{ $json.field }}`, `{{ $('Node').first().json.x }}`,
`{{ $now }}`, `{{ $execution.id }}`, `{{ $workflow.name }}`.

---

## Honest gap analysis vs. n8n

**What already behaves like n8n:** the graph engine (branches, multi-input merge, retries, error
policies, loop protection), the expression language, cron triggers, webhooks with a response node,
execution history and a live event stream.

**What is still missing to be a full n8n replacement:**

1. **Node breadth** — n8n ships 400+ integrations and a node SDK; autoloop has 11 built-ins. This is
   the single biggest gap and mostly a packaging problem: the node interface is already generic.
2. **Editor polish** — the canvas works (drag, connect, parameters, live execution) but lacks
   n8n's undo/redo, copy/paste, sub-workflows, sticky notes and grouping.
3. **Production features** — authentication and user management, credential encryption, queue mode
   with multiple workers, binary data storage, error workflows and "pin data".
4. **Scale** — the engine is single-process and in-memory; n8n's queue mode is what makes it
   horizontally scalable.

**Realistic path:** the engine can reach n8n-like behaviour on the ~80 % core (graph, expressions,
triggers, error handling). Closing the remaining gap is mostly node breadth and production
hardening — not another rewrite of the engine.
