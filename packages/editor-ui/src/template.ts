import type { Workflow } from './types.js';

/**
 * Starter template offered when no workflow exists yet:
 * Manual Trigger → HTTP Request → IF → Respond to Webhook.
 */
export function starterWorkflow(): Workflow {
  return {
    name: 'Starter workflow',
    active: false,
    nodes: [
      {
        id: 'node-manual-trigger',
        name: 'When clicking "Execute workflow"',
        type: 'autoloop.manualTrigger',
        typeVersion: 1,
        position: [120, 260],
        parameters: {},
      },
      {
        id: 'node-http-request',
        name: 'HTTP Request',
        type: 'autoloop.httpRequest',
        typeVersion: 1,
        position: [440, 160],
        parameters: {
          url: 'https://example.com/api',
          method: 'GET',
        },
      },
      {
        id: 'node-if',
        name: 'If',
        type: 'autoloop.if',
        typeVersion: 1,
        position: [760, 160],
        parameters: {
          conditions: '{"mode":"manual"}',
        },
      },
      {
        id: 'node-respond-to-webhook',
        name: 'Respond to Webhook',
        type: 'autoloop.respondToWebhook',
        typeVersion: 1,
        position: [1080, 160],
        parameters: {
          responseBody: '{{ $json }}',
          responseCode: 200,
        },
      },
    ],
    connections: {
      'When clicking "Execute workflow"': {
        main: [[{ node: 'HTTP Request', type: 'main', index: 0 }]],
      },
      'HTTP Request': {
        main: [[{ node: 'If', type: 'main', index: 0 }]],
      },
      If: {
        main: [[{ node: 'Respond to Webhook', type: 'main', index: 0 }]],
      },
    },
    settings: { executionOrder: 'v1' },
  };
}
