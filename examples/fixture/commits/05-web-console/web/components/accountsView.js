window.AcmeLedger = window.AcmeLedger || {};

window.AcmeLedger.renderAccountsView = function renderAccountsView(accounts, entries) {
  const { formatCents } = window.AcmeLedger;
  const debitNormal = new Set(['asset', 'expense']);

  const totals = new Map();
  for (const account of accounts) {
    totals.set(account.id, { debits: 0, credits: 0 });
  }
  for (const entry of entries) {
    for (const line of entry.lines) {
      const bucket = totals.get(line.accountId);
      if (!bucket) continue;
      if (line.direction === 'debit') bucket.debits += line.amountCents;
      else bucket.credits += line.amountCents;
    }
  }

  const rows = accounts
    .map((account) => {
      const bucket = totals.get(account.id) || { debits: 0, credits: 0 };
      const balance = debitNormal.has(account.accountType)
        ? bucket.debits - bucket.credits
        : bucket.credits - bucket.debits;
      const badgeClass =
        account.status === 'active'
          ? 'pill-emerald'
          : account.status === 'frozen'
            ? 'pill-amber'
            : 'pill-neutral';
      return `
        <tr>
          <td class="mono">${account.code}</td>
          <td>${account.name}</td>
          <td><span class="pill pill-neutral">${account.accountType}</span></td>
          <td><span class="pill ${badgeClass}">${account.status}</span></td>
          <td class="num">${formatCents(bucket.debits)}</td>
          <td class="num">${formatCents(bucket.credits)}</td>
          <td class="num"><strong>${formatCents(balance)}</strong></td>
        </tr>
      `;
    })
    .join('');

  return `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Chart of Accounts</h2>
          <span class="panel-subtitle">Normal balances computed from all posted entry lines</span>
        </div>
        <span class="pill pill-neutral">${accounts.length} Accounts</span>
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Account Name</th>
            <th>Type</th>
            <th>Status</th>
            <th class="num">Debits</th>
            <th class="num">Credits</th>
            <th class="num">Balance</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
};
