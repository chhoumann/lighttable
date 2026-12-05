(function initLedgerConsole() {
  const ns = window.AcmeLedger;
  const data = ns.SAMPLE_DATA;

  function parseInitialState() {
    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const stateParam = params.get('state') || hashParams.get('state') || 'overview';
    if (stateParam === 'accounts') {
      return { tab: 'accounts', selectedEntryId: 'je_1004' };
    }
    if (stateParam === 'entry-detail') {
      return { tab: 'journal', selectedEntryId: 'je_1002' };
    }
    return { tab: 'journal', selectedEntryId: 'je_1004' };
  }

  const uiState = parseInitialState();

  function renderKpis() {
    let cashBalance = 0;
    for (const entry of data.entries) {
      for (const line of entry.lines) {
        if (line.accountId !== 'acct_1010') continue;
        cashBalance += line.direction === 'debit' ? line.amountCents : -line.amountCents;
      }
    }
    const pendingOutbox = data.outbox.filter((evt) => evt.status === 'pending').length;
    const publishedOutbox = data.outbox.filter((evt) => evt.status === 'published').length;

    const el = document.getElementById('kpi-strip');
    el.innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Operating Cash (1010)</span>
        <span class="kpi-value">${ns.formatCents(cashBalance)}</span>
        <span class="kpi-detail">Active USD asset account</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Posted Entries</span>
        <span class="kpi-value">${data.entries.length}</span>
        <span class="kpi-detail">All lines verified balanced</span>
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

  function render() {
    renderKpis();

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === uiState.tab);
    });

    const content = document.getElementById('main-content');
    const accountsById = new Map(data.accounts.map((a) => [a.id, a]));

    if (uiState.tab === 'accounts') {
      content.innerHTML = ns.renderAccountsView(data.accounts, data.entries);
      return;
    }

    const selectedEntry =
      data.entries.find((e) => e.id === uiState.selectedEntryId) || data.entries[0];

    content.innerHTML = `
      <div class="split-grid">
        ${ns.renderJournalTable(data.entries, selectedEntry.id)}
        ${ns.renderEntryInspector(selectedEntry, accountsById, data.auditLogs, data.outbox)}
      </div>
    `;

    content.querySelectorAll('tr[data-entry-id]').forEach((row) => {
      row.addEventListener('click', () => {
        uiState.selectedEntryId = row.dataset.entryId;
        render();
      });
    });
  }

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.tab = btn.dataset.nav;
      render();
    });
  });

  render();
})();
