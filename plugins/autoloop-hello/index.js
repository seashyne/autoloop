/**
 * Example plugin: a *node* plugin.
 *
 * Node plugins run inside the backend process, so they may use the full
 * Node API (fetch, fs, npm dependencies). Use them only for code you
 * trust — for untrusted code use a `sandbox` plugin instead.
 *
 * @see ../autoloop-hello-sandbox for the sandboxed variant
 */
import { defineNode } from '@autoloop/sdk';

export default defineNode({
  type: 'hello.greet',
  displayName: 'Greet',
  group: ['transform'],
  version: 1,
  description: 'Greets every incoming item',
  defaults: { name: 'Greet', color: '#16a085', icon: 'fa-solid-hand' },
  inputs: [{ type: 'main', displayName: '' }],
  outputs: [{ type: 'main', displayName: '' }],
  properties: [
    {
      displayName: 'Greeting',
      name: 'greeting',
      type: 'string',
      default: 'Hello',
      description: 'Text put in front of the name',
    },
  ],

  async execute({ getInputData, getNodeParameter }) {
    const greeting = String(getNodeParameter('greeting', 'Hello'));
    const items = getInputData()[0] ?? [];

    return [
      items.map((item) => ({
        json: {
          ...(item.json ?? {}),
          greeting: `${greeting}, ${item.json?.name ?? 'world'}!`,
          saidAt: new Date().toISOString(),
        },
      })),
    ];
  },
});
