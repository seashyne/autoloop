import type { INodeExecutionData, IExecuteFunctions } from '../types.js';

/** Returns all items of the first input as flat item list. */
export function inputItems(this: IExecuteFunctions): INodeExecutionData[] {
  const data = this.getInputData();
  return data[0] ?? [];
}

/** Returns every item across every input, preserving order. */
export function allInputItems(this: IExecuteFunctions): INodeExecutionData[] {
  const data = this.getInputData();
  const items: INodeExecutionData[] = [];
  for (const branch of data) items.push(...branch);
  return items;
}

export function itemsToJson(items: INodeExecutionData[]): Record<string, any>[] {
  return items.map((item) => item.json ?? {});
}

export function toNumber(value: any): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function isEmpty(value: any): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

/**
 * Normalizes a `json` type parameter.
 *
 * Editors store JSON parameters either as an object or as a string of JSON,
 * so every consumer has to cope with both.
 */
export function asJsonObject(value: any): Record<string, any> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/** Normalizes a `json` type parameter holding a list. */
export function asJsonArray(value: any): any[] {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(value) ? value : [];
}

/** Reads a dotted path from an object, e.g. `user.name`. */
export function deepGet(source: any, path: string): any {
  if (!path) return source;
  let current = source;
  for (const segment of path.split('.')) {
    if (current === null || current === undefined) return undefined;
    current = current[segment];
  }
  return current;
}

export type CompareOperator =
  | 'equals'
  | 'notEquals'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'endsWith'
  | 'regex'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'exists'
  | 'notExists'
  | 'empty'
  | 'notEmpty'
  | 'true'
  | 'false';

/** Evaluates a single comparison between a left and right value. */
export function compare(left: any, operator: CompareOperator, right: any): boolean {
  switch (operator) {
    case 'equals':
      return looseEquals(left, right);
    case 'notEquals':
      return !looseEquals(left, right);
    case 'contains':
      if (Array.isArray(left)) return left.some((entry) => looseEquals(entry, right));
      return String(left ?? '').includes(String(right ?? ''));
    case 'notContains':
      if (Array.isArray(left)) return !left.some((entry) => looseEquals(entry, right));
      return !String(left ?? '').includes(String(right ?? ''));
    case 'startsWith':
      return String(left ?? '').startsWith(String(right ?? ''));
    case 'endsWith':
      return String(left ?? '').endsWith(String(right ?? ''));
    case 'regex':
      try {
        return new RegExp(String(right)).test(String(left ?? ''));
      } catch {
        return false;
      }
    case 'gt':
      return toNumber(left) > toNumber(right);
    case 'gte':
      return toNumber(left) >= toNumber(right);
    case 'lt':
      return toNumber(left) < toNumber(right);
    case 'lte':
      return toNumber(left) <= toNumber(right);
    case 'exists':
      return left !== undefined && left !== null;
    case 'notExists':
      return left === undefined || left === null;
    case 'empty':
      return isEmpty(left);
    case 'notEmpty':
      return !isEmpty(left);
    case 'true':
      return left === true || String(left).toLowerCase() === 'true';
    case 'false':
      return left === false || String(left).toLowerCase() === 'false';
    default:
      return false;
  }
}

function looseEquals(left: any, right: any): boolean {
  if (left === right) return true;
  if (left === null || left === undefined || right === null || right === undefined) return false;
  if (typeof left === 'object' || typeof right === 'object') {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  return String(left) === String(right);
}
