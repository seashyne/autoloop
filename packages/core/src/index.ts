/**
 * @autoloop/core — the workflow engine.
 *
 * The data model mirrors n8n's shape (nodes / connections / node type
 * descriptions) so concepts transfer directly, while staying small enough
 * to reason about as a standalone implementation.
 */

export * from './types.js';
export * from './expression.js';
export * from './cron.js';
export * from './engine.js';
export * from './nodes/index.js';
export * from './runtime/index.js';
export * from './plugins/loader.js';
