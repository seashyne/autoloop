import type { INodeType } from '../types.js';
import { NodeRegistry } from './registry.js';
import { code } from './code.js';
import { httpRequest } from './httpRequest.js';
import { merge, ifNode, noOp, set, switchNode } from './data.js';
import { triggerNodes } from './triggers.js';

export * from './code.js';
export * from './data.js';
export * from './helpers.js';
export * from './httpRequest.js';
export * from './registry.js';
export * from './triggers.js';

/** Every node type that ships with autoloop. */
export const builtInNodes: INodeType[] = [
  ...triggerNodes,
  httpRequest,
  code,
  set,
  ifNode,
  switchNode,
  merge,
  noOp,
];

/** A registry preloaded with the built-in node types. */
export function createDefaultRegistry(): NodeRegistry {
  return new NodeRegistry().registerAll(builtInNodes);
}
