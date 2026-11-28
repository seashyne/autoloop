import type { INodeType, INodeTypeDescription, NodeTypeRegistry } from '../types.js';

/**
 * Registry of available node types. Nodes are looked up by their
 * `description.name` (e.g. `autoloop.httpRequest`).
 */
export class NodeRegistry implements NodeTypeRegistry {
  private readonly nodes = new Map<string, INodeType>();

  register(node: INodeType): this {
    this.nodes.set(node.description.name, node);
    return this;
  }

  registerAll(nodes: INodeType[]): this {
    for (const node of nodes) this.register(node);
    return this;
  }

  get(type: string, _typeVersion?: number): INodeType | undefined {
    return this.nodes.get(type);
  }

  list(): INodeType[] {
    return [...this.nodes.values()];
  }

  /** Only the public descriptors — what the editor UI needs to build the palette. */
  describe(): INodeTypeDescription[] {
    return this.list().map((node) => node.description);
  }
}
