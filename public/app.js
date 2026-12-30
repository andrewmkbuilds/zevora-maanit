let me;
const params = new URLSearchParams(location.search);
if (params.get('plan')) sessionStorage.setItem('plan', params.get('plan'));
const wanted = sessionStorage.getItem('plan');
function mode(id) { for (const k of ['signup', 'signin']) { $('#' + k).hidden = k !== id; document.querySelector(`[data-f=${k}]`).setAttribute('aria-pressed', k === id); } }
document.querySelectorAll('[data-f]').forEach(b => b.onclick = () => mode(b.dataset.f));
mode(params.get('plan') ? 'signup' : 'signin');
if (params.get('type') === 'business') $('#signup [name=type]').value = 'business';
document.querySelectorAll('#auth [type=password]').forEach(i => { const b = el('button', 'Show password'); b.type = 'button'; b.className = 'tab'; b.onclick = () => { i.type = i.type === 'password' ? 'text' : 'password'; b.textContent = i.type === 'password' ? 'Show password' : 'Hide password'; }; i.parentNode.after(b); });
$('#cancel').onclick = () => { const b = $('#cancel'); if (b.textContent !== 'Confirm cancel') return b.textContent = 'Confirm cancel'; api('cancel', {}).then(refresh).catch(e => say(e.message)); };
const money = c => 'AED ' + (c / 100).toLocaleString('en-AE', { minimumFractionDigits: 2 });
const sum = (l, type) => l.filter(t => t.type === type).reduce((n, t) => n + t.cents, 0);
async function refresh() {
  me = await api('me');
  const { prices } = await api('content');
  $('#pass').hidden = me.google;
  if (me.google) { const i = $('#close [name=password]'); i.type = 'text'; i.parentNode.firstChild.textContent = 'Type DELETE to confirm'; }
  $('#auth').hidden = true; $('#dash').hidden = false;
  draw();
  document.querySelectorAll('[data-paid]').forEach(e => e.hidden = me.plan === 'free');
  $('#house').hidden = me.plan === 'free';
  const month = new Date().toISOString().slice(0, 7);
  $('#budgets').replaceChildren(...Object.entries(me.budgets).map(([k, limit]) => {
    const used = sum(me.tx.filter(t => t.date.startsWith(month) && t.category.toLowerCase() === k.toLowerCase()), 'expense'), p = el('progress'); p.max = limit; p.value = used;
    const note = used > limit ? `Over budget by ${money(used - limit)}` : used >= limit * 0.8 ? 'Close to the limit' : 'On track';
    return el('div', null, el('p', `${k}: ${money(used)} of ${money(limit)}. ${note}.`), p, button('Remove', async () => { await api('budget', { category: k, amount: 0 }); await refresh(); }, true));
  }));
  $('#goals').replaceChildren(...me.goals.map(g => { const p = el('progress'); p.max = g.target; p.value = g.saved; return el('div', null, el('p', `${g.name}: ${money(g.saved)} of ${money(g.target)}`), p, button('Delete', async () => { await api('deleteGoal', { id: g.id }); await refresh(); }, true)); }));
  $('#consent').checked = me.consent;
  $('#consent').parentNode.hidden = !me.ai;
  renderPlans($('#plans-box'), me.type, me.plan, async (_, plan, period) => { if (plan === 'free') return say('To go back to free, cancel your subscription.'); try { say('Opening secure checkout…'); location.href = (await api('checkout', { plan, period })).url; } catch (e) { say(e.message); } }, prices);
  $('#cancel').hidden = !me.sub;
  $('#billing').textContent = me.billing ? (wanted && wanted !== me.plan && wanted !== 'free' ? 'Press Choose on your selected plan to pay.' : '') : 'Online payment is not switched on yet.';
  $('#used').textContent = !me.ai ? 'Answered from your own entries. No data is sent anywhere else.' : `${me.aiUsed} of ${me.aiLimit} AI questions used this month.`;
}
submit('#signin', async (f, d) => { await api('signin', d); f.reset(); await refresh(); });
submit('#signup', async (f, d) => { await api('signup', d); f.reset(); await refresh(); });
submit('#add', async (f, d) => { await api('addTx', d); f.elements.amount.value = ''; f.elements.id.value = ''; await refresh(); });
submit('#budget', async (f, d) => { await api('budget', d); f.reset(); await refresh(); });
submit('#goal', async (f, d) => { await api('addGoal', d); f.reset(); await refresh(); });
submit('#forecast', async (f, d) => {
  const months = [...new Set(me.tx.map(t => t.date.slice(0, 7)))].length;
  if (!months) return say('Add some entries first.');
  const net = (sum(me.tx, 'income') - sum(me.tx, 'expense')) / months + (d.salary - d.rent) * 100;
  $('#result').textContent = `Estimate: ${money(net)} a month, ${money(net * d.months)} over ${d.months} months, based on ${months} month(s) of entries.`;
});
submit('#ai', async (f, d) => {
  if (!me.ai || !me.consent) { const a = answer(d.question); $('#answer').textContent = a + ' (Built-in analysis)'; answerChart(d.question); await api('saveChat', { q: d.question, a }); me = await api('me'); chat(); return; }
  $('#answer').textContent = 'Thinking…';
  try { $('#answer').textContent = (await api('ask', d)).answer; answerChart(d.question); me = await api('me'); chat(); } catch (e) { $('#answer').textContent = answer(d.question) + ' (Built-in analysis)'; throw e; }
});
submit('#pass', async (f, d) => { await api('password', d); f.reset(); say('Password changed.'); });
submit('#close', async (f, d) => { await api('deleteAccount', d); location.reload(); });
$('#consent').onchange = e => api('consent', { on: e.target.checked }).then(refresh).catch(x => say(x.message));
$('#out').onclick = () => api('signout', {}).then(() => location.reload()).catch(e => say(e.message));
$('#add [name=date]').value = new Date().toISOString().slice(0, 10);
addEventListener('DOMContentLoaded', () => !token && refresh().then(async () => { if (params.get('paid')) { await api('confirm', { session: params.get('paid') }); history.replaceState(null, '', '/app'); await refresh(); say('Payment confirmed. Your plan is active.'); } }).catch(e => { if (e.status !== 401) say(e.message); }));
const why = { google: 'Google sign-in failed. Try again.', exists: 'That email already has an account. Sign in with your password.', suspended: 'This account is suspended.', unavailable: 'Google sign-in is not set up yet.' }[new URLSearchParams(location.search).get('error')];
if (why) say(why);
$('#lost').onclick = () => { $('#forgot').hidden = !$('#forgot').hidden; };
submit('#forgot', async (f, d) => { await api('forgot', d); f.reset(); say('If that email has a password account, a reset link is on its way.'); });
const token = new URLSearchParams(location.hash.slice(1)).get('reset');
if (token) { history.replaceState(null, '', '/app'); $('#auth').hidden = true; $('#reset').hidden = false; }
submit('#reset', async (f, d) => { await api('reset', { ...d, token }); f.hidden = true; $('#auth').hidden = false; mode('signin'); say('Password changed. Sign in with the new one.'); });
