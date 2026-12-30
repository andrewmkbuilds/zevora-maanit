const $ = s => document.querySelector(s);
const say = t => $('#status').textContent = t;
async function api(a, data) {
  const r = await fetch('/api/app?a=' + a, data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status });
  return j;
}
// textContent only: user input can never run as code
function el(tag, text, ...kids) { const e = document.createElement(tag); if (text != null) e.textContent = text; e.append(...kids); return e; }
function button(label, fn, confirm) {
  const b = el('button', label); b.type = 'button'; let armed = !confirm;
  b.onclick = async () => { if (!armed) { armed = true; b.textContent = 'Confirm ' + label.toLowerCase(); return; } try { await fn(); } catch (e) { say(e.message); } };
  return b;
}
function submit(sel, fn) {
  $(sel).onsubmit = async e => {
    e.preventDefault(); const f = e.target, b = f.querySelector('button:not([type=button])'); b.disabled = true; say('');
    try { await fn(f, Object.fromEntries(new FormData(f))); } catch (err) { say(err.message); }
    b.disabled = false;
  };
}
// reveal on scroll
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const io = new IntersectionObserver(list => list.forEach(x => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }));
  document.querySelectorAll('section .card, #auth > *').forEach((e, i) => { e.style.animationDelay = (i % 4) * 0.12 + 's'; e.classList.add('reveal'); io.observe(e); });
}
