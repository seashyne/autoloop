import { api, errorMessage } from './api.js';
import { icon } from './icons.js';
import { renameNode } from './state.js';
import type { Store } from './state.js';
import type { NodeProperty, PluginInfo, RuntimeInfo, WorkflowNode } from './types.js';
import { el, formatJson, toast } from './ui.js';

function valueMatches(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return false;
    return expected.every((item) => actual.includes(item));
  }
  return actual === expected;
}

/**
 * Right-hand parameter panel: renders the selected node's `properties` as a form.
 */
export class Inspector {
  private runtimes: RuntimeInfo[] = [];
  private plugins: PluginInfo[] = [];

  constructor(private store: Store, private root: HTMLElement) {
    this.root.classList.add('inspector');
    this.store.on('selection', () => this.render());
    this.store.on('workflow', () => this.render());
    this.store.on('descriptors', () => this.render());
    this.render();
    void this.loadEnvironment();
  }

  /** Reads what the backend can do — shown while no node is selected. */
  private async loadEnvironment(): Promise<void> {
    try {
      this.runtimes = await api.runtimes();
      this.plugins = await api.plugins();
    } catch {
      /* the panel simply stays empty when the API is unreachable */
    }
    this.render();
  }

  render(): void {
    this.root.innerHTML = '';
    const node = this.store.selectedNode();
    if (!node) {
      this.root.appendChild(this.renderEmptyState());
      return;
    }

    const descriptor = this.store.descriptor(node.type);
    const header = el('div', 'inspector-header');
    const title = el('div', 'inspector-title', descriptor?.displayName ?? 'Unknown node');
    title.style.color = descriptor?.defaults.color ?? '#9aa4b2';
    header.append(title, el('div', 'inspector-type', node.type));

    const runButton = el('button', 'btn btn-sm btn-run-node');
    runButton.type = 'button';
    runButton.title = `Run "${node.name}" and everything after it`;
    runButton.appendChild(icon('play'));
    runButton.appendChild(el('span', undefined, 'Run node'));
    runButton.addEventListener('click', () => void this.runNode(node));
    header.appendChild(runButton);
    this.root.appendChild(header);

    this.root.appendChild(this.renderNameField(node));

    if (!descriptor) {
      const note = el('div', 'inspector-note');
      note.appendChild(el('div', 'inspector-note-title', 'Unknown node type'));
      note.appendChild(
        el(
          'div',
          'inspector-note-text',
          `The server does not know the type "${node.type}". The node is kept as-is and will still be saved with the workflow.`,
        ),
      );
      this.root.appendChild(note);
    }

    if (descriptor?.description) {
      this.root.appendChild(el('div', 'inspector-description', descriptor.description));
    }

    this.root.appendChild(this.renderCommonFields(node));

    for (const property of descriptor?.properties ?? []) {
      if (!this.isVisible(property, node)) continue;
      this.root.appendChild(this.renderField(property, node));
    }
  }

  /** Runs the workflow from the selected node onwards. */
  private async runNode(node: WorkflowNode): Promise<void> {
    const workflow = this.store.workflow;
    if (!workflow?.id) {
      toast('Save the workflow before running a node.', 'error');
      return;
    }
    try {
      const execution = await api.runWorkflow(workflow.id, { mode: 'manual', startNode: node.name });
      this.store.execution = execution;
      this.store.emit('execution');
      if (execution.status === 'error') {
        toast(`"${node.name}" failed: ${execution.error?.message ?? 'unknown error'}`, 'error');
      } else {
        toast(`Ran from "${node.name}"`, 'success');
      }
    } catch (err) {
      toast(`Could not run the node: ${errorMessage(err)}`, 'error');
    }
  }

  /** The panel shown while no node is selected: what to do next and what the host can do. */
  private renderEmptyState(): HTMLElement {
    const workflow = this.store.workflow;
    const empty = el('div', 'inspector-empty');

    const hero = el('div', 'inspector-hero');
    hero.appendChild(el('div', 'inspector-hero-glyph', '⌘'));
    hero.appendChild(el('div', 'inspector-hero-title', 'No node selected'));
    hero.appendChild(
      el('div', 'inspector-hero-text', 'Pick a node on the canvas to edit its parameters.'),
    );
    empty.appendChild(hero);

    if (workflow) {
      const stats = el('div', 'inspector-stats');
      stats.appendChild(this.stat('Nodes', String(workflow.nodes.length)));
      stats.appendChild(this.stat('Connections', String(Object.keys(workflow.connections ?? {}).length)));
      stats.appendChild(this.stat('State', workflow.active ? 'Active' : 'Inactive'));
      empty.appendChild(stats);
    }

    const shortcuts = el('div', 'inspector-card');
    shortcuts.appendChild(el('div', 'inspector-card-title', 'Shortcuts'));
    const list = el('div', 'inspector-shortcuts');
    for (const [keys, action] of [
      ['⌘S', 'Save the workflow'],
      ['⌘↵', 'Run the workflow'],
      ['⌘Z', 'Undo · ⌘⇧Z redo'],
      ['⌘C / ⌘V', 'Copy / paste the selected node'],
      ['Del', 'Delete the selected node'],
      ['drag', 'Move a node / connect ports'],
    ] as const) {
      const row = el('div', 'inspector-shortcut');
      row.appendChild(el('kbd', undefined, keys));
      row.appendChild(el('span', undefined, action));
      list.appendChild(row);
    }
    shortcuts.appendChild(list);
    empty.appendChild(shortcuts);

    if (this.runtimes.length > 0) {
      const card = el('div', 'inspector-card');
      card.appendChild(el('div', 'inspector-card-title', 'Code sandboxes'));
      for (const runtime of this.runtimes) {
        const row = el('div', 'inspector-runtime');
        row.appendChild(el('span', `inspector-dot ${runtime.available ? 'is-on' : 'is-off'}`));
        row.appendChild(el('span', 'inspector-runtime-label', runtime.label));
        row.appendChild(el('span', 'inspector-runtime-state', runtime.available ? 'ready' : 'n/a'));
        card.appendChild(row);
      }
      empty.appendChild(card);
    }

    if (this.plugins.length > 0) {
      const card = el('div', 'inspector-card');
      card.appendChild(el('div', 'inspector-card-title', `Plugins (${this.plugins.length})`));
      for (const plugin of this.plugins) {
        const row = el('div', 'inspector-runtime');
        row.appendChild(el('span', `inspector-dot ${plugin.error ? 'is-off' : 'is-on'}`));
        row.appendChild(el('span', 'inspector-runtime-label', plugin.name));
        row.appendChild(el('span', 'inspector-runtime-state', plugin.nodeTypes.length.toString()));
        card.appendChild(row);
      }
      empty.appendChild(card);
    }

    return empty;
  }

  private stat(label: string, value: string): HTMLElement {
    const stat = el('div', 'inspector-stat');
    stat.appendChild(el('div', 'inspector-stat-value', value));
    stat.appendChild(el('div', 'inspector-stat-label', label));
    return stat;
  }

  private isVisible(property: NodeProperty, node: WorkflowNode): boolean {
    const options = property.displayOptions;
    if (!options) return true;
    const parameters = node.parameters;
    if (options.show) {
      for (const [key, expected] of Object.entries(options.show)) {
        if (!valueMatches(parameters[key], expected)) return false;
      }
    }
    if (options.hide) {
      for (const [key, expected] of Object.entries(options.hide)) {
        if (valueMatches(parameters[key], expected)) return false;
      }
    }
    return true;
  }

  private currentValue(node: WorkflowNode, property: NodeProperty): unknown {
    const stored = node.parameters[property.name];
    if (stored !== undefined) return stored;
    if (property.default !== undefined) return property.default;
    return property.defaultValue;
  }

  private commit(node: WorkflowNode, name: string, value: unknown): void {
    node.parameters[name] = value;
    this.store.commit();
  }

  private renderNameField(node: WorkflowNode): HTMLElement {
    const field = el('div', 'field');
    field.appendChild(el('label', 'field-label', 'Name'));
    const input = el('input', 'field-input');
    input.value = node.name;
    input.addEventListener('change', () => {
      const workflow = this.store.workflow;
      if (!workflow) return;
      renameNode(workflow, node.id, input.value);
      this.store.commit();
    });
    field.appendChild(input);
    return field;
  }

  private renderCommonFields(node: WorkflowNode): HTMLElement {
    const wrapper = el('div', 'field-group');

    const notes = el('div', 'field');
    notes.appendChild(el('label', 'field-label', 'Notes'));
    const notesInput = el('textarea', 'field-input field-textarea');
    notesInput.rows = 2;
    notesInput.value = node.notes ?? '';
    notesInput.addEventListener('input', () => {
      node.notes = notesInput.value;
    });
    notes.appendChild(notesInput);
    wrapper.appendChild(notes);

    const errorWrap = el('div', 'field');
    errorWrap.appendChild(el('label', 'field-label', 'On error'));
    const errorSelect = el('select', 'field-input');
    const errorOptions: Array<[string, string]> = [
      ['stopWorkflow', 'Stop workflow'],
      ['continueRegularOutput', 'Continue (regular output)'],
      ['continueErrorOutput', 'Continue (error output)'],
    ];
    for (const [value, label] of errorOptions) {
      const option = el('option', undefined, label);
      option.value = value;
      errorSelect.appendChild(option);
    }
    errorSelect.value = node.onError ?? 'stopWorkflow';
    errorSelect.addEventListener('change', () => {
      node.onError = errorSelect.value as WorkflowNode['onError'];
      this.store.commit();
    });
    errorWrap.appendChild(errorSelect);
    wrapper.appendChild(errorWrap);

    const disabledWrap = el('div', 'field field-inline');
    const disabledInput = el('input', 'field-checkbox');
    disabledInput.type = 'checkbox';
    disabledInput.checked = node.disabled === true;
    disabledInput.addEventListener('change', () => {
      node.disabled = disabledInput.checked;
      this.store.commit();
    });
    const disabledLabel = el('label', 'field-label', 'Disabled');
    disabledWrap.append(disabledInput, disabledLabel);
    wrapper.appendChild(disabledWrap);

    return wrapper;
  }

  private renderField(property: NodeProperty, node: WorkflowNode): HTMLElement {
    const field = el('div', 'field');
    const label = el('label', 'field-label');
    label.textContent = property.displayName;
    if (property.required) label.appendChild(el('span', 'field-required', '*'));
    field.appendChild(label);

    if (property.description) {
      field.appendChild(el('div', 'field-description', property.description));
    }

    const value = this.currentValue(node, property);

    switch (property.type) {
      case 'boolean': {
        const input = el('input', 'field-checkbox');
        input.type = 'checkbox';
        input.checked = value === true;
        input.addEventListener('change', () => this.commit(node, property.name, input.checked));
        field.appendChild(input);
        return field;
      }
      case 'number': {
        const input = el('input', 'field-input');
        input.type = 'number';
        if (property.typeOptions?.minValue !== undefined) input.min = String(property.typeOptions.minValue);
        if (property.typeOptions?.maxValue !== undefined) input.max = String(property.typeOptions.maxValue);
        input.value = value === undefined || value === null ? '' : String(value);
        input.addEventListener('change', () => {
          if (input.value === '') {
            this.commit(node, property.name, null);
            return;
          }
          const parsed = Number(input.value);
          this.commit(node, property.name, Number.isNaN(parsed) ? input.value : parsed);
        });
        field.appendChild(input);
        return field;
      }
      case 'options': {
        const select = el('select', 'field-input');
        const emptyOption = el('option', undefined, '—');
        emptyOption.value = '';
        select.appendChild(emptyOption);
        for (const option of property.options ?? []) {
          const optionEl = el('option', undefined, option.name);
          optionEl.value = String(option.value);
          optionEl.title = option.description ?? '';
          select.appendChild(optionEl);
        }
        select.value = value === undefined || value === null ? '' : String(value);
        select.addEventListener('change', () => {
          const match = (property.options ?? []).find((option) => String(option.value) === select.value);
          this.commit(node, property.name, match ? match.value : select.value);
        });
        field.appendChild(select);
        return field;
      }
      case 'multiOptions': {
        const input = el('input', 'field-input');
        input.placeholder = property.placeholder ?? 'comma separated';
        const current = Array.isArray(value) ? value.map((item) => String(item)).join(', ') : '';
        input.value = current;
        input.addEventListener('change', () => {
          const parts = input.value
            .split(',')
            .map((part) => part.trim())
            .filter((part) => part.length > 0);
          this.commit(node, property.name, parts);
        });
        field.appendChild(input);
        return field;
      }
      case 'json':
      case 'code':
      case 'resourceLocator':
      case 'fixedCollection':
      case 'collection': {
        const textarea = el('textarea', 'field-input field-textarea field-mono');
        textarea.rows = property.typeOptions?.rows ?? (property.type === 'code' ? 6 : 4);
        textarea.placeholder = property.placeholder ?? '';
        textarea.value = typeof value === 'string' ? value : formatJson(value);
        const status = el('div', 'field-status');
        if (property.type === 'json') {
          const validate = () => {
            if (!textarea.value.trim()) {
              status.textContent = '';
              status.className = 'field-status';
              return true;
            }
            try {
              JSON.parse(textarea.value);
              status.textContent = 'Valid JSON';
              status.className = 'field-status field-status-ok';
              return true;
            } catch (err) {
              status.textContent = err instanceof Error ? err.message : 'Invalid JSON';
              status.className = 'field-status field-status-error';
              return false;
            }
          };
          validate();
          textarea.addEventListener('input', () => {
            if (validate()) {
              try {
                this.commit(node, property.name, textarea.value.trim() ? JSON.parse(textarea.value) : null);
              } catch {
                /* keep previous value */
              }
            }
          });
        } else {
          textarea.addEventListener('input', () => {
            this.commit(node, property.name, textarea.value);
          });
        }
        field.append(textarea, status);
        return field;
      }
      case 'dateTime': {
        const input = el('input', 'field-input');
        input.type = 'datetime-local';
        input.value = typeof value === 'string' ? value : '';
        input.addEventListener('change', () => this.commit(node, property.name, input.value));
        field.appendChild(input);
        return field;
      }
      case 'color': {
        const input = el('input', 'field-color');
        input.type = 'color';
        input.value = typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '#8899aa';
        input.addEventListener('change', () => this.commit(node, property.name, input.value));
        field.appendChild(input);
        return field;
      }
      case 'text':
      case 'expression':
      case 'string':
      default: {
        const isLong = property.type === 'text' || property.type === 'expression';
        const input = isLong ? el('textarea', 'field-input field-textarea') : el('input', 'field-input');
        if (isLong) {
          const textarea = input as HTMLTextAreaElement;
          textarea.rows = property.typeOptions?.rows ?? 3;
          textarea.value = value === undefined || value === null ? '' : String(value);
          textarea.placeholder = property.placeholder ?? '';
          textarea.addEventListener('input', () => this.commit(node, property.name, textarea.value));
          field.appendChild(textarea);
        } else {
          const textInput = input as HTMLInputElement;
          textInput.type = property.typeOptions?.password ? 'password' : 'text';
          textInput.value = value === undefined || value === null ? '' : String(value);
          textInput.placeholder = property.placeholder ?? '';
          if (property.typeOptions?.minLength !== undefined) textInput.minLength = property.typeOptions.minLength;
          if (property.typeOptions?.maxLength !== undefined) textInput.maxLength = property.typeOptions.maxLength;
          textInput.addEventListener('input', () => this.commit(node, property.name, textInput.value));
          field.appendChild(textInput);
        }
        return field;
      }
    }
  }
}
