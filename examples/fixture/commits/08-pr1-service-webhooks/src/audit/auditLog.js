export const AUDIT_ACTIONS = Object.freeze({
  ACCOUNT_CREATED: 'account.created',
  ENTRY_POSTED: 'entry.posted',
  ENTRY_REVERSED: 'entry.reversed',
  ENTRY_REVERSAL_DENIED: 'entry.reversal_denied',
  ENTRY_REVERSAL_CONFLICT: 'entry.reversal_conflict',
  WEBHOOK_DEFERRED: 'webhook.deferred',
  WEBHOOK_RETRIED: 'webhook.retried',
});

export function createAuditLog(store) {
  function record({ actorClientId, action, resourceType, resourceId, metadata = {} }) {
    return store.appendAuditLog({
      actorClientId,
      action,
      resourceType,
      resourceId,
      metadata,
    });
  }

  function list(filters = {}) {
    return store.listAuditLogs(filters);
  }

  return { record, list };
}
