// Saved conversations, charts with answers, and market indicators
function chat() {
  $('#history').replaceChildren(...me.chat.slice().reverse().map(m => el('div', null, el('p', `${m.at.slice(0, 10)} · ${m.ai ? 'AI' : 'Built-in'} · You asked: ${m.q}`), el('p', m.a))));
  $('#clear').hidden = !me.chat.length;
  $('#market').hidden = !(me.type === 'business' && me.plan !== 'free');
}
function answerChart(q) {
  const cat = me.tx.map(t => t.category).find(c => q.toLowerCase().includes(c.toLowerCase()));
  const list = cat ? me.tx.filter(t => t.category === cat) : me.tx;
  const months = [...new Set(list.map(t => t.date.slice(0, 7)))].sort().slice(-6);
  const of = type => months.map(m => sum(list.filter(t => t.date.startsWith(m)), type));
  const series = [{ name: 'expenses', values: of('expense'), color: '#8b8d91' }];
  if (!cat) series.unshift({ name: me.type === 'business' ? 'revenue' : 'income', values: of('income'), color: '#d9b88a' });
  $('#answer-title').textContent = `${cat || 'All entries'}: last ${months.length} recorded month(s)`;
  bars('#answer-chart', months, series);
}
$('#clear').onclick = async () => { try { await api('clearChat', {}); await refresh(); } catch (e) { say(e.message); } };
$('#load-market').onclick = async () => {
  try {
    say('Loading…');
    const d = await api('market&country=' + $('#country').value);
    $('#indicators').replaceChildren(...d.indicators.map(i => {
      const max = Math.max(...i.points.map(p => Math.abs(p[1])), 1);
      return el('div', null, el('h3', i.name), ...(i.points.length ? i.points.map(([year, v]) => { const p = el('progress'); p.max = max; p.value = Math.abs(v); return el('div', null, el('p', `${year}: ${v.toFixed(1)}%`), p); }) : [el('p', 'No data available.')]), el('p', `World Bank series updated ${i.updated}`));
    }));
    $('#source').textContent = `Source: World Bank Open Data (CC BY 4.0). Annual figures that can lag by a year or more. Fetched ${d.fetched.slice(0, 16).replace('T', ' ')} UTC.`;
    say('');
  } catch (e) { say(e.message); }
};
