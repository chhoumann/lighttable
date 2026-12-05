export const AUDIT_ACTIONS = Object.freeze({
  ACCOUNT_CREATED: 'account.created',
  ENTRY_POSTED: 'entry.posted',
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
