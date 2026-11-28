import { nodeGlyph } from './nodeicons.js';
import { connectNodes, disconnect, removeNode, renameNode, uniqueNodeName } from './state.js';
import type { Store } from './state.js';
import type { NodeDescriptor, WorkflowNode } from './types.js';
import { el, toast } from './ui.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MIN_SCALE = 0.25;
const MAX_SCALE = 2;
const DRAG_THRESHOLD = 4;

interface Point {
  x: number;
  y: number;
}

function bezier(from: Point, to: Point): string {
  const distance = Math.abs(to.x - from.x);
  const bend = Math.max(40, distance * 0.5);
  const direction = to.x >= from.x ? 1 : -1;
  const c1 = { x: from.x + bend * direction, y: from.y };
  const c2 = { x: to.x - bend * direction, y: to.y };
  return `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`;
}

/** Where a new node should be placed when dropped/clicked. */
export interface NodePlacer {
  addNode(type: string, worldPosition?: Point): void;
  viewportCenter(): Point;
}

export class CanvasView implements NodePlacer {
  private viewport: HTMLElement;
  private world: HTMLElement;
  private edges: SVGSVGElement;
  private emptyState: HTMLElement;
  private nodeEls = new Map<string, HTMLElement>();
  private scale = 1;
  private tx = 0;
  private ty = 0;
  private idCounter = 0;
  private emptyAction: { label: string; onClick: () => void } | null = null;

  constructor(private store: Store, private root: HTMLElement) {
    this.root.classList.add('canvas');

    this.viewport = el('div', 'canvas-viewport');
    this.world = el('div', 'canvas-world');
    this.edges = document.createElementNS(SVG_NS, 'svg');
    this.edges.setAttribute('class', 'canvas-edges');
    this.world.appendChild(this.edges);
    this.viewport.appendChild(this.world);

    this.emptyState = el('div', 'canvas-empty');
    this.viewport.appendChild(this.emptyState);

    this.root.appendChild(this.viewport);
    this.root.appendChild(this.buildControls());

    this.viewport.addEventListener('mousedown', (event) => this.onBackgroundMouseDown(event));
    this.viewport.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    this.viewport.addEventListener('dragover', (event) => {
      event.preventDefault();
      event.dataTransfer?.setData('text/plain', 'autoloop-node');
      this.viewport.classList.add('drop-target');
    });
    this.viewport.addEventListener('dragleave', () => this.viewport.classList.remove('drop-target'));
    this.viewport.addEventListener('drop', (event) => this.onDrop(event));

    document.addEventListener('keydown', (event) => this.onKeyDown(event));

    this.store.on('workflow', () => this.render());
    this.store.on('nodes', () => this.render());
    this.store.on('selection', () => this.renderSelection());
    this.store.on('descriptors', () => this.render());

    this.applyTransform();
    this.render();
  }

  /* ---------------------------------------------------------------- */
  /* Rendering                                                         */
  /* ---------------------------------------------------------------- */

  render(): void {
    const workflow = this.store.workflow;
    const seen = new Set<string>();

    if (workflow) {
      for (const node of workflow.nodes) {
        seen.add(node.id);
        let nodeEl = this.nodeEls.get(node.id);
        if (!nodeEl) {
          nodeEl = this.createNodeEl(node);
          this.nodeEls.set(node.id, nodeEl);
          this.world.appendChild(nodeEl);
        }
        this.updateNodeEl(node.id);
      }
    }

    for (const [id, nodeEl] of Array.from(this.nodeEls.entries())) {
      if (!seen.has(id)) {
        nodeEl.remove();
        this.nodeEls.delete(id);
      }
    }

    this.renderEdges();
    this.renderEmptyState();
  }

  private createNodeEl(node: WorkflowNode): HTMLElement {
    const descriptor = this.store.descriptor(node.type);
    const card = el('div', 'node-card');
    card.dataset.nodeId = node.id;

    const head = el('div', 'node-head');
    const icon = el('span', 'node-icon', nodeGlyph(descriptor?.defaults.icon));
    const titles = el('div', 'node-titles');
    const display = el('div', 'node-display', descriptor?.displayName ?? 'Unknown node');
    const nameEl = el('div', 'node-name', node.name);
    nameEl.title = 'Double click to rename';
    titles.append(display, nameEl);
    head.append(icon, titles);

    const body = el('div', 'node-body');
    card.append(head, body);

    if (descriptor?.trigger) {
      head.appendChild(el('span', 'node-badge', 'trigger'));
    }

    const remove = el('button', 'node-remove', '×');
    remove.type = 'button';
    remove.title = `Delete ${node.name}`;
    remove.addEventListener('mousedown', (event) => event.stopPropagation());
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      this.deleteNode(node.id);
    });
    card.appendChild(remove);

    const inputCount = descriptor ? (descriptor.trigger ? 0 : Math.max(1, descriptor.inputs.length)) : 1;
    const outputCount = descriptor ? Math.max(1, descriptor.outputs.length) : 1;

    for (let index = 0; index < inputCount; index += 1) {
      const port = el('div', 'node-port node-port-in');
      port.dataset.index = String(index);
      port.style.top = `calc(50% + ${(index - (inputCount - 1) / 2) * 22}px)`;
      card.appendChild(port);
    }
    for (let index = 0; index < outputCount; index += 1) {
      const port = el('div', 'node-port node-port-out');
      port.dataset.index = String(index);
      port.style.top = `calc(50% + ${(index - (outputCount - 1) / 2) * 22}px)`;
      card.appendChild(port);
    }

    card.addEventListener('mousedown', (event) => this.onNodeMouseDown(event, node.id));
    card.addEventListener('click', (event) => {
      event.stopPropagation();
      this.store.select(node.id);
    });
    nameEl.addEventListener('dblclick', (event) => {
      event.stopPropagation();
      this.beginInlineRename(node.id, nameEl);
    });

    return card;
  }

  private updateNodeEl(nodeId: string): void {
    const node = this.store.findNode(nodeId);
    const card = this.nodeEls.get(nodeId);
    if (!node || !card) return;
    const descriptor = this.store.descriptor(node.type);
    card.style.left = `${node.position[0]}px`;
    card.style.top = `${node.position[1]}px`;
    card.classList.toggle('is-unknown', !descriptor);
    card.classList.toggle('is-disabled', node.disabled === true);

    const nameEl = card.querySelector<HTMLElement>('.node-name');
    if (nameEl && nameEl.textContent !== node.name) nameEl.textContent = node.name;

    card.style.setProperty('--node-color', descriptor?.defaults.color ?? '#4a4f5a');

    const body = card.querySelector<HTMLElement>('.node-body');
    if (body) this.renderParameterChips(body, node);

    const status = this.store.nodeStatus.get(node.name);
    card.classList.toggle('status-running', status?.status === 'running');
    card.classList.toggle('status-success', status?.status === 'success');
    card.classList.toggle('status-error', status?.status === 'error');
  }

  /** Shows the most relevant parameters as small chips instead of a raw dump. */
  private renderParameterChips(container: HTMLElement, node: WorkflowNode): void {
    container.innerHTML = '';
    const entries = Object.entries(node.parameters).filter(
      ([, value]) => value !== undefined && value !== null && value !== '',
    );
    if (entries.length === 0) return;

    const ranked = entries
      .map(([key, value]) => ({ key, value, weight: this.parameterWeight(key) }))
      .sort((a, b) => b.weight - a.weight);

    for (const entry of ranked.slice(0, 3)) {
      const chip = el('span', 'node-chip');
      chip.appendChild(el('b', undefined, entry.key));
      chip.appendChild(document.createTextNode(this.parameterText(entry.value)));
      chip.title = `${entry.key}: ${this.parameterText(entry.value)}`;
      container.appendChild(chip);
    }
  }

  /** Parameters that describe *what* the node does come first. */
  private parameterWeight(key: string): number {
    const important = ['url', 'method', 'code', 'runtime', 'value', 'name', 'path', 'rule'];
    return important.includes(key) ? 2 : 1;
  }

  private parameterText(value: any): string {
    let text: string;
    if (typeof value === 'string') text = value;
    else if (typeof value === 'number' || typeof value === 'boolean') text = String(value);
    else text = JSON.stringify(value) ?? '';
    text = text.replace(/\s+/g, ' ').trim();
    if (text.length > 20) text = `${text.slice(0, 19)}…`;
    return text;
  }

  private renderEdges(): void {
    while (this.edges.firstChild) this.edges.removeChild(this.edges.firstChild);
    const workflow = this.store.workflow;
    if (!workflow) return;

    for (const [sourceName, map] of Object.entries(workflow.connections)) {
      const source = workflow.nodes.find((node) => node.name === sourceName);
      if (!source) continue;
      const outputs = map.main ?? [];
      outputs.forEach((targets, outputIndex) => {
        for (const target of targets) {
          const targetNode = workflow.nodes.find((node) => node.name === target.node);
          if (!targetNode) continue;
          const from = this.portPosition(source.id, 'out', outputIndex);
          const to = this.portPosition(targetNode.id, 'in', 0);
          if (!from || !to) continue;
          const d = bezier(from, to);
          const path = document.createElementNS(SVG_NS, 'path');
          path.setAttribute('d', d);
          path.setAttribute('class', 'edge');
          path.dataset.source = sourceName;
          path.dataset.target = target.node;

          const hit = document.createElementNS(SVG_NS, 'path');
          hit.setAttribute('d', d);
          hit.setAttribute('class', 'edge-hit');
          hit.addEventListener('mousedown', (event) => event.stopPropagation());
          hit.addEventListener('click', (event) => {
            event.stopPropagation();
            this.deleteConnection(sourceName, outputIndex, target.node);
          });

          this.edges.append(path, hit);
        }
      });
    }
  }

  private renderEmptyState(): void {
    this.emptyState.innerHTML = '';
    const workflow = this.store.workflow;
    if (!workflow) {
      this.emptyState.appendChild(el('div', 'canvas-empty-title', 'No workflow selected'));
      this.emptyState.appendChild(el('div', 'canvas-empty-text', 'Pick a workflow in the top bar or create a new one.'));
      this.appendEmptyAction();
      this.emptyState.hidden = false;
      return;
    }
    if (workflow.nodes.length === 0) {
      this.emptyState.appendChild(el('div', 'canvas-empty-title', 'This workflow is empty'));
      this.emptyState.appendChild(el('div', 'canvas-empty-text', 'Drag a node from the palette onto the canvas.'));
      this.appendEmptyAction();
      this.emptyState.hidden = false;
      return;
    }
    this.emptyState.hidden = true;
  }

  private appendEmptyAction(): void {
    if (!this.emptyAction) return;
    const button = el('button', 'btn btn-primary', this.emptyAction.label);
    button.type = 'button';
    button.addEventListener('click', () => this.emptyAction?.onClick());
    this.emptyState.appendChild(button);
  }

  /** Show a call-to-action button inside the canvas empty state. */
  setEmptyAction(label: string | null, onClick?: () => void): void {
    this.emptyAction = label && onClick ? { label, onClick } : null;
    this.renderEmptyState();
  }

  private renderSelection(): void {
    for (const [id, card] of this.nodeEls.entries()) {
      card.classList.toggle('is-selected', id === this.store.selectedNodeId);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Geometry                                                          */
  /* ---------------------------------------------------------------- */

  private applyTransform(): void {
    this.world.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})`;
  }

  private screenToWorld(clientX: number, clientY: number): Point {
    const rect = this.viewport.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.tx) / this.scale,
      y: (clientY - rect.top - this.ty) / this.scale,
    };
  }

  private portPosition(nodeId: string, kind: 'in' | 'out', index: number): Point | null {
    const node = this.store.findNode(nodeId);
    const card = this.nodeEls.get(nodeId);
    if (!node || !card) return null;
    const selector = kind === 'in' ? `.node-port-in[data-index="${index}"]` : `.node-port-out[data-index="${index}"]`;
    const port = card.querySelector<HTMLElement>(selector);
    if (!port) return null;
    const portRect = port.getBoundingClientRect();
    const viewportRect = this.viewport.getBoundingClientRect();
    return {
      x: (portRect.left + portRect.width / 2 - viewportRect.left - this.tx) / this.scale,
      y: (portRect.top + portRect.height / 2 - viewportRect.top - this.ty) / this.scale,
    };
  }

  viewportCenter(): Point {
    const rect = this.viewport.getBoundingClientRect();
    return this.screenToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  /* ---------------------------------------------------------------- */
  /* Interaction                                                       */
  /* ---------------------------------------------------------------- */

  private onBackgroundMouseDown(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('.node-card') || target?.closest('.canvas-controls')) return;
    event.preventDefault();
    this.store.select(null);

    const startX = event.clientX;
    const startY = event.clientY;
    const originTx = this.tx;
    const originTy = this.ty;

    const move = (moveEvent: MouseEvent) => {
      this.tx = originTx + (moveEvent.clientX - startX);
      this.ty = originTy + (moveEvent.clientY - startY);
      this.applyTransform();
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
    this.zoomAt(event.clientX, event.clientY, factor);
  }

  private zoomAt(clientX: number, clientY: number, factor: number): void {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.scale * factor));
    if (next === this.scale) return;
    const rect = this.viewport.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const worldX = (localX - this.tx) / this.scale;
    const worldY = (localY - this.ty) / this.scale;
    this.scale = next;
    this.tx = localX - worldX * this.scale;
    this.ty = localY - worldY * this.scale;
    this.applyTransform();
  }

  private onNodeMouseDown(event: MouseEvent, nodeId: string): void {
    const target = event.target as HTMLElement | null;
    if (target?.classList.contains('node-port')) {
      if (target.classList.contains('node-port-out')) {
        const index = Number(target.dataset.index ?? '0');
        this.beginLink(event, nodeId, index);
      }
      return;
    }
    if (target?.closest('.node-name')) return;

    event.stopPropagation();
    this.store.select(nodeId);

    const node = this.store.findNode(nodeId);
    if (!node) return;

    const start = this.screenToWorld(event.clientX, event.clientY);
    const origin = { x: node.position[0], y: node.position[1] };
    let moved = false;

    const move = (moveEvent: MouseEvent) => {
      const current = this.screenToWorld(moveEvent.clientX, moveEvent.clientY);
      const dx = current.x - start.x;
      const dy = current.y - start.y;
      if (!moved && Math.abs(dx) * this.scale < DRAG_THRESHOLD && Math.abs(dy) * this.scale < DRAG_THRESHOLD) {
        return;
      }
      moved = true;
      node.position[0] = Math.round(origin.x + dx);
      node.position[1] = Math.round(origin.y + dy);
      this.updateNodeEl(nodeId);
      this.renderEdges();
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      if (moved) this.store.commit();
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }

  private beginLink(event: MouseEvent, sourceId: string, outputIndex: number): void {
    event.stopPropagation();
    event.preventDefault();

    const from = this.portPosition(sourceId, 'out', outputIndex);
    if (!from) return;

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', 'edge edge-pending');
    this.edges.appendChild(path);

    const move = (moveEvent: MouseEvent) => {
      const to = this.screenToWorld(moveEvent.clientX, moveEvent.clientY);
      path.setAttribute('d', bezier(from, to));
    };
    const up = (upEvent: MouseEvent) => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      path.remove();

      const element = document.elementFromPoint(upEvent.clientX, upEvent.clientY);
      const port = element?.closest('.node-port-in') ?? null;
      if (!(port instanceof HTMLElement)) return;
      const card = port.closest('.node-card');
      if (!(card instanceof HTMLElement)) return;
      const targetId = card.dataset.nodeId;
      if (!targetId) return;
      this.createConnection(sourceId, outputIndex, targetId);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }

  private createConnection(sourceId: string, outputIndex: number, targetId: string): void {
    const workflow = this.store.workflow;
    const source = this.store.findNode(sourceId);
    const target = this.store.findNode(targetId);
    if (!workflow || !source || !target) return;
    if (source.id === target.id) {
      toast('A node cannot connect to itself.', 'error');
      return;
    }
    if (connectNodes(workflow, source.name, outputIndex, target.name)) {
      this.store.commit();
      toast(`Connected ${source.name} → ${target.name}`, 'success', 3000);
    }
  }

  /** Removes a node and every connection that touches it. */
  private deleteNode(nodeId: string): void {
    const workflow = this.store.workflow;
    if (!workflow) return;
    const node = this.store.findNode(nodeId);
    removeNode(workflow, nodeId);
    if (this.store.selectedNodeId === nodeId) this.store.select(null);
    this.store.commit();
    toast(`Deleted node ${node?.name ?? ''}`.trim(), 'info', 3000);
  }

  private deleteConnection(sourceName: string, outputIndex: number, targetName: string): void {
    const workflow = this.store.workflow;
    if (!workflow) return;
    disconnect(workflow, sourceName, outputIndex, targetName);
    this.store.commit();
    toast(`Removed connection ${sourceName} → ${targetName}`, 'info', 3000);
  }

  private onDrop(event: DragEvent): void {
    event.preventDefault();
    this.viewport.classList.remove('drop-target');
    const type = event.dataTransfer?.getData('application/x-autoloop-node') || event.dataTransfer?.getData('text/plain');
    if (!type || type === 'autoloop-node') return;
    const position = this.screenToWorld(event.clientX, event.clientY);
    this.addNode(type, position);
  }

  private onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    const selectedId = this.store.selectedNodeId;
    if (!selectedId) return;
    const workflow = this.store.workflow;
    if (!workflow) return;
    const node = this.store.findNode(selectedId);
    removeNode(workflow, selectedId);
    this.store.select(null);
    this.store.commit();
    toast(`Deleted node ${node?.name ?? ''}`.trim(), 'info', 3000);
  }

  private beginInlineRename(nodeId: string, nameEl: HTMLElement): void {
    const node = this.store.findNode(nodeId);
    if (!node) return;
    const input = el('input', 'node-name-input');
    input.value = node.name;
    nameEl.replaceWith(input);
    input.focus();
    input.select();

    const commit = () => {
      const workflow = this.store.workflow;
      if (workflow) {
        renameNode(workflow, nodeId, input.value);
        this.store.commit();
      }
    };
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commit();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.render();
      }
      event.stopPropagation();
    });
  }

  /* ---------------------------------------------------------------- */
  /* Node creation                                                     */
  /* ---------------------------------------------------------------- */

  addNode(type: string, worldPosition?: Point): void {
    const workflow = this.store.workflow;
    if (!workflow) {
      toast('Create or open a workflow first.', 'error');
      return;
    }
    const descriptor: NodeDescriptor | undefined = this.store.descriptor(type);
    const position = worldPosition ?? this.viewportCenter();
    this.idCounter += 1;
    const baseName = descriptor?.defaults.name ?? descriptor?.displayName ?? type;
    const node: WorkflowNode = {
      id: `node-${Date.now().toString(36)}-${this.idCounter.toString(36)}`,
      name: uniqueNodeName(workflow, baseName),
      type,
      typeVersion: descriptor?.version ?? 1,
      position: [Math.round(position.x), Math.round(position.y)],
      parameters: {},
    };
    if (descriptor) {
      for (const property of descriptor.properties) {
        if (property.default !== undefined) node.parameters[property.name] = property.default;
        else if (property.defaultValue !== undefined) node.parameters[property.name] = property.defaultValue;
      }
    }
    workflow.nodes.push(node);
    this.store.commit();
    this.store.select(node.id);
  }

  /* ---------------------------------------------------------------- */
  /* Clipboard                                                         */
  /* ---------------------------------------------------------------- */

  /** Copies the selected node into the editor clipboard. */
  copySelection(): boolean {
    const node = this.store.selectedNode();
    if (!node) return false;
    this.store.clipboard = [JSON.parse(JSON.stringify(node)) as WorkflowNode];
    toast(`Copied "${node.name}"`, 'info', 2000);
    return true;
  }

  /** Pastes the clipboard as a copy, slightly offset from the original. */
  pasteClipboard(): boolean {
    const workflow = this.store.workflow;
    if (!workflow || this.store.clipboard.length === 0) return false;

    const created: WorkflowNode[] = [];
    for (const source of this.store.clipboard) {
      this.idCounter += 1;
      const node: WorkflowNode = {
        ...(JSON.parse(JSON.stringify(source)) as WorkflowNode),
        id: `node-${Date.now().toString(36)}-${this.idCounter.toString(36)}`,
        name: uniqueNodeName(workflow, source.name),
        position: [source.position[0] + 40, source.position[1] + 40],
      };
      workflow.nodes.push(node);
      created.push(node);
    }

    this.store.commit();
    const last = created[created.length - 1];
    if (last) this.store.select(last.id);
    toast(`Pasted "${last?.name ?? 'node'}"`, 'success', 2000);
    return true;
  }

  /** Duplicates the selected node in place. */
  duplicateSelection(): boolean {
    const node = this.store.selectedNode();
    if (!node) return false;
    this.store.clipboard = [JSON.parse(JSON.stringify(node)) as WorkflowNode];
    return this.pasteClipboard();
  }

  /* ---------------------------------------------------------------- */
  /* Controls                                                          */
  /* ---------------------------------------------------------------- */

  private buildControls(): HTMLElement {
    const controls = el('div', 'canvas-controls');
    controls.appendChild(this.controlButton('+', 'Zoom in', () => this.zoomBy(1.2)));
    controls.appendChild(this.controlButton('−', 'Zoom out', () => this.zoomBy(1 / 1.2)));
    controls.appendChild(this.controlButton('Fit', 'Fit to view', () => this.fit()));
    const reset = this.controlButton('100%', 'Reset zoom', () => {
      this.scale = 1;
      this.applyTransform();
    });
    reset.classList.add('canvas-control-text');
    controls.appendChild(reset);
    return controls;
  }

  private controlButton(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const button = el('button', 'canvas-control', label);
    button.type = 'button';
    button.title = title;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick();
    });
    return button;
  }

  private zoomBy(factor: number): void {
    const rect = this.viewport.getBoundingClientRect();
    this.zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  }

  private fit(): void {
    const workflow = this.store.workflow;
    if (!workflow || workflow.nodes.length === 0) return;
    const rect = this.viewport.getBoundingClientRect();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of workflow.nodes) {
      minX = Math.min(minX, node.position[0]);
      minY = Math.min(minY, node.position[1]);
      maxX = Math.max(maxX, node.position[0] + 220);
      maxY = Math.max(maxY, node.position[1] + 120);
    }
    const padding = 60;
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min((rect.width - padding * 2) / width, (rect.height - padding * 2) / height)));
    this.scale = scale;
    this.tx = (rect.width - width * scale) / 2 - minX * scale;
    this.ty = (rect.height - height * scale) / 2 - minY * scale;
    this.applyTransform();
  }
}
