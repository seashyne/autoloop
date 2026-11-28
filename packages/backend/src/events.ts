import type { ExecutionEvent } from '@autoloop/core';

export type EventListener = (event: ExecutionEvent) => void;

/**
 * Fan-out of execution events to every connected client (the editor UI
 * subscribes over Server-Sent Events).
 */
export class EventHub {
  private readonly listeners = new Set<EventListener>();

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  publish(event: ExecutionEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* a broken listener must never break an execution */
      }
    }
  }

  get size(): number {
    return this.listeners.size;
  }
}
