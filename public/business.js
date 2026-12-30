// Invoices, bills and the printable report
const today = () => new Date().toISOString().slice(0, 10);
function business() {
  const biz = me.type === 'business';
  $('#invoices').hidden = !biz || me.plan === 'free';
  const open = me.invoices.filter(i => !i.paid), total = k => open.filter(i => i.kind === k).reduce((n, i) => n + i.cents, 0);
  const late = open.filter(i => i.due < today());
  $('#owed').textContent = `Owed to you: ${money(total('receivable'))}. You owe: ${money(total('payable'))}. Overdue items: ${late.length}.`;
  $('#invlist').replaceChildren(...[...me.invoices].sort((a, b) => (!!a.paid - !!b.paid) || a.due.localeCompare(b.due)).map(i => {
    const state = i.paid ? 'Paid ' + i.paid : i.due < today() ? 'OVERDUE' : 'Due ' + i.due;
    const act = async (a, data) => { await api(a, data); await refresh(); };
    return el('div', null, el('p', `${i.kind === 'receivable' ? 'Invoice to' : 'Bill from'} ${i.party} ${i.number} · ${money(i.cents)} · ${state}`),
      button(i.paid ? 'Mark unpaid' : 'Mark paid', () => act('invoicePaid', { id: i.id, paid: !i.paid })),
      ...(i.paid ? [] : [button('Delete', () => act('deleteInvoice', { id: i.id }), true)]));
  }));
}
function report() {
  const list = filtered(), biz = me.type === 'business';
  const rows = l => Object.entries(l.reduce((o, t) => (o[t.category] = (o[t.category] || 0) + t.cents, o), {})).sort((a, b) => b[1] - a[1]);
  const table = (title, data) => { const t = el('table', null, el('caption', title)); for (const [k, v] of data) t.append(el('tr', null, el('td', k), el('td', typeof v === 'number' ? money(v) : v))); return t; };
  const income = list.filter(t => t.type === 'income'), spend = list.filter(t => t.type === 'expense');
  const cogs = spend.filter(t => t.category.toLowerCase() === 'cost of sales'), running = spend.filter(t => !cogs.includes(t));
  const inc = sum(list, 'income'), out = sum(list, 'expense'), gross = inc - sum(cogs, 'expense');
  const pc = v => inc ? (v / inc * 100).toFixed(1) + '%' : 'n/a';
  const summary = biz ? [['Revenue', inc], ['Cost of sales', sum(cogs, 'expense')], ['Gross profit', gross], ['Operating expenses', sum(running, 'expense')], ['Net profit', inc - out], ['Gross margin', pc(gross)], ['Net margin', pc(inc - out)]] : [['Income', inc], ['Expenses', out], ['Savings', inc - out]];
  const months = [...new Set(list.map(t => t.date.slice(0, 7)))].sort();
  const flow = months.map(m => { const l = list.filter(t => t.date.startsWith(m)); return [m, `In ${money(sum(l, 'income'))} · Out ${money(sum(l, 'expense'))} · Net ${money(sum(l, 'income') - sum(l, 'expense'))}`]; });
  $('#print').replaceChildren(el('h1', biz ? 'Profit and loss report' : 'Financial report'),
    el('p', `${me.name} · ${$('#period').selectedOptions[0].text} · prepared ${today()}${$('#ftype').value || $('#find').value ? ' · FILTERED entries only' : ''}`),
    table('Summary', summary), table(biz ? 'Revenue by category' : 'Income by category', rows(income)), table('Expenses by category', rows(spend)), table('Cash flow by month', flow),
    el('p', 'Management estimate from the entries in Zevora, on a cash basis. These are not audited accounts.'));
  window.print();
}
submit('#invoice', async (f, d) => { await api('invoice', d); f.reset(); await refresh(); });
$('#pdf').onclick = report;
