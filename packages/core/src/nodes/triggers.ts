import { cronMatches } from '../cron.js';
import type { INodeType } from '../types.js';
import { inputItems } from './helpers.js';

export const manualTrigger: INodeType = {
  description: {
    displayName: 'When clicking "Execute workflow"',
    name: 'autoloop.manualTrigger',
    group: ['trigger'],
    version: 1,
    description: 'Starts the workflow manually from the editor',
    defaults: { name: 'When clicking "Execute workflow"', color: '#909195', icon: 'fa-solid-play' },
    inputs: [],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [],
    trigger: true,
  },
  async execute() {
    const payload = this.getContext().triggerPayload;
    return [[{ json: payload ?? { timestamp: new Date().toISOString() } }]];
  },
};

export const scheduleTrigger: INodeType = {
  description: {
    displayName: 'Schedule Trigger',
    name: 'autoloop.scheduleTrigger',
    group: ['trigger'],
    version: 1,
    description: 'Runs the workflow on a cron schedule',
    defaults: { name: 'Schedule Trigger', color: '#909195', icon: 'fa-solid-clock' },
    inputs: [],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Trigger Times',
        name: 'rule',
        type: 'options',
        default: { interval: [{ field: 'cronExpression', value: '0 * * * *' }] },
        options: [],
        description: 'Cron expression, e.g. "0 * * * *" for every hour',
      },
    ],
    trigger: true,
  },
  async execute() {
    return [[{ json: { timestamp: new Date().toISOString() } }]];
  },
};

export const webhook: INodeType = {
  description: {
    displayName: 'Webhook',
    name: 'autoloop.webhook',
    group: ['trigger'],
    version: 1,
    description: 'Starts the workflow when an HTTP request hits the endpoint',
    defaults: { name: 'Webhook', color: '#909195', icon: 'fa-solid-bolt' },
    inputs: [],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Path',
        name: 'path',
        type: 'string',
        default: 'webhook',
        required: true,
        description: 'Path appended to the webhook base URL',
      },
      {
        displayName: 'HTTP Method',
        name: 'httpMethod',
        type: 'options',
        default: 'POST',
        options: [
          { name: 'POST', value: 'POST' },
          { name: 'GET', value: 'GET' },
          { name: 'PUT', value: 'PUT' },
          { name: 'DELETE', value: 'DELETE' },
          { name: 'PATCH', value: 'PATCH' },
        ],
      },
      {
        displayName: 'Response Mode',
        name: 'responseMode',
        type: 'options',
        default: 'onReceived',
        options: [
          { name: 'Immediately', value: 'onReceived' },
          { name: 'Using "Respond to Webhook" node', value: 'lastNode' },
        ],
      },
    ],
    trigger: true,
    webhook: true,
  },
  async execute() {
    const payload = this.getContext().triggerPayload ?? {};
    return [[{ json: { body: payload.body ?? {}, query: payload.query ?? {}, headers: payload.headers ?? {} } }]];
  },
};

export const respondToWebhook: INodeType = {
  description: {
    displayName: 'Respond to Webhook',
    name: 'autoloop.respondToWebhook',
    group: ['transform'],
    version: 1,
    description: 'Sends a response back to the caller of a webhook',
    defaults: { name: 'Respond to Webhook', color: '#909195', icon: 'fa-solid-reply' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Response Body',
        name: 'responseBody',
        type: 'json',
        default: '{\n  "success": true\n}',
        description: 'Body returned to the webhook caller',
      },
      {
        displayName: 'Response Code',
        name: 'responseCode',
        type: 'number',
        default: 200,
      },
      {
        displayName: 'Response Headers',
        name: 'responseHeaders',
        type: 'json',
        default: '{}',
      },
    ],
  },
  async execute() {
    const context = this.getContext();
    const body = this.getNodeParameter('responseBody', '{}');
    const code = Number(this.getNodeParameter('responseCode', 200)) || 200;
    const headers = this.getNodeParameter('responseHeaders', '{}') ?? {};

    let parsedBody: any = body;
    if (typeof body === 'string') {
      try {
        parsedBody = JSON.parse(body);
      } catch {
        parsedBody = body;
      }
    }

    context.webhookResponder?.({ statusCode: code, headers, body: parsedBody });
    return [[{ json: { responded: true, statusCode: code } }]];
  },
};

/** Node used by the schedule runner to check whether a workflow is due. */
export function isScheduleDue(expression: string, now = new Date()): boolean {
  return cronMatches(expression, now);
}

export const triggerNodes: INodeType[] = [manualTrigger, scheduleTrigger, webhook, respondToWebhook];

export { inputItems };
