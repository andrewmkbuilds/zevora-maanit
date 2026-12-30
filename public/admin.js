async function refresh() {
  const d = await api('adminData');
  $('#login').hidden = true; $('#panel').hidden = false;
  for (const k of ['headline', 'intro', 'email']) $('#content')[k].value = d.content[k];
  const draw = () => $('#users').replaceChildren(...d.users.filter(u => (u.name + u.email).toLowerCase().includes($('#find').value.toLowerCase())).map(u => {
    const act = async (action, value) => { await api('adminUser', { id: u.id, action, value }); await refresh(); say('Done.'); };
    const plan = el('select', null, ...(u.type === 'business' ? ['free', 'business', 'businessplus'] : ['free', 'plus', 'premium']).map(p => el('option', p))); plan.value = u.plan; plan.ariaLabel = 'Plan';
    plan.onchange = () => act('plan', plan.value).catch(e => say(e.message));
    const temp = el('input'); temp.placeholder = 'Temporary password'; temp.ariaLabel = 'Temporary password';
    const data = el('pre'), why = el('input'); why.placeholder = 'Reason for viewing data'; why.ariaLabel = why.placeholder;
    return el('div', null, el('h3', u.name), el('p', `${u.email} · ${u.entries} entries · ${u.disabled ? 'SUSPENDED' : 'active'}`), plan,
      why, button('View data', async () => { const v = await api('adminView', { id: u.id, reason: why.value }); data.textContent = v.tx.map(t => `${t.date} ${t.type} ${t.category} ${t.cents / 100}`).join('\n') + '\n' + v.goals.map(g => `Goal ${g.name} ${g.target / 100}`).join('\n'); }),
      button(u.disabled ? 'Reactivate' : 'Suspend', () => act('toggle'), true), temp, button('Reset password', () => act('reset', temp.value), true), button('Delete', () => act('delete'), true), data);
  }));
  for (const [k, v] of Object.entries(d.content.prices)) { $('#prices')[k + 'm'].value = v[0]; $('#prices')[k + 'y'].value = v[1]; }
  $('#find').oninput = draw; draw();
  $('#count').textContent = `${d.users.length} customers · ` + ['free', 'plus', 'premium', 'business', 'businessplus'].map(p => `${d.users.filter(u => u.plan === p).length} ${p}`).join(' · ');
  $('#list').replaceChildren(...d.messages.map(m => el('div', null, el('h3', m.name), el('p', m.email), el('p', m.message), button('Delete', async () => { await api('adminDeleteMessage', { id: m.id }); await refresh(); }, true))));
  $('#audit').textContent = d.audit.join('\n');
}
submit('#login', async (f, d) => { await api('adminLogin', d); f.reset(); await refresh(); });
submit('#prices', async (f, d) => { await api('adminPrices', d); say('Prices saved.'); });
submit('#content', async (f, d) => { await api('adminSave', d); say('Saved.'); });
$('#out').onclick = () => api('adminLogout', {}).then(() => location.reload()).catch(e => say(e.message));
refresh().catch(e => { if (e.status !== 401) say(e.message); });
