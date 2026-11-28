import {
  asJsonArray,
  asJsonObject,
  compare,
  deepGet,
  inputItems,
  toNumber,
  type CompareOperator,
} from './helpers.js';
import type { INodeType } from '../types.js';

/** Set node — writes values onto the incoming items. */
export const set: INodeType = {
  description: {
    displayName: 'Set',
    name: 'autoloop.set',
    group: ['transform'],
    version: 1,
    description: 'Sets values on the incoming items',
    defaults: { name: 'Set', color: '#FF6D5A', icon: 'fa-solid-pen' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Assignments',
        name: 'assignments',
        type: 'json',
        default: '{\n  "name": "value"\n}',
        description: 'Object whose keys are written onto each item',
      },
      {
        displayName: 'Keep Existing Fields',
        name: 'keepExistingFields',
        type: 'boolean',
        default: true,
      },
      {
        displayName: 'Dot Notation',
        name: 'dotNotation',
        type: 'boolean',
        default: true,
        description: 'Write "a.b" as a nested path instead of a flat key',
      },
    ],
  },

  async execute() {
    const assignments = asJsonObject(this.getNodeParameter('assignments', {}));
    const keepExisting = Boolean(this.getNodeParameter('keepExistingFields', true));
    const dotNotation = Boolean(this.getNodeParameter('dotNotation', true));

    const items = inputItems.call(this).map((item) => {
      const json = keepExisting ? { ...(item.json ?? {}) } : {};
      for (const [key, value] of Object.entries(assignments)) {
        if (dotNotation && key.includes('.')) {
          const segments = key.split('.');
          let current = json;
          for (let i = 0; i < segments.length - 1; i++) {
            const segment = segments[i]!;
            const next = current[segment];
            if (typeof next !== 'object' || next === null) current[segment] = {};
            current = current[segment];
          }
          current[segments[segments.length - 1]!] = value;
        } else {
          json[key] = value;
        }
      }
      return { ...item, json };
    });

    return [items];
  },
};

/** If node — routes items to the true or false branch. */
export const ifNode: INodeType = {
  description: {
    displayName: 'IF',
    name: 'autoloop.if',
    group: ['transform'],
    version: 1,
    description: 'Routes items depending on a condition',
    defaults: { name: 'IF', color: '#13B8AB', icon: 'fa-solid-code-branch' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [
      { type: 'main', displayName: 'true' },
      { type: 'main', displayName: 'false' },
    ],
    properties: [
      {
        displayName: 'Conditions',
        name: 'conditions',
        type: 'json',
        default: '{\n  "left": "",\n  "operator": "equals",\n  "right": ""\n}',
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
    const conditions = asJsonObject(this.getNodeParameter('conditions', {}));
    const combinator = String(this.getNodeParameter('combinator', 'and'));

    const items = inputItems.call(this);
    const truthy: any[] = [];
    const falsy: any[] = [];

    for (const item of items) {
      const left = resolveOperand(conditions.left, item.json ?? {});
      const right = resolveOperand(conditions.right, item.json ?? {});
      const operator = String(conditions.operator ?? 'equals');
      const result = compare(left, operator as CompareOperator, right);
      const matched =
        combinator === 'or'
          ? result || evaluateExtra(conditions, item.json ?? {})
          : result && evaluateExtra(conditions, item.json ?? {});
      (matched ? truthy : falsy).push(item);
    }

    return [truthy, falsy];
  },
};

function evaluateExtra(conditions: Record<string, any>, json: Record<string, any>): boolean {
  const extra = conditions.extra as Record<string, any> | undefined;
  if (!extra) return true;
  return compare(
    resolveOperand(extra.left, json),
    String(extra.operator ?? 'equals') as CompareOperator,
    resolveOperand(extra.right, json),
  );
}

function resolveOperand(operand: any, json: Record<string, any>): any {
  if (operand === undefined || operand === null) return operand;
  if (typeof operand === 'object' && typeof operand.value === 'string') {
    const value = operand.value;
    if (value.startsWith('=')) return deepGet(json, value.slice(1).trim());
    return value;
  }
  return operand;
}

/** Switch node — routes items to one of several outputs. */
export const switchNode: INodeType = {
  description: {
    displayName: 'Switch',
    name: 'autoloop.switch',
    group: ['transform'],
    version: 1,
    description: 'Routes items to matching output branches',
    defaults: { name: 'Switch', color: '#877C8B', icon: 'fa-solid-code-branch' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [
      { type: 'main', displayName: 'out1' },
      { type: 'main', displayName: 'out2' },
      { type: 'main', displayName: 'out3' },
    ],
    properties: [
      {
        displayName: 'Rules',
        name: 'rules',
        type: 'json',
        default: '{\n  "rules": [{ "left": "", "operator": "equals", "right": "" }]\n}',
      },
      {
        displayName: 'Fallback Output',
        name: 'fallbackOutput',
        type: 'number',
        default: 3,
        typeOptions: { minValue: 0, maxValue: 10 },
        description: 'Output index used when no rule matches',
      },
    ],
  },

  async execute() {
    const rules = asJsonArray(asJsonObject(this.getNodeParameter('rules', {})).rules);
    const fallbackIndex = Number(this.getNodeParameter('fallbackOutput', 3)) || 0;
    const items = inputItems.call(this);

    const branches: any[][] = [[], [], [], []];
    for (const item of items) {
      let target = fallbackIndex;
      for (let index = 0; index < rules.length; index++) {
        const rule = rules[index];
        const left = resolveOperand(rule.left, item.json ?? {});
        const right = resolveOperand(rule.right, item.json ?? {});
        if (compare(left, String(rule.operator ?? 'equals') as CompareOperator, right)) {
          target = index;
          break;
        }
      }
      branches[target] ??= [];
      branches[target]!.push(item);
    }

    return branches;
  },
};

/** Merge node — combines items coming from several inputs. */
export const merge: INodeType = {
  description: {
    displayName: 'Merge',
    name: 'autoloop.merge',
    group: ['transform'],
    version: 1,
    description: 'Combines the items of several inputs',
    defaults: { name: 'Merge', color: '#6E8AA8', icon: 'fa-solid-code-merge' },
    inputs: [
      { type: 'main', displayName: '' },
      { type: 'main', displayName: '' },
    ],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [
      {
        displayName: 'Mode',
        name: 'mode',
        type: 'options',
        default: 'append',
        options: [
          { name: 'Append', value: 'append' },
          { name: 'Combine by Position', value: 'combine' },
        ],
      },
    ],
  },

  async execute() {
    const mode = String(this.getNodeParameter('mode', 'append'));
    const data = this.getInputData();

    if (mode === 'combine') {
      const length = Math.max(...data.map((branch) => branch.length));
      const combined: any[] = [];
      for (let index = 0; index < length; index++) {
        const merged: Record<string, any> = {};
        for (const branch of data) {
          const item = branch[index];
          if (!item) continue;
          Object.assign(merged, item.json ?? {});
        }
        combined.push({ json: merged });
      }
      return [combined];
    }

    const appended: any[] = [];
    for (const branch of data) appended.push(...branch);
    return [appended];
  },
};

/** No-Op node — passes items through untouched. */
export const noOp: INodeType = {
  description: {
    displayName: 'No Operation',
    name: 'autoloop.noOp',
    group: ['transform'],
    version: 1,
    description: 'Returns the incoming items unchanged',
    defaults: { name: 'No Operation', color: '#8B8B8B', icon: 'fa-solid-minus' },
    inputs: [{ type: 'main', displayName: '' }],
    outputs: [{ type: 'main', displayName: '' }],
    properties: [],
  },

  async execute() {
    return [inputItems.call(this)];
  },
};

/** Item count helper used by the switch/fallback logic. */
export { toNumber };
