import { api, errorMessage } from './api.js';
import { CanvasView } from './canvas.js';
import { ExecutionsView } from './executions.js';
import { Inspector } from './inspector.js';
import { Palette } from './palette.js';
import { Store } from './state.js';
import { starterWorkflow } from './template.js';
import { Topbar } from './topbar.js';
import { toast } from './ui.js';

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing layout element #${id}`);
  return element;
}

async function boot(): Promise<void> {
  applyStoredTheme();
  const store = new Store();

  const canvas = new CanvasView(store, requireElement('canvas'));
  new Palette(store, requireElement('palette'), canvas);
  new Inspector(store, requireElement('inspector'));
  const executions = new ExecutionsView(store, requireElement('drawer'));

  const topbar = new Topbar(store, requireElement('topbar'), {
    onSelectWorkflow: (id) => void loadWorkflow(store, id),
    onWorkflowListChanged: async () => {
      await refreshWorkflowList(store);
    },
    onStatus: (message) => {
      if (message) console.info(`[autoloop] ${message}`);
    },
  });

  try {
    const descriptors = await api.nodes();
    store.setDescriptors(descriptors);
  } catch (err) {
    toast(`Could not load node types: ${errorMessage(err)}`, 'error');
  }

  const workflows = await refreshWorkflowList(store);
  if (workflows && workflows.length > 0) {
    await loadWorkflow(store, workflows[0].id);
  } else if (workflows) {
    canvas.setEmptyAction('Create a starter workflow', () => void createStarter(store));
    toast('No workflows found — you can create a starter workflow to get going.', 'info');
  }

  // The API is reachable when the workflow list loaded — probe it for the version.
  if (workflows) {
    try {
      const health = await api.health();
      topbar.setStatus(`backend ${health.version}`);
    } catch (err) {
      toast(`Could not read the backend health: ${errorMessage(err)}`, 'error');
    }
  }

  executions.connect();
  void executions.loadHistory();

  installShortcuts(topbar, canvas, store);
}

/** Restores the theme the user picked last time. */
function applyStoredTheme(): void {
  try {
    const stored = localStorage.getItem('autoloop.theme');
    if (stored === 'light' || stored === 'dark') {
      document.documentElement.dataset.theme = stored;
    }
  } catch {
    /* private mode — stay on the default theme */
  }
}

/**
 * Keyboard shortcuts.
 *
 * ⌘S saves · ⌘↵ runs · ⌘Z / ⌘⇧Z undo / redo · ⌘C / ⌘V copy / paste · ⌘D duplicate
 */
function installShortcuts(topbar: Topbar, canvas: CanvasView, store: Store): void {
  document.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();

    if (key === 's') {
      event.preventDefault();
      void topbar.save();
      return;
    }
    if (key === 'enter') {
      event.preventDefault();
      void topbar.run();
      return;
    }
    if (key === 'z') {
      event.preventDefault();
      const done = event.shiftKey ? store.redo() : store.undo();
      if (!done) toast(event.shiftKey ? 'Nothing to redo' : 'Nothing to undo', 'info', 1500);
      return;
    }
    if (key === 'y') {
      event.preventDefault();
      if (!store.redo()) toast('Nothing to redo', 'info', 1500);
      return;
    }
    if (key === 'c') {
      event.preventDefault();
      canvas.copySelection();
      return;
    }
    if (key === 'v') {
      event.preventDefault();
      canvas.pasteClipboard();
      return;
    }
    if (key === 'd') {
      event.preventDefault();
      canvas.duplicateSelection();
      return;
    }
  });
}

/** Returns null when the request failed (the error is already toasted). */
async function refreshWorkflowList(store: Store): Promise<Awaited<ReturnType<typeof api.workflows>> | null> {
  try {
    const workflows = await api.workflows();
    store.setWorkflows(workflows);
    return workflows;
  } catch (err) {
    toast(`Could not load workflows: ${errorMessage(err)}`, 'error');
    return null;
  }
}

async function loadWorkflow(store: Store, id: string): Promise<void> {
  try {
    const workflow = await api.workflow(id);
    store.setWorkflow(workflow);
  } catch (err) {
    toast(`Could not load workflow ${id}: ${errorMessage(err)}`, 'error');
  }
}

async function createStarter(store: Store): Promise<void> {
  try {
    const created = await api.createWorkflow(starterWorkflow());
    store.setWorkflow(created);
    await refreshWorkflowList(store);
    toast(`Created starter workflow "${created.name}"`, 'success');
  } catch (err) {
    toast(`Could not create the starter workflow: ${errorMessage(err)}`, 'error');
  }
}

void boot().catch((err) => {
  console.error('[autoloop] failed to start', err);
  toast(`Editor failed to start: ${errorMessage(err)}`, 'error');
});
