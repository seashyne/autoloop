import { api, errorMessage } from './api.js';
import type { Store } from './state.js';
import type { Workflow } from './types.js';
import { icon } from './icons.js';
import { el, toast } from './ui.js';

export interface TopbarCallbacks {
  onSelectWorkflow(id: string): void;
  onWorkflowListChanged(): void;
  onStatus(message: string): void;
}

/**
 * Top toolbar: workflow picker, name, active toggle and workflow actions.
 */
export class Topbar {
  private select: HTMLSelectElement;
  private nameInput: HTMLInputElement;
  private activeInput: HTMLInputElement;
  private status: HTMLElement;
  private saveButton: HTMLButtonElement;
  private runButton: HTMLButtonElement;
  private deleteButton: HTMLButtonElement;

  constructor(private store: Store, private root: HTMLElement, private callbacks: TopbarCallbacks) {
    this.root.classList.add('topbar');

    const brand = el('div', 'topbar-brand', 'autoloop');
    this.root.appendChild(brand);

    const picker = el('div', 'topbar-picker');
    this.select = el('select', 'topbar-select');
    this.select.setAttribute('aria-label', 'Workflow');
    this.select.addEventListener('change', () => {
      const id = this.select.value;
      if (id) this.callbacks.onSelectWorkflow(id);
    });
    picker.appendChild(this.select);
    this.root.appendChild(picker);

    this.nameInput = el('input', 'topbar-name');
    this.nameInput.setAttribute('aria-label', 'Workflow name');
    this.nameInput.placeholder = 'Workflow name';
    this.nameInput.addEventListener('input', () => {
      const workflow = this.store.workflow;
      if (!workflow) return;
      workflow.name = this.nameInput.value;
    });
    this.root.appendChild(this.nameInput);

    const activeWrap = el('label', 'topbar-active');
    this.activeInput = el('input', 'field-checkbox');
    this.activeInput.type = 'checkbox';
    this.activeInput.addEventListener('change', () => {
      const workflow = this.store.workflow;
      if (!workflow) return;
      workflow.active = this.activeInput.checked;
      this.callbacks.onStatus(`Workflow marked ${this.activeInput.checked ? 'active' : 'inactive'} (save to persist)`);
    });
    const track = el('span', 'switch-track');
    const knob = el('span', 'switch-knob');
    track.appendChild(knob);
    activeWrap.append(this.activeInput, track, el('span', 'switch-label', 'Active'));
    this.root.appendChild(activeWrap);

    const actions = el('div', 'topbar-actions');
    this.saveButton = this.button('Save', 'btn', () => void this.save(), 'save');
    this.runButton = this.button('Run', 'btn btn-primary', () => void this.run(), 'play');
    this.deleteButton = this.button('Delete', 'btn btn-ghost btn-danger-ghost', () => void this.deleteWorkflow(), 'trash');
    actions.append(
      this.button('New', 'btn btn-ghost', () => void this.createWorkflow(), 'plus'),
      this.button('Duplicate', 'btn btn-ghost', () => void this.duplicateWorkflow(), 'copy'),
      this.saveButton,
      this.runButton,
      this.deleteButton,
      this.themeButton(),
    );
    this.root.appendChild(actions);

    this.status = el('div', 'topbar-status');
    this.status.appendChild(el('span', 'topbar-status-dot'));
    this.status.appendChild(el('span', undefined, ''));
    this.root.appendChild(this.status);

    this.store.on('workflows', () => this.renderSelect());
    this.store.on('workflow', () => this.renderWorkflow());
    this.store.on('selection', () => this.render());

    this.render();
  }

  private button(
    label: string,
    className: string,
    onClick: () => void,
    iconName?: string,
  ): HTMLButtonElement {
    const button = el('button', className);
    button.type = 'button';
    button.title = label;
    if (iconName) button.appendChild(icon(iconName));
    button.appendChild(el('span', undefined, label));
    button.addEventListener('click', onClick);
    return button;
  }

  /** Dark / light theme switch — the choice is remembered in the browser. */
  private themeButton(): HTMLButtonElement {
    const button = el('button', 'btn btn-ghost btn-icon-only');
    button.type = 'button';
    const paint = (): void => {
      const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      button.title = theme === 'light' ? 'Switch to the dark theme' : 'Switch to the light theme';
      button.innerHTML = '';
      button.appendChild(icon(theme === 'light' ? 'moon' : 'sun'));
    };
    button.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem('autoloop.theme', next);
      } catch {
        /* private mode — the theme just will not be remembered */
      }
      paint();
    });
    paint();
    return button;
  }

  private renderSelect(): void {
    const currentId = this.store.workflow?.id ?? '';
    this.select.innerHTML = '';
    for (const workflow of this.store.workflows) {
      const option = el('option', undefined, workflow.name);
      option.value = workflow.id;
      this.select.appendChild(option);
    }
    if (this.store.workflows.length === 0) {
      const option = el('option', undefined, 'No workflows');
      option.value = '';
      this.select.appendChild(option);
    }
    this.select.value = currentId;
    this.select.disabled = this.store.workflows.length === 0;
  }

  private renderWorkflow(): void {
    const workflow = this.store.workflow;
    this.nameInput.value = workflow?.name ?? '';
    this.nameInput.disabled = !workflow;
    this.activeInput.checked = workflow?.active === true;
    this.activeInput.disabled = !workflow;
    this.renderSelect();
    this.render();
  }

  render(): void {
    const workflow = this.store.workflow;
    this.saveButton.disabled = !workflow;
    this.runButton.disabled = !workflow || !workflow.id;
    this.deleteButton.disabled = !workflow || !workflow.id;
  }

  setStatus(message: string): void {
    const label = this.status.querySelector('span:last-child');
    if (label) label.textContent = message;
    this.status.classList.toggle('is-error', /fail|error/i.test(message));
    this.callbacks.onStatus(message);
  }

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  async save(): Promise<void> {
    const workflow = this.store.workflow;
    if (!workflow) {
      toast('There is no workflow to save.', 'error');
      return;
    }
    try {
      if (workflow.id) {
        const saved = await api.updateWorkflow(workflow.id, this.payload(workflow));
        this.store.setWorkflow(saved);
        toast(`Saved "${saved.name}"`, 'success');
      } else {
        const created = await api.createWorkflow(this.payload(workflow));
        this.store.setWorkflow(created);
        toast(`Created "${created.name}"`, 'success');
      }
      this.callbacks.onWorkflowListChanged();
      this.setStatus('Saved');
    } catch (err) {
      toast(`Could not save the workflow: ${errorMessage(err)}`, 'error');
      this.setStatus('Save failed');
    }
  }

  async run(): Promise<void> {
    const workflow = this.store.workflow;
    if (!workflow?.id) {
      toast('Save the workflow before running it.', 'error');
      return;
    }
    this.runButton.disabled = true;
    try {
      const execution = await api.runWorkflow(workflow.id, { mode: 'manual' });
      this.store.execution = execution;
      this.store.emit('execution');
      toast(`Run started (${execution.id})`, 'success');
    } catch (err) {
      toast(`Could not run the workflow: ${errorMessage(err)}`, 'error');
    } finally {
      this.runButton.disabled = false;
    }
  }

  async createWorkflow(): Promise<void> {
    const workflow: Workflow = {
      name: 'New workflow',
      active: false,
      nodes: [],
      connections: {},
    };
    try {
      const created = await api.createWorkflow(workflow);
      this.store.setWorkflow(created);
      await this.callbacks.onWorkflowListChanged();
      this.store.select(null);
      toast(`Created "${created.name}"`, 'success');
    } catch (err) {
      toast(`Could not create the workflow: ${errorMessage(err)}`, 'error');
    }
  }

  async duplicateWorkflow(): Promise<void> {
    const workflow = this.store.workflow;
    if (!workflow) {
      toast('Select a workflow to duplicate.', 'error');
      return;
    }
    const copy: Workflow = {
      ...workflow,
      id: undefined,
      name: `${workflow.name} (copy)`,
      nodes: workflow.nodes.map((node) => ({ ...node })),
      connections: JSON.parse(JSON.stringify(workflow.connections)) as Workflow['connections'],
    };
    try {
      const created = await api.createWorkflow(copy);
      await this.callbacks.onWorkflowListChanged();
      this.store.setWorkflow(created);
      toast(`Duplicated as "${created.name}"`, 'success');
    } catch (err) {
      toast(`Could not duplicate the workflow: ${errorMessage(err)}`, 'error');
    }
  }

  async deleteWorkflow(): Promise<void> {
    const workflow = this.store.workflow;
    if (!workflow?.id) {
      toast('Select a workflow to delete.', 'error');
      return;
    }
    try {
      await api.deleteWorkflow(workflow.id);
      this.store.setWorkflow(null);
      await this.callbacks.onWorkflowListChanged();
      toast(`Deleted "${workflow.name}"`, 'success');
    } catch (err) {
      toast(`Could not delete the workflow: ${errorMessage(err)}`, 'error');
    }
  }

  private payload(workflow: Workflow): Workflow {
    return {
      id: workflow.id,
      name: workflow.name,
      active: workflow.active ?? false,
      nodes: workflow.nodes,
      connections: workflow.connections,
      settings: workflow.settings ?? {},
      tags: workflow.tags ?? [],
    };
  }
}
