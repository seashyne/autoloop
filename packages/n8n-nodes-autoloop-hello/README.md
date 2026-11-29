# n8n-nodes-autoloop-hello

Runs an **autoloop plugin inside n8n**.

The node in this package is a thin adapter: it loads the real autoloop plugin
[`@autoloop/plugin-hello`](https://github.com/seashyne/autoloop) (written with
`@autoloop/sdk`) and hands n8n's execution context to it. The plugin code runs
unmodified — n8n and autoloop share the same node model (`getInputData()`,
`getNodeParameter()`, `helpers`, …), so no rewriting is needed.

## What it proves

- a plugin written with `@autoloop/sdk` can be packaged as an n8n community
  node and installed into a real n8n instance
- the plugin's output survives n8n's execution engine and can be chained into
  native n8n nodes

## Install into n8n

```bash
# stage the package into the n8n user folder
N8N_USER_FOLDER=/home/user/n8n-data npm run stage:n8n-node

# restart n8n — the node shows up in the palette as "Greet (autoloop plugin)"
```

Its node type key is `n8n-nodes-autoloop-hello.autoloopHello` — n8n prefixes
community node types with the package name.

## Files

| File | Purpose |
|---|---|
| `AutoloopHello.js` | the n8n node class — n8n loads it with `require()` |
| `adapter.js` | translates an autoloop node description into an n8n one |
| `package.json` | declares the package and its `n8n.nodes` entry |

## End-to-end test

```bash
N8N_URL=http://127.0.0.1:5680 npm run e2e:n8n
```

The script logs in, checks that the node type is registered, creates a
workflow (`Manual Trigger → Greet (autoloop plugin) → No Operation`), runs it
and asserts the greeting and the plugin's marker field.
