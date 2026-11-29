/**
 * AutoloopHello.js — the n8n community node.
 *
 * It loads a real autoloop plugin (`@autoloop/plugin-hello`, written with
 * `@autoloop/sdk`) and runs it inside n8n: the plugin's `execute` is called
 * with n8n's execution context, which exposes the same API surface
 * (`getInputData`, `getNodeParameter`, `helpers`, ...) that autoloop provides.
 *
 * n8n loads community node files with `require(filePath).<ClassName>`, so the
 * file name and the exported class name must match.
 */
const { describeAutoloopNode, createAutoloopContext } = require('./adapter.js');
const pluginModule = require('@autoloop/plugin-hello');

// The plugin is an ES module — `require()` of an ESM returns its namespace.
const autoloopNode = pluginModule.default ?? pluginModule;

class AutoloopHello {
  constructor() {
    this.description = describeAutoloopNode(autoloopNode, {
      name: 'autoloopHello',
      displayName: 'Greet (autoloop plugin)',
      description: 'Runs the @autoloop/plugin-hello node inside n8n',
      icon: 'file:icons/autoloop-hello.svg',
    });
  }

  /**
   * n8n calls this with the execution context as `this`, which is exactly what
   * the autoloop SDK expects — so the plugin implementation runs unmodified.
   * The adapter only translates the context shape (see `adapter.js`).
   */
  async execute() {
    return await autoloopNode.execute.call(createAutoloopContext(this));
  }
}

module.exports = { AutoloopHello };
