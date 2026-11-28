# @autoloop/sdk

Build autoloop node types and plugins.

```bash
npm install @autoloop/sdk
```

## A node

```ts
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

  async execute({ getInputData, getNodeParameter }) {
    const greeting = String(getNodeParameter('greeting', 'Hello'));
    const items = getInputData()[0] ?? [];
    return [items.map((item) => ({ json: { ...item.json, greeting: `${greeting}!` } }))];
  },
});
```

## The node API

| Member | What it does |
|---|---|
| `getInputData()` | items of every input, indexed by input position |
| `getItems()` | items of the first input |
| `getNodeParameter(name, default?, itemIndex?)` | parameter value, `{{ }}` expressions resolved |
| `getCredentials(type)` | the credential of that type |
| `getWorkflowStaticData(scope)` | persistent scratch space per workflow |
| `getMode()` | `manual` / `trigger` / `webhook` / `internal` |
| `getRuntime(name?)` | a code sandbox (`auto` picks the strongest) |
| `helpers.httpRequest(options)` | HTTP request helper |
| `log(message, ...args)` | write into the execution log |
| `continueOnFail()` | mark the node as failed-but-continuing |

## Helpers

`itemsOf(items)`, `toItems(rows)`, `get(object, 'a.b')`, `num(value)` — small utilities for the
common conversions.

## Command line

```bash
npx autoloop-plugin init acme-tools            # node plugin
npx autoloop-plugin init acme-tools --sandbox  # sandbox plugin
```

See [../../docs/plugins.md](../../docs/plugins.md) for the plugin format, the trust model and the
loading API.
