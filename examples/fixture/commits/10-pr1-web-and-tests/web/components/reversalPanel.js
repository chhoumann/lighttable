window.AcmeLedger = window.AcmeLedger || {};

window.AcmeLedger.renderReversalPanel = function renderReversalPanel(entry, machine) {
  const { formatCents } = window.AcmeLedger;
  const state = machine.state;
  const totalCents = entry.lines.filter((l) => l.direction === 'debit').reduce((s, l) => s + l.amountCents, 0);

  const badgeByState = {
    idle: ['pill-neutral', 'State: idle'],
    validating: ['pill-amber', 'State: validating'],
    submitting: ['pill-cobalt', 'State: submitting'],
    succeeded: ['pill-emerald', 'State: succeeded'],
    failed: ['pill-crimson', 'State: failed'],
    conflict: ['pill-crimson', 'State: conflict'],
    deferred: ['pill-amber', 'State: deferred'],
  };
  const [badgeClass, badgeLabel] = badgeByState[state] || badgeByState.idle;
  const reasons = [
    ['duplicate_posting', 'Duplicate posting'],
    ['wrong_account', 'Wrong account'],
    ['customer_refund', 'Customer refund'],
    ['settlement_failed', 'Settlement failed'],
    ['manual_adjustment', 'Manual adjustment'],
  ];

  function renderForm(disabled) {
    const opts = reasons
      .map(([v, label]) => `<option value="${v}"${machine.reasonCode === v ? ' selected' : ''}>${label}</option>`)
      .join('');
    const errHtml = machine.validationErrors.length
      ? `<div class="alert alert-amber"><strong>Validation required:</strong><ul>${machine.validationErrors.map((m) => `<li>${m}</li>`).join('')}</ul></div>`
      : '';
    const dis = disabled ? 'disabled' : '';
    return `
      ${errHtml}
      <div class="rev-grid">
        <label class="field"><span>Reason Code</span><select id="rev-reason" ${dis}>${opts}</select></label>
        <label class="field"><span>Idempotency-Key</span><input id="rev-key" class="mono" type="text" value="${machine.idempotencyKey}" ${dis}></label>
      </div>
      <label class="field"><span>Audit Note</span><input id="rev-note" type="text" value="${machine.reasonNote}" placeholder="Explain why this entry is being reversed" ${dis}></label>
      <div class="rev-actions">
        <span class="rev-hint">Posts compensating entry for <strong>${formatCents(totalCents)}</strong> (debits &amp; credits swapped)</span>
        <button type="button" class="btn btn-primary" data-action="submit-reversal" ${disabled || machine.validationErrors.length ? 'disabled' : ''}>${state === 'submitting' ? 'Committing...' : 'Post Reversal'}</button>
      </div>`;
  }

  let bodyHtml = '';
  if (state === 'idle' || state === 'validating') {
    bodyHtml = renderForm(false);
  } else if (state === 'submitting') {
    bodyHtml = `
      <ol class="stepper">
        <li class="step done">1. Validated Idempotency-Key &amp; payload fingerprint</li>
        <li class="step done">2. Committed compensating entry + transactional outbox</li>
        <li class="step active">3. Delivering signed webhook to treasury endpoint...</li>
      </ol>
      <div class="receipt-grid">
        <div><span class="meta-label">Reason</span><span class="meta-val">${machine.reasonCode}</span></div>
        <div><span class="meta-label">Idempotency-Key</span><span class="meta-val">${machine.idempotencyKey}</span></div>
        <div><span class="meta-label">Amount</span><span class="meta-val">${formatCents(totalCents)}</span></div>
      </div>
      <div class="rev-actions">
        <span class="rev-hint">Controls locked while post-commit webhook completes.</span>
        <button type="button" class="btn btn-primary" disabled>Committing...</button>
      </div>`;
  } else if (state === 'succeeded') {
    const r = machine.result;
    bodyHtml = `
      <div class="alert alert-emerald"><strong>Reversal committed (${r.reversalId}).</strong> Compensating entry <span class="mono">${r.reversalRef}</span> posted and balanced.</div>
      <div class="receipt-grid">
        <div><span class="meta-label">Reversal Entry</span><span class="meta-val">${r.reversalEntryId}</span></div>
        <div><span class="meta-label">Outbox Event</span><span class="meta-val">${r.outboxEventId}</span></div>
        <div><span class="meta-label">Webhook</span><span class="meta-val">delivered (HTTP ${r.webhookHttpStatus})</span></div>
      </div>`;
  } else if (state === 'deferred') {
    const r = machine.result;
    bodyHtml = `
      <div class="alert alert-amber"><strong>Ledger committed; webhook delivery deferred.</strong> Reversal <span class="mono">${r.reversalEntryId}</span> and outbox <span class="mono">${r.outboxEventId}</span> are durable. Do not re-submit: ${r.webhookError}.</div>
      <div class="rev-actions">
        <span class="mono rev-hint">Delivery ${r.deliveryId}</span>
        <button type="button" class="btn btn-amber" data-action="retry-webhook">Retry Webhook Delivery</button>
      </div>`;
  } else if (state === 'conflict') {
    const c = machine.conflictDetail;
    bodyHtml = `
      <div class="alert alert-crimson"><strong>409 ${machine.errorCode}:</strong> ${machine.errorMessage}</div>
      <div class="conflict-table">
        <div><span class="meta-label">Bound Reversal</span><span class="meta-val">${c.existingReversalId}</span></div>
        <div><span class="meta-label">Stored Reason</span><span class="meta-val">${c.storedReason}</span></div>
        <div><span class="meta-label">Submitted Reason</span><span class="meta-val">${c.submittedReason}</span></div>
      </div>
      <div class="rev-actions">
        <span class="rev-hint">Generate a fresh key before submitting a distinct request.</span>
        <button type="button" class="btn btn-secondary" data-action="reset-key">Generate Fresh Key</button>
      </div>`;
  } else if (state === 'failed') {
    bodyHtml = `
      <div class="alert alert-crimson"><strong>422 ${machine.errorCode}:</strong> ${machine.errorMessage}</div>
      <div class="rev-actions">
        <span class="rev-hint">No compensating entry or outbox event was written.</span>
        <button type="button" class="btn btn-secondary" data-action="edit-reversal">Back to Form</button>
      </div>`;
  }

  return `
    <section class="reversal-box" data-reversal-state="${state}">
      <div class="reversal-head">
        <div><span class="reversal-title">Reversal Workflow</span><span class="reversal-sub">POST /v1/entries/${entry.id}/reverse</span></div>
        <span class="pill ${badgeClass}">${badgeLabel}</span>
      </div>
      <div class="reversal-body">${bodyHtml}</div>
    </section>`;
};
