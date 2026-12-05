import { LedgerError } from '../../core/errors.js';

export function createEventLogRepo(ctx) {
  function enqueueOutboxEvent(input) {
    const event = {
      id: input.id ?? ctx.nextId('evt'),
      eventType: input.eventType,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      payload: structuredClone(input.payload),
      status: input.status ?? 'pending',
      createdAt: input.createdAt ?? ctx.now(),
      publishedAt: input.publishedAt ?? null,
    };
    ctx.getState().outbox.push(event);
    return structuredClone(event);
  }

  function listOutboxEvents(filters = {}) {
    let items = ctx.getState().outbox;
    if (filters.status) {
      items = items.filter((evt) => evt.status === filters.status);
    }
    return items
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((evt) => structuredClone(evt));
  }

  function updateOutboxStatus(id, status, publishedAt = null) {
    const found = ctx.getState().outbox.find((evt) => evt.id === id);
    if (!found) {
      throw new LedgerError('OUTBOX_NOT_FOUND', `Outbox event ${id} not found`);
    }
    found.status = status;
    found.publishedAt = publishedAt;
    return structuredClone(found);
  }

  function appendAuditLog(input) {
    const state = ctx.getState();
    if (input.actorClientId !== null && input.actorClientId !== undefined) {
      if (!state.clients.has(input.actorClientId)) {
        throw new LedgerError('UNKNOWN_CLIENT', `Audit actor ${input.actorClientId} not found`);
      }
    }
    const record = {
      id: input.id ?? ctx.nextId('aud'),
      actorClientId: input.actorClientId ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      metadata: structuredClone(input.metadata ?? {}),
      createdAt: input.createdAt ?? ctx.now(),
    };
    state.auditLogs.push(record);
    return structuredClone(record);
  }

  function listAuditLogs(filters = {}) {
    let items = ctx.getState().auditLogs;
    if (filters.resourceType) {
      items = items.filter((item) => item.resourceType === filters.resourceType);
    }
    if (filters.resourceId) {
      items = items.filter((item) => item.resourceId === filters.resourceId);
    }
    return items
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map((item) => structuredClone(item));
  }

  return {
    enqueueOutboxEvent,
    listOutboxEvents,
    updateOutboxStatus,
    appendAuditLog,
    listAuditLogs,
  };
}
