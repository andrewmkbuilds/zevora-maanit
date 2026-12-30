const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs, text) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text) e.textContent = text; return e; }
function bars(sel, labels, series) {
  if (!labels.length) return $(sel).replaceChildren(el('p', 'No data for this period.'));
  const root = svg('svg', { viewBox: '0 0 320 180' }), all = series.flatMap(s => s.values);
  const top = Math.max(0, ...all), low = Math.min(0, ...all), scale = 140 / (top - low || 1), zero = 10 + top * scale, w = 320 / labels.length;
  labels.forEach((l, i) => {
    series.forEach((s, j) => {
      const v = s.values[i], bw = w * .8 / series.length, tip = `${l} ${s.name}: ${money(v)}`;
      const r = svg('rect', { x: i * w + w * .1 + j * bw, y: v > 0 ? zero - v * scale : zero, width: bw, height: Math.abs(v) * scale, fill: v < 0 ? '#d9756c' : s.color });
      r.append(svg('title', {}, tip)); r.onmouseenter = r.onclick = () => $('#tip').textContent = tip;
      root.append(r);
    });
    if (i % Math.ceil(labels.length / 6) === 0) root.append(svg('text', { x: i * w + w / 2, y: 172, 'text-anchor': 'middle' }, l.slice(2)));
  });
  root.append(svg('line', { x1: 0, x2: 320, y1: zero, y2: zero, stroke: '#6b604c' }));
  $(sel).replaceChildren(root);
}
function filtered() {
  const n = +$('#period').value, d = new Date();
  const from = n > 100 ? '' : new Date(Date.UTC(d.getFullYear(), d.getMonth() - n + 1, 1)).toISOString().slice(0, 10);
  const q = $('#find').value.toLowerCase(), type = $('#ftype').value;
  return me.tx.filter(t => t.date >= from && (!type || t.type === type) && t.category.toLowerCase().includes(q)).sort((a, b) => b.date.localeCompare(a.date));
}
function draw() {
  const list = filtered(), biz = me.type === 'business', inc = sum(list, 'income'), out = sum(list, 'expense');
  const months = [...new Set(list.map(t => t.date.slice(0, 7)))].sort();
  const by = type => months.map(m => sum(list.filter(t => t.date.startsWith(m)), type));
  const i = by('income'), o = by('expense'), net = i.map((v, k) => v - o[k]);
  let run = 0; const balance = net.map(v => run += v);
  const stats = [[biz ? 'Revenue' : 'Income', money(inc)], ['Expenses', money(out)], [biz ? 'Net profit' : 'Savings', money(inc - out)]];
  if (biz) {
    const [p, c] = i.slice(-2);
    stats.push(['Profit margin', inc ? ((inc - out) / inc * 100).toFixed(1) + '%' : 'n/a'], ['Revenue vs prior recorded month', c !== undefined && p ? ((c - p) / p * 100).toFixed(1) + '%' : 'n/a']);
  }
  if (me.plan !== 'free' && !biz) stats.push(['Household spending', money(sum(list.filter(t => t.household), 'expense'))]);
  $('#stats').replaceChildren(...stats.map(([k, v]) => el('div', null, el('p', k), el('h2', v))));
  analyse(list);
  if (typeof chat === 'function') chat();
  if (typeof business === 'function') business();
  $('#t1').textContent = biz ? 'Revenue vs expenses' : 'Income vs expenses';
  bars('#c1', months, [{ name: biz ? 'revenue' : 'income', values: i, color: '#d9b88a' }, { name: 'expenses', values: o, color: '#8b8d91' }]);
  bars('#c2', months, [{ name: 'net', values: net, color: '#d9b88a' }]);
  bars('#c3', months, [{ name: 'balance', values: balance, color: '#e8e4dc' }]);
  const cats = {}; for (const t of list) if (t.type === 'expense') cats[t.category] = (cats[t.category] || 0) + t.cents;
  $('#cats').replaceChildren(...Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => { const p = el('progress'); p.max = out; p.value = v; return el('div', null, el('p', `${k}: ${money(v)}`), p); }));
  $('#rows').replaceChildren(...list.slice(0, 100).map(t => el('div', null, el('p', `${t.date} · ${t.category} · ${t.type === 'income' ? '+' : '−'}${money(t.cents)}`),
    button('Edit', () => { const f = $('#add').elements; for (const k of ['id', 'type', 'date', 'category']) f[k].value = t[k]; f.amount.value = t.cents / 100; f.household.checked = t.household; $('#add').scrollIntoView(); }),
    button('Delete', async () => { await api('deleteTx', { id: t.id }); await refresh(); }, true))));
}
for (const id of ['#period', '#ftype', '#find']) $(id).oninput = draw;
$('#csv').onchange = async e => {
  try {
    const lines = (await e.target.files[0].text()).trim().split(/\r?\n/);
    const cells = l => l.split(',').map(x => x.trim().replace(/^"|"$/g, ''));
    const head = cells(lines.shift().toLowerCase());
    if (!['date', 'type', 'category', 'amount'].every(k => head.includes(k))) throw new Error('The first line must be: date,type,category,amount');
    await api('import', { rows: lines.map(l => { const v = cells(l), r = Object.fromEntries(head.map((k, i) => [k, v[i]])); r.type = (r.type || '').toLowerCase(); return r; }) });
    await refresh(); say(`Imported ${lines.length} entries.`);
  } catch (err) { say(err.message); }
  e.target.value = '';
};
$('#report').onclick = () => {
  const safe = s => '"' + String(s).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
  const a = el('a'); a.download = 'zevora-report.csv';
  a.href = URL.createObjectURL(new Blob([['date,type,category,amount', ...filtered().map(t => [t.date, t.type, safe(t.category), t.cents / 100].join(','))].join('\n')], { type: 'text/csv' }));
  a.click();
};
