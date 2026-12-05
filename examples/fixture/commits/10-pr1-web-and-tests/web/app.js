(function initLedgerConsole() {
  const ns = window.AcmeLedger;
  const baseData = ns.SAMPLE_DATA;

  function parseInitialState() {
    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const raw = params.get('state') || hashParams.get('state') || 'idle';
    if (raw === 'accounts') {
      return { tab: 'accounts', machine: ns.ReversalMachine.createPreset('idle'), selectedEntryId: 'je_1004' };
    }
    if (raw === 'entry-detail') {
      return { tab: 'journal', machine: ns.ReversalMachine.createPreset('idle'), selectedEntryId: 'je_1002' };
    }
    const machine = ns.ReversalMachine.createPreset(raw === 'overview' ? 'idle' : raw);
    return { tab: 'journal', machine, selectedEntryId: machine.entryId };
  }

  const uiState = parseInitialState();

  function buildViewData() {
    const entries = baseData.entries.map((e) => ({ ...e, lines: e.lines.map((l) => ({ ...l })) }));
    const outbox = baseData.outbox.map((o) => ({ ...o }));
    const auditLogs = baseData.auditLogs.map((a) => ({ ...a }));
    const m = uiState.machine;

    if (m.state === 'succeeded' || m.state === 'deferred') {
      const target = entries.find((e) => e.id === m.entryId);
      if (target) {
        target.lifecycleState = 'reversed';
        target.reversedByEntryId = m.result.reversalEntryId;
        entries.unshift({
          id: m.result.reversalEntryId,
          reference: m.result.reversalRef,
          description: `Reversal of ${target.reference} (${m.reasonCode})`,
          currency: target.currency,
          lifecycleState: 'reversal',
          reversedByEntryId: null,
          postedAt: '2026-10-07 10:05 UTC',
          createdByClientId: 'cli_treasury_01',
          lines: target.lines.map((l) => ({
            ...l,
            direction: l.direction === 'debit' ? 'credit' : 'debit',
            memo: `Reversal of ${target.reference}: ${l.memo}`,
          })),
        });
        outbox.unshift({ id: m.result.outboxEventId, eventType: 'journal.entry.reversed', aggregateId: m.result.reversalId, status: 'pending' });
        auditLogs.unshift({
          id: m.result.auditLogId,
          actorClientId: 'cli_treasury_01',
          action: m.state === 'deferred' ? 'webhook.deferred' : 'entry.reversed',
          resourceId: target.id,
          createdAt: '2026-10-07 10:05 UTC',
        });
      }
    }
    return { accounts: baseData.accounts, entries, outbox, auditLogs };
  }

  function renderKpis(data) {
    let cashBalance = 0;
    for (const entry of data.entries) {
      for (const line of entry.lines) {
        if (line.accountId !== 'acct_1010') continue;
        cashBalance += line.direction === 'debit' ? line.amountCents : -line.amountCents;
      }
    }
    const pendingOutbox = data.outbox.filter((evt) => evt.status === 'pending').length;
    const publishedOutbox = data.outbox.filter((evt) => evt.status === 'published').length;
    const reversedCount = data.entries.filter((e) => e.lifecycleState === 'reversed').length;

    const el = document.getElementById('kpi-strip');
    el.innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Operating Cash (1010)</span>
        <span class="kpi-value">${ns.formatCents(cashBalance)}</span>
        <span class="kpi-detail">Active USD asset account</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Journal Entries</span>
        <span class="kpi-value">${data.entries.length}</span>
        <span class="kpi-detail">${reversedCount} reversed, all lines balanced</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Trial Balance Delta</span>
        <span class="kpi-value">$0.00</span>
        <span class="kpi-detail">Debits equal credits across ledger</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Outbox Events</span>
        <span class="kpi-value">${publishedOutbox} / ${data.outbox.length}</span>
        <span class="kpi-detail">${pendingOutbox} pending dispatch</span>
      </div>
    `;
  }

  function bindReversalHandlers(content) {
    content.querySelector('[data-action="submit-reversal"]')?.addEventListener('click', () => {
      const key = (document.getElementById('rev-key')?.value || '').trim();
      const note = (document.getElementById('rev-note')?.value || '').trim();
      const next = key.length < 8 || !note ? 'validating' : uiState.selectedEntryId === 'je_1005' ? 'failed' : 'succeeded';
      uiState.machine = ns.ReversalMachine.createPreset(next);
      if (next !== 'failed') uiState.machine.entryId = uiState.selectedEntryId;
      render();
    });
    content.querySelector('[data-action="retry-webhook"]')?.addEventListener('click', () => {
      uiState.machine = ns.ReversalMachine.createPreset('succeeded');
      render();
    });
    content.querySelector('[data-action="reset-key"]')?.addEventListener('click', () => {
      uiState.machine = { ...ns.ReversalMachine.createPreset('idle'), idempotencyKey: 'idem-rev-je1004-02' };
      render();
    });
    content.querySelector('[data-action="edit-reversal"]')?.addEventListener('click', () => {
      uiState.machine = { ...ns.ReversalMachine.createPreset('idle'), entryId: uiState.selectedEntryId };
      render();
    });
  }

  function render() {
    const data = buildViewData();
    renderKpis(data);

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === uiState.tab);
    });

    const content = document.getElementById('main-content');
    const accountsById = new Map(data.accounts.map((a) => [a.id, a]));

    if (uiState.tab === 'accounts') {
      content.innerHTML = ns.renderAccountsView(data.accounts, data.entries);
      return;
    }

    const selectedEntry = data.entries.find((e) => e.id === uiState.selectedEntryId) || data.entries[0];

    content.innerHTML = `
      <div class="split-grid">
        ${ns.renderJournalTable(data.entries, selectedEntry.id)}
        ${ns.renderEntryInspector(selectedEntry, accountsById, data.auditLogs, data.outbox, uiState.machine)}
      </div>
    `;

    content.querySelectorAll('tr[data-entry-id]').forEach((row) => {
      row.addEventListener('click', () => {
        uiState.selectedEntryId = row.dataset.entryId;
        uiState.machine = { ...ns.ReversalMachine.createPreset('idle'), entryId: uiState.selectedEntryId };
        render();
      });
    });
    bindReversalHandlers(content);
  }

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.tab = btn.dataset.nav;
      render();
    });
  });

  render();
})();
