export function createOutboxWorker(store, options = {}) {
  const publish = options.publish ?? (() => {});
  const now = options.now ?? (() => new Date().toISOString());

  async function flushPending() {
    const pending = store.listOutboxEvents({ status: 'pending' });
    const summary = { published: 0, failed: 0, events: [] };

    for (const event of pending) {
      try {
        await publish(event);
        const updated = store.updateOutboxStatus(event.id, 'published', now());
        summary.published += 1;
        summary.events.push(updated);
      } catch {
        const updated = store.updateOutboxStatus(event.id, 'failed', null);
        summary.failed += 1;
        summary.events.push(updated);
      }
    }
    return summary;
  }

  return { flushPending };
}

export const createOutboxDispatcher = createOutboxWorker;
