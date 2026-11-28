import vm from 'node:vm';

/**
 * n8n-compatible expression evaluation.
 *
 * Supported syntax:
 *   {{ $json.field }}                     current item json
 *   {{ $json["field-with-dash"] }}       bracket access
 *   {{ $('Node Name').item.json.field }}  item-linked access to another node
 *   {{ $('Node Name').first().json.x }}   first item of another node
 *   {{ $('Node Name').all() }}            all items of another node
 *   {{ $node["Node Name"].json.x }}       legacy access
 *   {{ $now }}  {{ $today }}              date helpers
 *   {{ $execution.id }}                   execution metadata
 *   {{ $workflow.name }}                  workflow metadata
 *   {{ $itemIndex }}                      index of the current item
 */

export interface ExpressionContext {
  /** Current item being processed. */
  json: Record<string, any>;
  /** Output of previously executed nodes: nodeName -> output branches -> items */
  nodeOutputs: Record<string, any[][]>;
  execution: { id: string; mode: string; startedAt: string };
  workflow: { id?: string; name?: string; active?: boolean };
  itemIndex: number;
  now: Date;
}

const EXPRESSION_RE = /\{\{([\s\S]*?)\}\}/g;

class MissingValue {
  constructor(public readonly path: string) {}
  toString() {
    return `[missing:${this.path}]`;
  }
  toJSON() {
    return null;
  }
}

function resolvePath(root: any, segments: string[]): any {
  let current = root;
  for (const rawSegment of segments) {
    const segment = rawSegment.trim();
    if (current === null || current === undefined) return undefined;
    if (segment === '') continue;
    if (current instanceof Map) {
      current = current.get(segment);
      continue;
    }
    current = current[segment];
  }
  return current;
}

/** Turns `a.b["c-d"].e` into ['a','b','c-d','e'] */
function parsePath(expr: string): string[] {
  const segments: string[] = [];
  let buffer = '';
  let i = 0;
  while (i < expr.length) {
    const char = expr[i]!;
    if (char === '.') {
      if (buffer) segments.push(buffer);
      buffer = '';
      i++;
      continue;
    }
    if (char === '[') {
      if (buffer) segments.push(buffer);
      buffer = '';
      const close = expr.indexOf(']', i);
      if (close === -1) {
        buffer += char;
        i++;
        continue;
      }
      const inner = expr.slice(i + 1, close).trim();
      if (
        (inner.startsWith('"') && inner.endsWith('"')) ||
        (inner.startsWith("'") && inner.endsWith("'"))
      ) {
        segments.push(inner.slice(1, -1));
      } else {
        segments.push(inner);
      }
      i = close + 1;
      continue;
    }
    buffer += char;
    i++;
  }
  if (buffer) segments.push(buffer);
  return segments;
}

function toIsoDate(date: Date): string {
  return date.toISOString();
}

/** `$('Node').first()` / `.last()` / `.item` / `.all()` accessor */
function makeNodeAccessor(context: ExpressionContext) {
  return function $nodeAccessor(nodeName: string) {
    const branches = context.nodeOutputs[nodeName];
    const items: any[] = [];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        if (Array.isArray(branch)) items.push(...branch);
      }
    }
    const accessor = {
      get all() {
        return items.map((item) => item?.json ?? item);
      },
      get first() {
        const item = items[0];
        return {
          get json() {
            return item?.json ?? {};
          },
          get binary() {
            return item?.binary ?? {};
          },
          get item() {
            return item;
          },
        };
      },
      get last() {
        const item = items[items.length - 1];
        return {
          get json() {
            return item?.json ?? {};
          },
          get binary() {
            return item?.binary ?? {};
          },
          get item() {
            return item;
          },
        };
      },
      get item() {
        const item = items[context.itemIndex];
        return {
          get json() {
            return item?.json ?? {};
          },
          get binary() {
            return item?.binary ?? {};
          },
          get item() {
            return item;
          },
        };
      },
    };
    return accessor;
  };
}

function buildSandbox(context: ExpressionContext) {
  const jsonProxy = new Proxy(context.json ?? {}, {
    get(target, prop) {
      if (prop === Symbol.toPrimitive) return () => JSON.stringify(target);
      const value = (target as any)[prop as string];
      return value === undefined ? new MissingValue(String(prop)) : value;
    },
  });

  const $ = makeNodeAccessor(context);
  const $node = new Proxy(
    {},
    {
      get(_t, prop) {
        if (typeof prop !== 'string') return undefined;
        const branches = context.nodeOutputs[prop];
        const items: any[] = [];
        if (Array.isArray(branches)) {
          for (const branch of branches) if (Array.isArray(branch)) items.push(...branch);
        }
        return {
          get json() {
            return items[0]?.json ?? {};
          },
          get binary() {
            return items[0]?.binary ?? {};
          },
        };
      },
    },
  );

  const now = context.now;
  return {
    $json: jsonProxy,
    $,
    $node,
    $now: now,
    $today: new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    $execution: context.execution,
    $workflow: context.workflow,
    $itemIndex: context.itemIndex,
    $runIndex: 0,
    $input: { json: context.json ?? {} },
    Math,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    isNaN,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent,
  };
}

/**
 * Evaluates a single `{{ ... }}` body and returns the raw value.
 */
export function evaluateExpressionBody(body: string, context: ExpressionContext): any {
  const trimmed = body.trim();
  if (trimmed === '') return '';

  // $('Node Name')['field'] style — handled through the sandbox `$` function.
  const sandbox = buildSandbox(context);
  const script = new vm.Script(`"use strict"; return (${transformExpression(trimmed)});`, {
    filename: 'autoloop-expression',
  });
  const vmContext = vm.createContext(sandbox, { name: 'autoloop-expression' });
  return script.runInContext(vmContext, { timeout: 2000 });
}

/**
 * Rewrites a few n8n-isms into plain JS so that the expression can run
 * inside a bare `vm` context without any host globals leaking in.
 */
function transformExpression(expr: string): string {
  return expr
    // $('Node Name') -> $("Node Name")
    .replace(/\$(\()\s*(['"])((?:\\.|(?!\1).)*)\1\s*\)/g, (_m, _p, q, name) => `$(${q}${name}${q})`)
    // $now -> ISO string helper is provided as a Date already
    .replace(/\$now\b/g, '$now');
}

/**
 * Resolves any `{{ }}` expression inside a parameter value.
 *
 * - A string that is exactly one expression returns the raw value (so numbers
 *   and objects keep their type).
 * - A string with surrounding text interpolates the result.
 */
export function resolveValue(value: any, context: ExpressionContext): any {
  if (typeof value === 'string') {
    return resolveString(value, context);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => resolveValue(entry, context));
  }
  if (value && typeof value === 'object') {
    const output: Record<string, any> = {};
    for (const [key, entry] of Object.entries(value)) {
      output[key] = resolveValue(entry, context);
    }
    return output;
  }
  return value;
}

function resolveString(value: string, context: ExpressionContext): any {
  let source = value;
  // n8n allows a leading `=` to mark an expression-only parameter
  if (source.startsWith('=') && source.includes('{{')) {
    source = source.slice(1);
  }

  const matches = [...source.matchAll(EXPRESSION_RE)];
  if (matches.length === 0) return value;

  const isWholeString =
    matches.length === 1 &&
    matches[0]!.index === 0 &&
    matches[0]![0].length === source.length;

  if (isWholeString) {
    const result = evaluateExpressionBody(matches[0]![1]!, context);
    return result instanceof MissingValue ? undefined : result;
  }

  return source.replace(EXPRESSION_RE, (_full, body: string) => {
    try {
      const result = evaluateExpressionBody(body, context);
      if (result === undefined || result === null) return '';
      if (typeof result === 'object') return JSON.stringify(result);
      return String(result);
    } catch (error) {
      return `[expression error: ${(error as Error).message}]`;
    }
  });
}

/**
 * Evaluates a boolean expression. Handles plain booleans, numbers and
 * strings containing `{{ }}`.
 */
export function evaluateBoolean(value: any, context: ExpressionContext): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const resolved = resolveString(value, context);
    if (typeof resolved === 'boolean') return resolved;
    if (typeof resolved === 'number') return resolved !== 0;
    if (resolved === undefined) return false;
    const text = String(resolved).trim().toLowerCase();
    return text === 'true' || text === '1' || text === 'yes';
  }
  return Boolean(value);
}

/** Extracts the item referenced by a paired item or falls back to the index. */
export function itemJson(data: any, index = 0): Record<string, any> {
  const item = Array.isArray(data) ? data[index] : data;
  return (item?.json ?? {}) as Record<string, any>;
}

export { toIsoDate, resolvePath, parsePath };
