/**
 * @autoloop/plugin-hello — a published example plugin.
 *
 * Install it into an autoloop instance with:
 *
 * ```bash
 * npm install @autoloop/plugin-hello --prefix plugins/
 * curl -X POST http://127.0.0.1:5678/api/plugins/reload
 * ```
 *
 * The node then shows up in the editor palette as "Greet (npm)".
 */
import { defineNode } from '@autoloop/sdk';

export default defineNode({
  type: 'hello.npmGreet',
  displayName: 'Greet (npm)',
  group: ['transform'],
  version: 1,
  description: 'Greets every incoming item — installed from npm',
  defaults: { name: 'Greet (npm)', color: '#16a085', icon: 'fa-solid-hand' },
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
          installedFrom: '@autoloop/plugin-hello',
        },
      })),
    ];
  },
});
