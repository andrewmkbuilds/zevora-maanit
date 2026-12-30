fetch('/api/app?a=content').then(r => r.ok ? r.json() : Promise.reject()).catch(() => ({ headline: 'Your money, understood', intro: 'AI-assisted personal finance.' })).then(c => {
  $('#headline').textContent = c.headline; $('#intro').textContent = c.intro;
  if (c.email) $('#form h2').textContent = 'Contact us: ' + c.email;
});
api('content').then(c => renderPlans($('#plans-box'), 'personal', null, (type, plan) => location.href = `/app?type=${type}&plan=${plan}`, c.prices)).catch(() => $('#plans-box').textContent = 'Plans are unavailable right now.');
$('#form').onsubmit = async e => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector('button');
  btn.disabled = true; $('#status').textContent = 'Sending…';
  try {
    const r = await fetch('/api/app?a=contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(f))) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    f.reset(); $('#status').textContent = 'Message sent. Thank you.';
  } catch (err) { $('#status').textContent = err.message; }
  btn.disabled = false;
};
