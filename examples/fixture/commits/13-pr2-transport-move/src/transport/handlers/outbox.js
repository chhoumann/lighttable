import { sendJson } from '../httpJson.js';

export function createOutboxHandlers({ store, auditLog }) {
  function listOutbox(_req, res, { searchParams }) {
    const status = searchParams.get('status') || undefined;
    const events = store.listOutboxEvents({ status });
    sendJson(res, 200, { events });
  }

  function listAudit(_req, res, { searchParams }) {
    const resourceType = searchParams.get('resourceType') || undefined;
    const resourceId = searchParams.get('resourceId') || undefined;
    const logs = auditLog.list({ resourceType, resourceId });
    sendJson(res, 200, { logs });
  }

  return { listOutbox, listAudit };
}
