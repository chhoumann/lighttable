window.AcmeLedger = window.AcmeLedger || {};

window.AcmeLedger.renderEntryInspector = function renderEntryInspector(
  entry,
  accountsById,
  auditLogs,
  outbox,
  reversalMachine
) {
  const { formatCents } = window.AcmeLedger;
  if (!entry) {
    return '<div class="panel"><div class="inspector-body">Select an entry to inspect lines.</div></div>';
  }

  let debitTotal = 0;
  let creditTotal = 0;
  const lineRows = entry.lines
    .map((line) => {
      const account = accountsById.get(line.accountId);
      const code = account ? account.code : '----';
      const name = account ? account.name : line.accountId;
      const acctTag = account && account.status !== 'active' ? ` <span class="pill pill-amber">${account.status}</span>` : '';
      if (line.direction === 'debit') debitTotal += line.amountCents;
      else creditTotal += line.amountCents;
      return `
        <tr>
          <td>
            <span class="account-code">${code}</span>${name}${acctTag}
            <span class="line-memo">${line.memo}</span>
          </td>
          <td class="num">${line.direction === 'debit' ? formatCents(line.amountCents) : ''}</td>
          <td class="num">${line.direction === 'credit' ? formatCents(line.amountCents) : ''}</td>
        </tr>
      `;
    })
    .join('');

  const stateClass =
    entry.lifecycleState === 'reversed'
      ? 'pill-amber'
      : entry.lifecycleState === 'reversal'
        ? 'pill-cobalt'
        : 'pill-emerald';

  const relatedAudit = auditLogs.filter((log) => log.resourceId === entry.id);
  const relatedEvent = outbox.find((evt) => evt.aggregateId === entry.id);
  const auditItems = relatedAudit
    .map(
      (log) => `
        <li class="audit-row">
          <span class="mono">${log.action}</span>
          <span class="entry-time">${log.actorClientId} - ${log.createdAt}</span>
        </li>
      `
    )
    .join('');

  return `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">${entry.reference}</h2>
          <span class="panel-subtitle">${entry.description}</span>
        </div>
        <span class="pill ${stateClass}">${entry.lifecycleState}</span>
      </div>
      <div class="inspector-body">
        <div class="meta-grid">
          <div class="meta-item">
            <span class="meta-label">Entry ID</span>
            <span class="meta-val">${entry.id}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">Actor Client</span>
            <span class="meta-val">${entry.createdByClientId}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">${entry.reversedByEntryId ? 'Reversed By' : 'Outbox Event'}</span>
            <span class="meta-val">${entry.reversedByEntryId || (relatedEvent ? `${relatedEvent.id} (${relatedEvent.status})` : 'none')}</span>
          </div>
        </div>

        <table class="lines-table">
          <thead>
            <tr>
              <th>Account</th>
              <th class="num">Debit</th>
              <th class="num">Credit</th>
            </tr>
          </thead>
          <tbody>${lineRows}</tbody>
          <tfoot>
            <tr>
              <td>Balanced Total (${entry.currency})</td>
              <td class="num">${formatCents(debitTotal)}</td>
              <td class="num">${formatCents(creditTotal)}</td>
            </tr>
          </tfoot>
        </table>

        ${window.AcmeLedger.renderReversalPanel(entry, reversalMachine)}

        <div>
          <div class="meta-label" style="margin-bottom: 6px;">Audit Trail</div>
          <ul class="audit-list">
            ${auditItems || '<li class="audit-row"><span>No audit events recorded</span></li>'}
          </ul>
        </div>
      </div>
    </div>
  `;
};
