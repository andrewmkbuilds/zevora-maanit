// Built-in analyst: plain calculations on your own entries, in your browser. Not an AI model.
const group = (list, key) => list.reduce((o, t) => (o[key(t)] = (o[key(t)] || 0) + t.cents, o), {});
const ranked = o => Object.entries(o).sort((a, b) => b[1] - a[1]);
const pct = (a, b) => b ? `${a >= b ? 'up' : 'down'} ${Math.abs((a - b) / b * 100).toFixed(0)}%` : 'with nothing earlier to compare';
function facts(list) {
  const spend = list.filter(t => t.type === 'expense'), inc = sum(list, 'income'), out = sum(list, 'expense');
  const months = [...new Set(list.map(t => t.date.slice(0, 7)))].sort(), cats = ranked(group(spend, t => t.category));
  const [prev, last] = months.slice(-2), of = (m, type) => sum(list.filter(t => t.date.startsWith(m)), type);
  const unusual = spend.filter(t => { const s = spend.filter(x => x.category === t.category).map(x => x.cents).sort((a, b) => a - b); return s.length >= 3 && t.cents > 2 * s[Math.floor(s.length / 2)]; });
  const biz = me.type === 'business', word = biz ? 'revenue' : 'income';
  const lines = {
    overview: inc || out ? `Across ${months.length} month(s): ${word} ${money(inc)}, expenses ${money(out)}, ${biz ? 'net profit' : 'left over'} ${money(inc - out)}${inc ? ` (${((inc - out) / inc * 100).toFixed(0)}% of ${word})` : ''}.` : 'There are no entries in this period.',
    top: cats.length ? `Largest expense areas: ${cats.slice(0, 3).map(([k, v]) => `${k} ${money(v)} (${(v / out * 100).toFixed(0)}%)`).join(', ')}.` : 'No expenses recorded.',
    change: last ? `${last} compared with ${prev}: expenses ${pct(of(last, 'expense'), of(prev, 'expense'))}, ${word} ${pct(of(last, 'income'), of(prev, 'income'))}.` : 'Add entries from at least two months to compare them.',
    unusual: unusual.length ? `Unusually large: ${unusual.slice(0, 3).map(t => `${t.category} ${money(t.cents)} on ${t.date}`).join('; ')}.` : 'No unusually large expenses found.',
    forecast: months.length ? `If your average holds, next month's ${biz ? 'net profit' : 'balance change'} would be about ${money((inc - out) / months.length)}. This is an estimate, not a guarantee.` : 'Add entries to get an estimate.'
  };
  if (last) {
    const now = group(spend.filter(t => t.date.startsWith(last)), t => t.category), before = group(spend.filter(t => t.date.startsWith(prev)), t => t.category);
    const up = ranked(Object.fromEntries(Object.keys(now).map(k => [k, now[k] - (before[k] || 0)])))[0];
    if (up && up[1] > 0) lines.change += ` Biggest increase: ${up[0]}, up ${money(up[1])}.`;
    if (last === new Date().toISOString().slice(0, 7)) lines.change += ' This month is not finished yet.';
  }
  return { lines, cats, months, out };
}
function analyse(list) { $('#insights').replaceChildren(...Object.values(facts(list).lines).map(t => el('li', t))); }
function answer(q) {
  q = q.toLowerCase();
  const n = +(q.match(/(\d+)\s*month/) || [])[1];
  const d = new Date(), from = n ? new Date(Date.UTC(d.getFullYear(), d.getMonth() - n + 1, 1)).toISOString().slice(0, 10) : '';
  const f = facts(me.tx.filter(t => t.date >= from)), L = f.lines;
  const cat = f.cats.find(([k]) => q.includes(k.toLowerCase()));
  if (cat) return `${cat[0]}: ${money(cat[1])} in total, ${(cat[1] / f.out * 100).toFixed(0)}% of expenses.`;
  if (/why|chang|increas|decreas|compar|trend/.test(q)) return `${L.change} ${L.top}`;
  if (/unusual|strange|anomal/.test(q)) return L.unusual;
  if (/forecast|predict|next|future/.test(q)) return me.plan === 'free' ? 'Forecasts are on the paid plans.' : L.forecast;
  if (/invoice|bill|owe|overdue|receivable|payable/.test(q)) { const o = me.invoices.filter(i => !i.paid), t = k => money(o.filter(i => i.kind === k).reduce((n, i) => n + i.cents, 0)); return `Owed to you: ${t('receivable')}. You owe: ${t('payable')}. Overdue items: ${o.filter(i => i.due < new Date().toISOString().slice(0, 10)).length}.`; }
  if (/goal/.test(q)) return me.goals.length ? me.goals.map(g => `${g.name}: ${(g.saved / g.target * 100).toFixed(0)}% saved, ${money(Math.max(0, g.target - g.saved))} to go.`).join(' ') : 'You have no savings goals yet.';
  if (/risk|attention|health|perform|overview|summar/.test(q)) return `${L.overview} ${L.change} ${L.unusual}`;
  if (/spend|spent|expense|money go|categor/.test(q)) return `${L.overview} ${L.top}`;
  if (/sav|income|revenue|profit|cash|balance|how much/.test(q)) return L.overview;
  return 'I can answer about spending, income, profit, changes between months, categories, unusual expenses, forecasts, goals or an overview.';
}
