const PLANS = {
  personal: [['free', 'Free', ['Tracking, charts and built-in answers', '5 AI requests a month']], ['plus', 'Personal', ['Budgets and savings goals', 'Household tracking and forecasts', '100 AI requests a month']], ['premium', 'Personal Plus', ['Coming later', '500 AI requests a month']]],
  business: [['free', 'Starter', ['Revenue and expense dashboard', '5 AI requests a month']], ['business', 'Business', ['Profit and cash-flow analysis', 'Budgets and forecasts', '500 AI requests a month']], ['businessplus', 'Business Pro', ['Coming later', '2,000 AI requests a month']]]
};
function renderPlans(box, type, current, choose, prices) {
  let year = false;
  const node = (t, text) => { const e = document.createElement(t); if (text) e.textContent = text; return e; };
  const tabs = node('div'), grid = node('div'); grid.className = 'grid';
  const draw = kind => {
    shown = kind;
    [...tabs.children].forEach(b => b.setAttribute('aria-pressed', b.dataset.k === kind));
    grid.replaceChildren(...PLANS[kind].map(([id, name, features]) => {
      const price = id === 'free' ? 0 : prices[id][year ? 1 : 0], later = id === 'premium' || id === 'businessplus';
      const card = node('div'), list = node('ul'), b = node('button', id === current ? 'Your plan' : later ? 'Coming later' : price ? 'Choose ' + name : 'Start free');
      card.className = 'card plan'; features.forEach(f => list.append(node('li', f)));
      b.type = 'button'; b.disabled = id === current || later; b.onclick = () => choose(kind, id, year ? 'year' : 'month');
      card.onclick = () => { grid.querySelectorAll('.plan').forEach(x => x.classList.remove('on')); card.classList.add('on'); };
      card.append(node('h3', name), node('h2', price ? `AED ${price.toLocaleString()}/${year ? 'year' : 'month'}` : 'AED 0'), list, b);
      return card;
    }));
  };
  if (!current) for (const k in PLANS) { const b = node('button', k === 'personal' ? 'Personal' : 'Business'); b.type = 'button'; b.className = 'tab'; b.dataset.k = k; b.onclick = () => draw(k); tabs.append(b); }
  let shown = type;
  const period = node('button', 'Show annual prices'); period.type = 'button'; period.className = 'tab';
  period.onclick = () => { year = !year; period.textContent = year ? 'Show monthly prices' : 'Show annual prices'; draw(shown); };
  box.replaceChildren(tabs, period, grid); draw(type);
}
