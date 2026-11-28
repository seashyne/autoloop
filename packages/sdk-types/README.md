# @autoloop/sdk-types

The public type surface of [autoloop](https://github.com/seashyne/autoloop) — write typed nodes
and plugins without depending on the (private) core.

```bash
npm install --save-dev @autoloop/sdk-types
```

**Types only** — no runtime code, no dependencies.

```ts
import type { INodeTypeDescription, NodeExecuteApi } from '@autoloop/sdk-types';

const description: INodeTypeDescription = {
  displayName: 'Greet',
  name: 'acme.greet',
  group: ['transform'],
  version: 1,
  description: 'Greets every incoming item',
  defaults: { name: 'Greet', color: '#16a085' },
  inputs: [{ type: 'main' }],
  outputs: [{ type: 'main' }],
  properties: [{ displayName: 'Greeting', name: 'greeting', type: 'string', default: 'Hello' }],
};
```

## What is in here

| Group | Types |
|---|---|
| Workflow model | `Workflow`, `WorkflowNode`, `WorkflowConnections`, `WorkflowSettings`, `NodeErrorPolicy` |
| Node descriptions | `INodeTypeDescription`, `NodeProperty`, `NodeConnectionSpec`, `CredentialSpec`, `NodeDefaults` |
| Execution data | `INodeExecutionData`, `NodeOutputData`, `ExecutionMode`, `CredentialValue`, `Helpers` |
| Node API | `NodeExecuteApi`, `INodeType` |
| Code sandboxes | `CodeRuntime`, `CodeExecutionRequest`, `CodeExecutionResult`, `CodeRuntimeResolver` |
| Executions | `ExecutionRecord`, `ExecutionEvent`, `ExecutionStatus`, `ExecutionError`, `ExecutionLogEntry` |
| Plugin contract | `PluginDefinition`, `SandboxPluginFunction` |

Most plugin authors want [`@autoloop/sdk`](https://www.npmjs.com/package/@autoloop/sdk) — it
re-exports everything here and adds `defineNode()`.

Apache-2.0
