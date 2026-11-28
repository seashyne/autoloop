import { inputItems } from './helpers.js';
import type { INodeType } from '../types.js';

/**
 * HTTP Request node — the workhorse of every automation.
 *
 * Supports the n8n parameter names so workflows port over with little
 * editing: `method`, `url`, `authentication`, `sendQuery`, `sendHeaders`,
 * `sendBody`, `specifyBody`, `responseFormat`.
 */
export const httpRequest: INodeType = {
  description: {
    displayName: 'HTTP Request',
    name: 'autoloop.httpRequest',
    group: ['transform'],
    version: 1,
    description: 'Makes an HTTP request and returns the response',
    defaults: { name: 'HTTP Request', color: '#4194F3', icon: 'fa-solid-globe' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Method',
        name: 'method',
        type: 'options',
        default: 'GET',
        options: [
          { name: 'GET', value: 'GET' },
          { name: 'POST', value: 'POST' },
          { name: 'PUT', value: 'PUT' },
          { name: 'PATCH', value: 'PATCH' },
          { name: 'DELETE', value: 'DELETE' },
          { name: 'HEAD', value: 'HEAD' },
        ],
      },
      {
        displayName: 'URL',
        name: 'url',
        type: 'string',
        default: '',
        required: true,
        placeholder: 'https://example.com/api',
      },
      {
        displayName: 'Authentication',
        name: 'authentication',
        type: 'options',
        default: 'none',
        options: [
          { name: 'None', value: 'none' },
          { name: 'Header Auth', value: 'headerAuth' },
          { name: 'Bearer Token', value: 'bearer' },
          { name: 'Basic Auth', value: 'basic' },
        ],
      },
      {
        displayName: 'Send Query Parameters',
        name: 'sendQuery',
        type: 'boolean',
        default: true,
      },
      {
        displayName: 'Query Parameters',
        name: 'queryParameters',
        type: 'json',
        default: '{}',
        displayOptions: { show: { sendQuery: true } },
      },
      {
        displayName: 'Send Headers',
        name: 'sendHeaders',
        type: 'boolean',
        default: true,
      },
      {
        displayName: 'Headers',
        name: 'headerParameters',
        type: 'json',
        default: '{}',
        displayOptions: { show: { sendHeaders: true } },
      },
      {
        displayName: 'Send Body',
        name: 'sendBody',
        type: 'boolean',
        default: false,
      },
      {
        displayName: 'Body Content Type',
        name: 'contentType',
        type: 'options',
        default: 'json',
        options: [
          { name: 'JSON', value: 'json' },
          { name: 'Form URL Encoded', value: 'form' },
          { name: 'Text', value: 'text' },
        ],
        displayOptions: { show: { sendBody: true } },
      },
      {
        displayName: 'Body',
        name: 'body',
        type: 'json',
        default: '',
        displayOptions: { show: { sendBody: true } },
      },
      {
        displayName: 'Response Format',
        name: 'responseFormat',
        type: 'options',
        default: 'json',
        options: [
          { name: 'JSON', value: 'json' },
          { name: 'Text', value: 'text' },
        ],
      },
      {
        displayName: 'Timeout (ms)',
        name: 'timeout',
        type: 'number',
        default: 30000,
        typeOptions: { minValue: 100, maxValue: 300000 },
      },
      {
        displayName: 'Options',
        name: 'options',
        type: 'json',
        default: '{}',
      },
    ],
    credentials: [
      { name: 'httpHeaderAuth', displayName: 'Header Auth' },
      { name: 'httpBasicAuth', displayName: 'Basic Auth' },
      { name: 'httpBearerAuth', displayName: 'Bearer Token' },
    ],
  },

  async execute() {
    const method = String(this.getNodeParameter('method', 'GET')).toUpperCase();
    const url = String(this.getNodeParameter('url', ''));
    if (!url) throw new Error('No URL set');

    const headers: Record<string, string> = {};
    if (this.getNodeParameter('sendHeaders', true)) {
      Object.assign(headers, this.getNodeParameter('headerParameters', {}));
    }

    const authentication = String(this.getNodeParameter('authentication', 'none'));
    if (authentication === 'bearer') {
      const credential = this.getCredentials('httpBearerAuth');
      if (credential?.data?.token) headers.Authorization = `Bearer ${credential.data.token}`;
    } else if (authentication === 'basic') {
      const credential = this.getCredentials('httpBasicAuth');
      if (credential?.data?.user) {
        const raw = `${credential.data.user}:${credential.data.password ?? ''}`;
        headers.Authorization = `Basic ${Buffer.from(raw).toString('base64')}`;
      }
    } else if (authentication === 'headerAuth') {
      const credential = this.getCredentials('httpHeaderAuth');
      if (credential?.data?.name) headers[String(credential.data.name)] = String(credential.data.value ?? '');
    }

    let target = url;
    if (this.getNodeParameter('sendQuery', true)) {
      const query = this.getNodeParameter('queryParameters', {});
      const entries = Object.entries(query as Record<string, any>);
      if (entries.length > 0) {
        const search = new URLSearchParams();
        for (const [key, value] of entries) {
          if (value === undefined || value === null || value === '') continue;
          if (Array.isArray(value)) {
            for (const entry of value) search.append(key, String(entry));
          } else {
            search.append(key, String(value));
          }
        }
        const separator = target.includes('?') ? '&' : '?';
        target = `${target}${separator}${search.toString()}`;
      }
    }

    const options = (this.getNodeParameter('options', {}) ?? {}) as Record<string, any>;
    const timeout = Number(this.getNodeParameter('timeout', 30000)) || 30000;

    let body: any;
    if (this.getNodeParameter('sendBody', false) && !['GET', 'HEAD'].includes(method)) {
      const contentType = String(this.getNodeParameter('contentType', 'json'));
      const raw = this.getNodeParameter('body', '');
      if (contentType === 'json') {
        body = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw;
        headers['Content-Type'] ??= 'application/json';
      } else if (contentType === 'form') {
        const parsed = typeof raw === 'string' ? (JSON.parse(raw || '{}') as Record<string, any>) : raw;
        const form = new URLSearchParams();
        for (const [key, value] of Object.entries(parsed)) {
          form.append(key, String(value));
        }
        body = form;
        headers['Content-Type'] ??= 'application/x-www-form-urlencoded';
      } else {
        body = String(raw);
        headers['Content-Type'] ??= 'text/plain';
      }
    }

    const response = await this.helpers.httpRequest({
      method,
      url: target,
      headers,
      body,
      timeout: options.timeout ?? timeout,
      responseFormat: String(this.getNodeParameter('responseFormat', 'json')) as 'json' | 'text',
    });

    const responseBody = response.body;
    const parsedBody =
      typeof responseBody === 'string' && responseBody !== '' && looksLikeJson(responseBody)
        ? JSON.parse(responseBody)
        : responseBody;

    return [
      [
        {
          json: {
            statusCode: response.statusCode,
            headers: response.headers,
            body: parsedBody,
          },
        },
      ],
    ];
  },
};

function looksLikeJson(text: string): boolean {
  const trimmed = text.trim();
  return (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  );
}

/** Every item of the first input, re-exported for convenience. */
export { inputItems };
