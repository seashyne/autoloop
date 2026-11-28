import { createHash, createHmac, randomUUID } from 'node:crypto';
import { deflate, gunzip, gzip, inflate } from 'node:zlib';
import { promisify } from 'node:util';

import {
  asJsonObject,
  compare,
  deepGet,
  inputItems,
  toNumber,
  type CompareOperator,
} from './helpers.js';
import type { INodeExecutionData, INodeType, NodeOutputData } from '../types.js';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
const deflateAsync = promisify(deflate);
const inflateAsync = promisify(inflate);

/* ------------------------------------------------------------------ */
/* Split in Batches                                                    */
/* ------------------------------------------------------------------ */

export const splitInBatches: INodeType = {
  description: {
    displayName: 'Split in Batches',
    name: 'autoloop.splitInBatches',
    group: ['transform'],
    version: 1,
    description: 'Splits the incoming items into batches',
    defaults: { name: 'Split in Batches', color: '#7B61FF', icon: 'fa-solid-layer-group' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [
      { type: 'main', displayName: 'batch' },
      { type: 'main', displayName: 'batchIndex' },
    ],
    properties: [
      {
        displayName: 'Batch Size',
        name: 'batchSize',
        type: 'number',
        default: 100,
        description: 'Number of items per batch',
      },
      {
        displayName: 'Options',
        name: 'options',
        type: 'json',
        default: '{}',
      },
    ],
  },

  async execute() {
    const batchSize = Math.max(1, Number(this.getNodeParameter('batchSize', 100)) || 100);
    const items = inputItems.call(this);

    const state = this.getWorkflowStaticData('splitInBatches');
    const itemCount = items.length;

    // The index lives in the node parameters (`__batchIndex`) so it survives a
    // re-run; the workflow static data is used as the writable mirror.
    const paramIndex = Number(this.getNodeParameter('__batchIndex', 0)) || 0;
    let index = Number(state.index ?? paramIndex ?? 0) || 0;

    // A changed input size means new data — start over.
    const previousCount = state.itemCount === undefined ? undefined : Number(state.itemCount);
    if (previousCount !== undefined && previousCount !== itemCount) index = 0;

    const batch = items.slice(index * batchSize, (index + 1) * batchSize);

    state.index = index + 1;
    state.itemCount = itemCount;
    writeBatchIndex(this, index + 1);

    const batchIndex: INodeExecutionData[] = [{ json: { batchIndex: index } }];
    const output: NodeOutputData = [batch, batchIndex];
    return output;
  },
};

/** Mirrors the batch index back into the node parameters when the host allows it. */
function writeBatchIndex(ctx: any, index: number): void {
  const setter = ctx?.setNodeParameter;
  if (typeof setter === 'function') setter.call(ctx, '__batchIndex', index);
}

/* ------------------------------------------------------------------ */
/* Filter                                                              */
/* ------------------------------------------------------------------ */

export const filter: INodeType = {
  description: {
    displayName: 'Filter',
    name: 'autoloop.filter',
    group: ['transform'],
    version: 1,
    description: 'Keeps only the items matching the condition',
    defaults: { name: 'Filter', color: '#FF6D5A', icon: 'fa-solid-filter' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Conditions',
        name: 'conditions',
        type: 'json',
        default: '{"left":"","operator":"equals","right":""}',
        description: 'Condition or list of conditions, e.g. { "left": "=field", "operator": "equals", "right": "value" }',
      },
      {
        displayName: 'Combine With',
        name: 'combinator',
        type: 'options',
        default: 'and',
        options: [
          { name: 'AND', value: 'and' },
          { name: 'OR', value: 'or' },
        ],
      },
    ],
  },

  async execute() {
    const raw = this.getNodeParameter('conditions', {});
    const combinator = String(this.getNodeParameter('combinator', 'and'));
    const conditions = normalizeConditions(raw);

    const items = inputItems.call(this);
    const kept = items.filter((item) => {
      const json = item.json ?? {};
      const results = conditions.map((condition) =>
        compare(
          resolveOperand(condition.left, json),
          String(condition.operator ?? 'equals') as CompareOperator,
          resolveOperand(condition.right, json),
        ),
      );
      if (results.length === 0) return true;
      return combinator === 'or' ? results.some(Boolean) : results.every(Boolean);
    });

    return [kept];
  },
};

function normalizeConditions(raw: any): Record<string, any>[] {
  const parsed = typeof raw === 'string' ? tryParse(raw) : raw;
  if (Array.isArray(parsed)) return parsed.filter((entry) => entry && typeof entry === 'object');
  const asObject = asJsonObject(parsed);
  const list = asObject.conditions;
  if (Array.isArray(list)) return list.filter((entry) => entry && typeof entry === 'object');
  return [asObject];
}

function tryParse(value: string): any {
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function resolveOperand(operand: any, json: Record<string, any>): any {
  if (operand === undefined || operand === null) return operand;
  // `{ "value": "=field.path" }` — the field is read from the item.
  if (typeof operand === 'object' && typeof operand.value === 'string') {
    const value = operand.value;
    if (value.startsWith('=')) return deepGet(json, value.slice(1).trim());
    return value;
  }
  // `"=field.path"` — the same, without the wrapper object.
  if (typeof operand === 'string' && operand.startsWith('=')) {
    return deepGet(json, operand.slice(1).trim());
  }
  return operand;
}

/* ------------------------------------------------------------------ */
/* Limit                                                               */
/* ------------------------------------------------------------------ */

export const limit: INodeType = {
  description: {
    displayName: 'Limit',
    name: 'autoloop.limit',
    group: ['transform'],
    version: 1,
    description: 'Returns at most the given number of items',
    defaults: { name: 'Limit', color: '#FFB84D', icon: 'fa-solid-hand' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Max Items',
        name: 'maxItems',
        type: 'number',
        default: 10,
        description: 'Maximum number of items to return',
      },
      {
        displayName: 'Keep',
        name: 'keep',
        type: 'options',
        default: 'first',
        options: [
          { name: 'First Items', value: 'first' },
          { name: 'Last Items', value: 'last' },
        ],
      },
    ],
  },

  async execute() {
    const maxItems = Math.max(0, Number(this.getNodeParameter('maxItems', 10)) || 0);
    const keep = String(this.getNodeParameter('keep', 'first'));
    const items = inputItems.call(this);

    const limited = keep === 'last' ? items.slice(Math.max(0, items.length - maxItems)) : items.slice(0, maxItems);
    return [limited];
  },
};

/* ------------------------------------------------------------------ */
/* Sort                                                                */
/* ------------------------------------------------------------------ */

export const sort: INodeType = {
  description: {
    displayName: 'Sort',
    name: 'autoloop.sort',
    group: ['transform'],
    version: 1,
    description: 'Sorts the incoming items by a field',
    defaults: { name: 'Sort', color: '#13B8AB', icon: 'fa-solid-arrow-down-a-z' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Field',
        name: 'field',
        type: 'string',
        default: '',
        description: 'Dotted path of the field to sort by, e.g. "user.name"',
      },
      {
        displayName: 'Order',
        name: 'order',
        type: 'options',
        default: 'asc',
        options: [
          { name: 'Ascending', value: 'asc' },
          { name: 'Descending', value: 'desc' },
        ],
      },
    ],
  },

  async execute() {
    const field = String(this.getNodeParameter('field', ''));
    const order = String(this.getNodeParameter('order', 'asc'));
    const items = inputItems.call(this);

    const sorted = [...items].sort((left, right) => {
      const result = compareValues(
        field ? deepGet(left.json ?? {}, field) : left.json ?? {},
        field ? deepGet(right.json ?? {}, field) : right.json ?? {},
      );
      return order === 'desc' ? -result : result;
    });

    return [sorted];
  },
};

function compareValues(left: any, right: any): number {
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right);
  return String(left ?? '').localeCompare(String(right ?? ''));
}

/* ------------------------------------------------------------------ */
/* Remove Duplicates                                                   */
/* ------------------------------------------------------------------ */

export const removeDuplicates: INodeType = {
  description: {
    displayName: 'Remove Duplicates',
    name: 'autoloop.removeDuplicates',
    group: ['transform'],
    version: 1,
    description: 'Removes items with a value that was already seen',
    defaults: { name: 'Remove Duplicates', color: '#877C8B', icon: 'fa-solid-clone' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Field',
        name: 'field',
        type: 'string',
        default: '',
        description: 'Dotted path of the field to compare, empty compares the whole item',
      },
    ],
  },

  async execute() {
    const field = String(this.getNodeParameter('field', ''));
    const items = inputItems.call(this);
    const seen = new Set<string>();

    const unique = items.filter((item) => {
      const json = item.json ?? {};
      const value = field ? deepGet(json, field) : json;
      const key = typeof value === 'string' ? value : JSON.stringify(value ?? null);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return [unique];
  },
};

/* ------------------------------------------------------------------ */
/* Aggregate                                                           */
/* ------------------------------------------------------------------ */

export const aggregate: INodeType = {
  description: {
    displayName: 'Aggregate',
    name: 'autoloop.aggregate',
    group: ['transform'],
    version: 1,
    description: 'Aggregates the incoming items into a single value',
    defaults: { name: 'Aggregate', color: '#6E8AA8', icon: 'fa-solid-chart-simple' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'count',
        options: [
          { name: 'Sum', value: 'sum' },
          { name: 'Average', value: 'average' },
          { name: 'Min', value: 'min' },
          { name: 'Max', value: 'max' },
          { name: 'Count', value: 'count' },
        ],
      },
      {
        displayName: 'Field',
        name: 'field',
        type: 'string',
        default: '',
        description: 'Dotted path of the field to aggregate, empty counts the items',
      },
    ],
  },

  async execute() {
    const operation = String(this.getNodeParameter('operation', 'count'));
    const field = String(this.getNodeParameter('field', ''));
    const items = inputItems.call(this);

    let aggregate = 0;
    if (operation === 'count') {
      aggregate = items.length;
    } else {
      const values = items
        .map((item) => deepGet(item.json ?? {}, field))
        .filter((value) => value !== undefined && value !== null)
        .map((value) => toNumber(value));

      if (values.length > 0) {
        if (operation === 'sum') aggregate = values.reduce((acc, value) => acc + value, 0);
        else if (operation === 'average') aggregate = values.reduce((acc, value) => acc + value, 0) / values.length;
        else if (operation === 'min') aggregate = Math.min(...values);
        else if (operation === 'max') aggregate = Math.max(...values);
      }
    }

    return [[{ json: { aggregate, field, operation } }]];
  },
};

/* ------------------------------------------------------------------ */
/* Rename Keys                                                         */
/* ------------------------------------------------------------------ */

export const renameKeys: INodeType = {
  description: {
    displayName: 'Rename Keys',
    name: 'autoloop.renameKeys',
    group: ['transform'],
    version: 1,
    description: 'Renames the top-level keys of the incoming items',
    defaults: { name: 'Rename Keys', color: '#8B8B8B', icon: 'fa-solid-pen-to-square' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Mapping',
        name: 'mapping',
        type: 'json',
        default: '{"old":"new"}',
        description: 'Object mapping old key names to new key names',
      },
    ],
  },

  async execute() {
    const mapping = asJsonObject(this.getNodeParameter('mapping', {}));
    const items = inputItems.call(this);

    const renamed = items.map((item) => {
      const json: Record<string, any> = {};
      for (const [key, value] of Object.entries(item.json ?? {})) {
        const target = mapping[key];
        json[typeof target === 'string' && target ? target : key] = value;
      }
      return { ...item, json };
    });

    return [renamed];
  },
};

/* ------------------------------------------------------------------ */
/* Split Out                                                           */
/* ------------------------------------------------------------------ */

export const splitOut: INodeType = {
  description: {
    displayName: 'Split Out',
    name: 'autoloop.splitOut',
    group: ['transform'],
    version: 1,
    description: 'Splits the array of a field into separate items',
    defaults: { name: 'Split Out', color: '#FFB84D', icon: 'fa-solid-sitemap' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Field',
        name: 'field',
        type: 'string',
        default: '',
        description: 'Dotted path of the array field to split, empty splits the whole item',
      },
    ],
  },

  async execute() {
    const field = String(this.getNodeParameter('field', ''));
    const items = inputItems.call(this);

    const result: any[] = [];
    for (const item of items) {
      const json = item.json ?? {};
      const value = field ? deepGet(json, field) : json;
      if (Array.isArray(value)) {
        for (const entry of value) {
          result.push({ json: toItemJson(entry) });
        }
      } else {
        result.push(item);
      }
    }

    return [result];
  },
};

function toItemJson(value: any): Record<string, any> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  return { value };
}

/* ------------------------------------------------------------------ */
/* Date & Time                                                         */
/* ------------------------------------------------------------------ */

export const dateTime: INodeType = {
  description: {
    displayName: 'Date & Time',
    name: 'autoloop.dateTime',
    group: ['transform'],
    version: 1,
    description: 'Formats, parses or returns the current date',
    defaults: { name: 'Date & Time', color: '#7B61FF', icon: 'fa-solid-clock' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'now',
        options: [
          { name: 'Format Date', value: 'format' },
          { name: 'Parse Date', value: 'parse' },
          { name: 'Now', value: 'now' },
          { name: 'ISO String', value: 'iso' },
        ],
      },
      {
        displayName: 'Value',
        name: 'value',
        type: 'string',
        default: '',
        description: 'Date string used when no source field is given',
      },
      {
        displayName: 'Format',
        name: 'format',
        type: 'string',
        default: 'YYYY-MM-DD',
      },
      {
        displayName: 'Source Field',
        name: 'sourceField',
        type: 'string',
        default: '',
        description: 'Dotted path of the field holding the date, e.g. "createdAt"',
      },
    ],
  },

  async execute() {
    const operation = String(this.getNodeParameter('operation', 'now'));
    const value = String(this.getNodeParameter('value', ''));
    const format = String(this.getNodeParameter('format', 'YYYY-MM-DD'));
    const sourceField = String(this.getNodeParameter('sourceField', ''));

    if (operation === 'now' || operation === 'iso') {
      return [[{ json: { now: new Date().toISOString() } }]];
    }

    const items = inputItems.call(this);
    const first = items[0]?.json ?? {};
    const raw = sourceField ? deepGet(first, sourceField) : value;
    const date = new Date(raw as any);
    if (Number.isNaN(date.getTime())) {
      throw new Error(`Invalid date value: ${String(raw)}`);
    }

    if (operation === 'parse') {
      return [[{ json: { timestamp: date.getTime() } }]];
    }

    return [[{ json: { date: format === 'YYYY-MM-DD' ? formatDate(date) : date.toISOString() } }]];
  },
};

function formatDate(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}:${pad(date.getSeconds())}`;
}

/* ------------------------------------------------------------------ */
/* Crypto                                                              */
/* ------------------------------------------------------------------ */

export const crypto: INodeType = {
  description: {
    displayName: 'Crypto',
    name: 'autoloop.crypto',
    group: ['transform'],
    version: 1,
    description: 'Hashes a value or creates a UUID',
    defaults: { name: 'Crypto', color: '#877C8B', icon: 'fa-solid-lock' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'hash',
        options: [
          { name: 'Hash', value: 'hash' },
          { name: 'HMAC', value: 'hmac' },
          { name: 'UUID', value: 'uuid' },
        ],
      },
      {
        displayName: 'Algorithm',
        name: 'algorithm',
        type: 'options',
        default: 'sha256',
        options: [
          { name: 'MD5', value: 'md5' },
          { name: 'SHA1', value: 'sha1' },
          { name: 'SHA256', value: 'sha256' },
          { name: 'SHA512', value: 'sha512' },
        ],
      },
      {
        displayName: 'Field',
        name: 'field',
        type: 'string',
        default: '',
        description: 'Dotted path of the field to hash, empty hashes the whole item',
      },
      {
        displayName: 'Secret',
        name: 'secret',
        type: 'string',
        default: '',
        description: 'Key used by the HMAC operation',
      },
    ],
  },

  async execute() {
    const operation = String(this.getNodeParameter('operation', 'hash'));
    const algorithm = String(this.getNodeParameter('algorithm', 'sha256'));
    const field = String(this.getNodeParameter('field', ''));
    const secret = String(this.getNodeParameter('secret', ''));

    if (operation === 'uuid') {
      return [[{ json: { uuid: randomUUID() } }]];
    }

    const items = inputItems.call(this);
    const json = items[0]?.json ?? {};
    const value = field ? deepGet(json, field) : json;
    const payload = typeof value === 'string' ? value : JSON.stringify(value ?? null);

    const digest =
      operation === 'hmac'
        ? createHmac(algorithm, secret).update(payload).digest('hex')
        : createHash(algorithm).update(payload).digest('hex');

    return [[{ json: { hash: digest } }]];
  },
};

/* ------------------------------------------------------------------ */
/* Compress                                                            */
/* ------------------------------------------------------------------ */

export const compress: INodeType = {
  description: {
    displayName: 'Compress',
    name: 'autoloop.compress',
    group: ['transform'],
    version: 1,
    description: 'Compresses or decompresses the item data',
    defaults: { name: 'Compress', color: '#13B8AB', icon: 'fa-solid-file-zipper' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'gzip',
        options: [
          { name: 'Gzip', value: 'gzip' },
          { name: 'Gunzip', value: 'gunzip' },
          { name: 'Deflate', value: 'deflate' },
          { name: 'Inflate', value: 'inflate' },
        ],
      },
      {
        displayName: 'Field',
        name: 'field',
        type: 'string',
        default: '',
        description: 'Dotted path of the field to compress, empty uses the whole item',
      },
    ],
  },

  async execute() {
    const operation = String(this.getNodeParameter('operation', 'gzip'));
    const field = String(this.getNodeParameter('field', ''));
    const items = inputItems.call(this);
    const json = items[0]?.json ?? {};
    const value = field ? deepGet(json, field) : json;

    if (operation === 'gunzip' || operation === 'inflate') {
      const encoded = typeof value === 'string' ? value : JSON.stringify(value ?? null);
      const buffer = Buffer.from(encoded, 'base64');
      const decompressed =
        operation === 'gunzip' ? await gunzipAsync(buffer) : await inflateAsync(buffer);
      const text = decompressed.toString('utf8');
      return [[{ json: { decompressed: parseMaybeJson(text) } }]];
    }

    const payload = JSON.stringify(value ?? null);
    const buffer = Buffer.from(payload, 'utf8');
    const compressed = operation === 'deflate' ? await deflateAsync(buffer) : await gzipAsync(buffer);
    return [[{ json: { compressed: compressed.toString('base64') } }]];
  },
};

function parseMaybeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/* ------------------------------------------------------------------ */
/* JSON                                                                */
/* ------------------------------------------------------------------ */

export const json: INodeType = {
  description: {
    displayName: 'JSON',
    name: 'autoloop.json',
    group: ['transform'],
    version: 1,
    description: 'Parses or stringifies the item data',
    defaults: { name: 'JSON', color: '#8B8B8B', icon: 'fa-solid-brackets-curly' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        default: 'parse',
        options: [
          { name: 'Parse', value: 'parse' },
          { name: 'Stringify', value: 'stringify' },
        ],
      },
      {
        displayName: 'Field',
        name: 'field',
        type: 'string',
        default: '',
        description: 'Dotted path of the field to convert, empty uses the whole item',
      },
    ],
  },

  async execute() {
    const operation = String(this.getNodeParameter('operation', 'parse'));
    const field = String(this.getNodeParameter('field', ''));
    const items = inputItems.call(this);

    const result = items.map((item) => {
      const json = item.json ?? {};
      const value = field ? deepGet(json, field) : json;

      if (operation === 'stringify') {
        const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
        return { json: { data: text } };
      }

      if (typeof value === 'string') {
        try {
          return { json: { data: JSON.parse(value) } };
        } catch {
          return { json: { data: value } };
        }
      }

      const single = Object.values(value ?? {});
      if (single.length === 1 && typeof single[0] === 'string') {
        try {
          return { json: { data: JSON.parse(single[0] as string) } };
        } catch {
          return { json: { data: single[0] } };
        }
      }

      return { json: { data: value } };
    });

    return [result];
  },
};

/* ------------------------------------------------------------------ */
/* Wait                                                                */
/* ------------------------------------------------------------------ */

export const wait: INodeType = {
  description: {
    displayName: 'Wait',
    name: 'autoloop.wait',
    group: ['transform'],
    version: 1,
    description: 'Waits before passing the items on',
    defaults: { name: 'Wait', color: '#909195', icon: 'fa-solid-hourglass-half' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Amount',
        name: 'amount',
        type: 'number',
        default: 1,
        description: 'Time to wait, capped at 300000 milliseconds',
      },
      {
        displayName: 'Unit',
        name: 'unit',
        type: 'options',
        default: 'seconds',
        options: [
          { name: 'Seconds', value: 'seconds' },
          { name: 'Milliseconds', value: 'milliseconds' },
          { name: 'Minutes', value: 'minutes' },
        ],
      },
    ],
  },

  async execute() {
    const amount = Number(this.getNodeParameter('amount', 1)) || 0;
    const unit = String(this.getNodeParameter('unit', 'seconds'));

    const factor = unit === 'milliseconds' ? 1 : unit === 'minutes' ? 60000 : 1000;
    const ms = Math.min(Math.max(0, amount * factor), 300000);
    if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));

    return [inputItems.call(this)];
  },
};
