# @autoloop/plugin-hello

A published example plugin for [autoloop](https://github.com/seashyne/autoloop) — it adds a
**Greet (npm)** node that greets every incoming item.

## Install

```bash
npm install @autoloop/plugin-hello --prefix plugins/
curl -X POST http://127.0.0.1:5678/api/plugins/reload
```

The node shows up in the editor palette right away.

## Use

| Parameter | Type | Default |
|---|---|---|
| `greeting` | string | `Hello` |

```json
{ "greeting": "Hi" }
```

```json
{ "greeting": "Hi, autoloop!", "installedFrom": "@autoloop/plugin-hello" }
```

## Trust

This is a `node` plugin: it runs inside the autoloop backend process and may use the Node API.
Install it only if you trust it. Sandbox plugins (`type: "sandbox"`) run inside a Coral MicroVM
instead and cannot touch the host.

Apache-2.0
