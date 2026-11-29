/**
 * adapter.js — turns an autoloop node (written with `@autoloop/sdk`) into an
 * n8n node description.
 *
 * n8n and autoloop share the same node model: a description plus an
 * `execute` implementation. The only real differences are the property type
 * names and a couple of description fields, so the translation is small.
 */

/** autoloop property types -> n8n property types. */
const TYPE_MAP = {
  string: 'string',
  text: 'string',
  number: 'number',
  boolean: 'boolean',
  options: 'options',
  multiOptions: 'multiOptions',
  json: 'json',
  code: 'string',
  expression: 'string',
  dateTime: 'dateTime',
  resourceLocator: 'resourceLocator',
  color: 'color',
  fixedCollection: 'fixedCollection',
  collection: 'collection',
};

/** A connection spec is either a plain name or an object. */
function toConnection(spec) {
  if (typeof spec === 'string') return { displayName: spec, type: 'main' };
  return {
    displayName: spec.displayName ?? '',
    type: spec.type ?? 'main',
    ...(spec.required === undefined ? {} : { required: spec.required }),
  };
}

/** One autoloop property -> one n8n property. */
function toProperty(property) {
  const type = TYPE_MAP[property.type] ?? 'string';
  const typeOptions = { ...(property.typeOptions ?? {}) };

  // n8n has no dedicated `text` or `code` type — both are multiline strings.
  if (property.type === 'text' || property.type === 'code') typeOptions.multiline = true;

  const result = {
    displayName: property.displayName,
    name: property.name,
    type,
  };

  if (property.default !== undefined) result.default = property.default;
  if (property.description !== undefined) result.description = property.description;
  if (property.placeholder !== undefined) result.placeholder = property.placeholder;
  if (property.required !== undefined) result.required = property.required;
  if (property.options !== undefined) result.options = property.options;
  if (property.displayOptions !== undefined) result.displayOptions = property.displayOptions;
  if (Object.keys(typeOptions).length > 0) result.typeOptions = typeOptions;

  return result;
}

/**
 * Builds the n8n `description` object for an autoloop node.
 *
 * @param {{ description: any }} node an autoloop node, e.g. the default export
 *   of a plugin built with `@autoloop/sdk`
 * @param {{ name?: string, displayName?: string, description?: string, icon?: string }} [overrides]
 *   n8n-side naming. n8n prefixes the node type with the package name, so the
 *   type key of the node below becomes `n8n-nodes-autoloop-hello.autoloopHello`.
 */
function describeAutoloopNode(node, overrides = {}) {
  const description = node.description ?? {};
  const displayName = overrides.displayName ?? description.displayName;

  // autoloop icons are font-awesome class names; n8n renders SVG files that
  // live next to the node file, referenced as `file:<name>.svg`.
  const autoloopIcon = description.defaults?.icon;
  const icon = overrides.icon ?? (autoloopIcon?.startsWith('file:') ? autoloopIcon : undefined);

  return {
    name: overrides.name ?? description.name,
    displayName,
    group: description.group ?? ['transform'],
    version: description.version ?? 1,
    description: overrides.description ?? description.description ?? '',
    defaults: {
      name: displayName,
      color: description.defaults?.color ?? '#7B61FF',
    },
    // n8n reads the icon from the description, not from the defaults
    ...(icon ? { icon } : {}),
    inputs: (description.inputs ?? [{ type: 'main' }]).map(toConnection),
    outputs: (description.outputs ?? [{ type: 'main' }]).map(toConnection),
    properties: (description.properties ?? []).map(toProperty),
    ...(description.credentials ? { credentials: description.credentials } : {}),
  };
}

/**
 * Builds an execution context with the autoloop API shape on top of n8n's.
 *
 * The one real difference between the two hosts: autoloop's `getInputData()`
 * returns one array of items per input (`[[item, item]]`), while n8n 2.x
 * returns the items of a single input directly (`[item, item]`). Everything
 * else lines up, so the context is a thin wrapper.
 *
 * @param {any} context n8n's execution context (the `this` of a node's execute)
 */
function createAutoloopContext(context) {
  return {
    /** autoloop: items of every input, one array per input. */
    getInputData: () => {
      const items = context.getInputData(0) ?? [];
      return [items];
    },
    getNodeParameter: (name, defaultValue, itemIndex) =>
      context.getNodeParameter(name, defaultValue, itemIndex),
    /** autoloop wraps credentials in `{ id, name, type, data }`. */
    getCredentials: (type) => {
      const credentials = context.getCredentials(type);
      if (!credentials) return undefined;
      return { id: type, name: type, type, data: credentials };
    },
    getWorkflowStaticData: (scope) => context.getWorkflowStaticData(scope),
    getMode: () => context.getMode(),
    /** autoloop resolves sandboxes; n8n has no such concept. */
    getRuntime: () => undefined,
    helpers: context.helpers,
    log: (...args) => context.log(...args),
    continueOnFail: () => context.continueOnFail(),
    getWorkflow: () => context.getWorkflow?.() ?? {},
  };
}

module.exports = { describeAutoloopNode, createAutoloopContext, TYPE_MAP };
