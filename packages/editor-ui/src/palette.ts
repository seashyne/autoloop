import { icon } from './icons.js';
import { groupGlyph, nodeGlyph } from './nodeicons.js';
import type { NodePlacer } from './canvas.js';
import type { Store } from './state.js';
import type { NodeDescriptor } from './types.js';
import { el } from './ui.js';

interface PaletteGroup {
  label: string;
  items: NodeDescriptor[];
}

/**
 * Left-hand node palette: descriptors grouped by `group`, filtered by search.
 */
export class Palette {
  private list: HTMLElement;
  private search: HTMLInputElement;

  constructor(private store: Store, private root: HTMLElement, private placer: NodePlacer) {
    this.root.classList.add('palette');

    const header = el('div', 'panel-header');
    header.appendChild(el('span', 'panel-title', 'Nodes'));
    this.root.appendChild(header);

    const searchWrap = el('div', 'palette-search');
    this.search = el('input', 'palette-search-input');
    this.search.type = 'search';
    this.search.placeholder = 'Search nodes…';
    this.search.setAttribute('aria-label', 'Search nodes');
    this.search.addEventListener('input', () => this.render());
    const searchIcon = el('span', 'palette-search-icon');
    searchIcon.appendChild(icon('search'));
    searchWrap.append(searchIcon, this.search);
    this.root.appendChild(searchWrap);

    this.list = el('div', 'palette-list');
    this.root.appendChild(this.list);

    this.store.on('descriptors', () => this.render());
    this.render();
  }

  private groupLabel(descriptor: NodeDescriptor): string {
    if (descriptor.group && descriptor.group.length > 0) return descriptor.group[0];
    return 'other';
  }

  render(): void {
    this.list.innerHTML = '';
    const query = this.search.value.trim().toLowerCase();
    const descriptors = Array.from(this.store.descriptors.values()).filter((descriptor) => {
      if (!query) return true;
      return (
        descriptor.name.toLowerCase().includes(query) ||
        descriptor.displayName.toLowerCase().includes(query) ||
        (descriptor.description ?? '').toLowerCase().includes(query)
      );
    });

    if (descriptors.length === 0) {
      const empty = el('div', 'palette-empty');
      empty.appendChild(el('div', 'palette-empty-title', query ? 'No matching nodes' : 'No node types available'));
      empty.appendChild(
        el(
          'div',
          'palette-empty-text',
          query ? 'Try a different search term.' : 'The server did not return any node descriptors.',
        ),
      );
      this.list.appendChild(empty);
      return;
    }

    const groups = new Map<string, PaletteGroup>();
    for (const descriptor of descriptors) {
      const label = this.groupLabel(descriptor);
      const group = groups.get(label) ?? { label, items: [] };
      group.items.push(descriptor);
      groups.set(label, group);
    }

    for (const group of Array.from(groups.values()).sort((a, b) => a.label.localeCompare(b.label))) {
      const section = el('div', 'palette-group');
      const title = el('div', 'palette-group-title');
      title.appendChild(el('span', 'palette-group-glyph', groupGlyph(group.label)));
      title.appendChild(el('span', undefined, group.label));
      section.appendChild(title);
      for (const descriptor of group.items) {
        section.appendChild(this.renderItem(descriptor));
      }
      this.list.appendChild(section);
    }
  }

  private renderItem(descriptor: NodeDescriptor): HTMLElement {
    const item = el('div', 'palette-item');
    item.draggable = true;
    item.title = descriptor.description || descriptor.displayName;
    item.dataset.nodeType = descriptor.name;

    const icon = el('span', 'palette-item-icon', nodeGlyph(descriptor.defaults.icon));
    icon.style.setProperty('--node-color', descriptor.defaults.color ?? '#4a4f5a');
    const label = el('span', 'palette-item-label', descriptor.displayName);
    item.append(icon, label);

    item.addEventListener('click', () => this.placer.addNode(descriptor.name));
    item.addEventListener('dragstart', (event) => {
      event.dataTransfer?.setData('application/x-autoloop-node', descriptor.name);
      event.dataTransfer?.setData('text/plain', descriptor.name);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
    });
    return item;
  }
}
