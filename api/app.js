const c = require('crypto'), { promisify } = require('util');
const scrypt = promisify(c.scrypt), env = process.env;
// PostgreSQL in production; plain memory only for local testing without DATABASE_URL
const pool = env.DATABASE_URL ? new (require('pg').Pool)({ connectionString: env.DATABASE_URL, max: 3 }) : null;
const mem = new Map(), memUsers = new Map();
let ready;
const migrate = () => ready ||= pool.query(`
  CREATE TABLE IF NOT EXISTS kv (k text PRIMARY KEY, v jsonb NOT NULL, expires timestamptz);
  CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY, data text NOT NULL);
  CREATE TABLE IF NOT EXISTS transactions (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, data text NOT NULL);
  CREATE INDEX IF NOT EXISTS transactions_user ON transactions(user_id);`).catch(e => { ready = null; throw e; });
async function tx(fn) {
  await migrate(); const q = await pool.connect();
  try { await q.query('BEGIN'); const r = await fn(q); await q.query('COMMIT'); return r; }
  catch (e) { await q.query('ROLLBACK'); throw e; }
  finally { q.release(); }
}
// small key/value operations: indexes, rate limits, locks, messages, audit log
function apply(m, [op, k, a, ...x]) {
  const v = m.get(k)?.v, l = v || [], ttl = s => Date.now() + s * 1000;
  const set = (n, exp = m.get(k)?.exp) => (m.set(k, { v: n, exp }), 1);
  return {
    GET: () => v ?? null,
    SET: () => { if (x.includes('NX') && v !== undefined) return null; set(a, x.includes('EX') ? ttl(x[x.indexOf('EX') + 1]) : undefined); return 'OK'; },
    DEL: () => +m.delete(k), INCR: () => (set(+(v || 0) + 1), m.get(k).v), EXPIRE: () => set(v, ttl(a)),
    LPUSH: () => set([a, ...l]), LRANGE: () => l.slice(a, x[0] + 1), LTRIM: () => set(l.slice(a, x[0] + 1)),
    LREM: () => set(l.filter(i => i !== x[0])), SADD: () => set([...new Set([...l, a])]),
    SREM: () => set(l.filter(i => i !== a)), SMEMBERS: () => l
  }[op]();
}
async function db(...cmd) {
  const k = cmd[1];
  if (!pool) {
    if (env.VERCEL) throw new Error('database not configured');
    if (mem.get(k)?.exp < Date.now()) mem.delete(k);
    return apply(mem, cmd);
  }
  return tx(async q => {
    await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [k]);
    const row = (await q.query('SELECT v, expires FROM kv WHERE k=$1 AND (expires IS NULL OR expires > now())', [k])).rows[0];
    const m = new Map(row ? [[k, { v: row.v, exp: row.expires?.getTime() }]] : []);
    const result = apply(m, cmd), next = m.get(k);
    if (!['GET', 'LRANGE', 'SMEMBERS'].includes(cmd[0])) {
      if (!next) await q.query('DELETE FROM kv WHERE k=$1', [k]);
      else await q.query('INSERT INTO kv VALUES($1,$2,$3) ON CONFLICT (k) DO UPDATE SET v=$2, expires=$3', [k, JSON.stringify(next.v), next.exp ? new Date(next.exp) : null]);
    }
    return result;
  });
}
// AES-256-GCM: everything personal is encrypted before it reaches the database
const key = () => Buffer.from(env.DATA_KEY, 'hex');
function seal(obj, aad) {
  const iv = c.randomBytes(12), e = c.createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(aad));
  const d = Buffer.concat([e.update(JSON.stringify(obj)), e.final()]);
  return Buffer.concat([iv, e.getAuthTag(), d]).toString('base64');
}
function open(s, aad) {
  const b = Buffer.from(s, 'base64'), d = c.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)).setAAD(Buffer.from(aad));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]));
}
const hmac = s => c.createHmac('sha256', env.SESSION_SECRET).update(s).digest('base64url');
const sha = s => c.createHash('sha256').update(String(s)).digest();
const same = (a, b) => c.timingSafeEqual(sha(a), sha(b));
const str = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const cents = v => { const n = Math.round(Number(v) * 100); if (!(n > 0 && n < 1e12)) fail(400, 'Enter an amount above zero.'); return n; };
const fail = (code, msg) => { throw Object.assign(new Error(msg), { code }); };
const AI_LIMIT = { free: 5, plus: 100, premium: 500, business: 500, businessplus: 2000 };
// [monthly, annual] in AED; the admin can change these. Plans marked future cannot be bought yet.
const PRICES = { plus: [29, 290], premium: [59, 590], business: [149, 1490], businessplus: [399, 3990] };
const FUTURE = ['premium', 'businessplus'];
const prices = async () => ({ ...PRICES, ...JSON.parse(await db('GET', 'pricing') || '{}') });
const DEFAULTS = { headline: 'Your money, understood', intro: 'AI-assisted tracking, forecasting and savings planning for you and your household.', email: '' };

// customers and their transactions live in separate tables, each row encrypted and bound to its owner
async function load(id) {
  if (!pool) { const s = memUsers.get(id); return s && open(s, 'user:' + id); }
  if (!/^[0-9a-f-]{36}$/.test(id)) return;
  await migrate();
  const row = (await pool.query('SELECT data FROM users WHERE id=$1', [id])).rows[0];
  if (!row) return;
  const u = open(row.data, 'user:' + id), rows = (await pool.query('SELECT id, data FROM transactions WHERE user_id=$1', [id])).rows;
  u.tx = rows.map(r => open(r.data, `tx:${id}:${r.id}`));
  Object.defineProperty(u, 'stored', { value: new Map(u.tx.map(t => [t.id, JSON.stringify(t)])) });
  return u;
}
async function save(u) {
  if (!pool) return memUsers.set(u.id, seal(u, 'user:' + u.id));
  const { tx: entries, ...profile } = u, old = u.stored || new Map();
  const changed = entries.filter(t => old.get(t.id) !== JSON.stringify(t));
  await tx(async q => {
    await q.query('INSERT INTO users VALUES($1,$2) ON CONFLICT (id) DO UPDATE SET data=$2', [u.id, seal(profile, 'user:' + u.id)]);
    await q.query('DELETE FROM transactions WHERE user_id=$1 AND NOT (id = ANY($2::uuid[]))', [u.id, entries.map(t => t.id)]);
    if (changed.length) await q.query('INSERT INTO transactions SELECT i, $1, d FROM unnest($2::uuid[], $3::text[]) AS n(i, d) ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data', [u.id, changed.map(t => t.id), changed.map(t => seal(t, `tx:${u.id}:${t.id}`))]);
  });
}
const drop = async id => { if (!pool) return memUsers.delete(id); await migrate(); await pool.query('DELETE FROM users WHERE id=$1', [id]); };
async function locked(id, fn) {
  const k = 'lock:' + id;
  if (!await db('SET', k, '1', 'NX', 'EX', 10)) fail(409, 'Busy, please try again.');
  try { const u = await load(id); if (!u) fail(404, 'Account not found.'); const r = await fn(u); if (r !== false) await save(u); return u; }
  finally { await db('DEL', k); }
}
async function limit(name, who, max, secs) {
  const k = `rl:${name}:${hmac(String(who)).slice(0, 24)}`, n = await db('INCR', k);
  if (n === 1) await db('EXPIRE', k, secs);
  if (n > max) fail(429, 'Too many attempts. Please wait and try again.');
}
async function password(p, salt = c.randomBytes(16).toString('hex')) {
  return { salt, pw: (await scrypt(p, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 1 << 26 })).toString('hex') };
}
function totp(code) {
  let bits = '';
  for (const ch of env.ADMIN_TOTP_SECRET.toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch).toString(2).padStart(5, '0');
  const k = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))), now = Math.floor(Date.now() / 30000);
  return [now - 1, now, now + 1].find(step => {
    const t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(step));
    const h = c.createHmac('sha1', k).update(t).digest(), o = h[19] & 15;
    return same(code, String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'));
  });
}
const cookie = (res, name, v, age) => res.setHeader('Set-Cookie', `${name}=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${env.VERCEL ? '; Secure' : ''}`);
function start(res, name, id, sv, secs) {
  const p = Buffer.from(JSON.stringify({ name, id, sv, exp: Date.now() + secs * 1000 })).toString('base64url');
  cookie(res, name, `${p}.${hmac(p)}`, secs);
}
function session(req, name) {
  const t = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie || '');
  const [p, sig] = t ? t[1].split('.') : [];
  if (!sig || !same(sig, hmac(p))) fail(401, 'Please sign in.');
  const s = JSON.parse(Buffer.from(p, 'base64url'));
  if (s.name !== name || Date.now() > s.exp) fail(401, 'Please sign in.');
  return s;
}
async function user(req) {
  const s = session(req, 'u'), u = await load(s.id);
  if (!u || u.disabled || u.sv !== s.sv) fail(401, 'Please sign in.');
  return u;
}
async function admin(req) {
  const s = session(req, 'a');
  if (s.sv !== +(await db('GET', 'adminVersion') || 0)) fail(401, 'Please sign in.');
}
const view = u => ({ id: u.id, name: u.name, email: u.email, plan: u.plan, disabled: u.disabled, created: u.created, consent: u.consent, google: !!u.google, type: u.type || 'personal', tx: u.tx, goals: u.goals, budgets: u.budgets || {}, chat: u.chat || [], invoices: u.invoices || [], aiUsed: u.ai.month === new Date().toISOString().slice(0, 7) ? u.ai.count : 0, aiLimit: AI_LIMIT[u.plan] });
const audit = async text => { await db('LPUSH', 'audit', `${new Date().toISOString()} ${text}`); await db('LTRIM', 'audit', 0, 499); };

const remember = (x, q, a, ai) => { x.chat = [...(x.chat || []), { q, a: a.slice(0, 3000), ai, at: new Date().toISOString() }].slice(-30); };
const SERIES = { 'FP.CPI.TOTL.ZG': 'Inflation (consumer prices)', 'NY.GDP.MKTP.KD.ZG': 'GDP growth', 'SL.UEM.TOTL.ZS': 'Unemployment' };
async function market(country) {
  if (!['ARE', 'SAU', 'IND', 'USA', 'GBR'].includes(country)) fail(400, 'Choose a country from the list.');
  const cached = await db('GET', 'market:' + country); if (cached) return JSON.parse(cached);
  const indicators = await Promise.all(Object.entries(SERIES).map(async ([code, name]) => {
    const r = await fetch(`https://api.worldbank.org/v2/country/${country}/indicator/${code}?format=json&mrnev=6`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    const j = r && r.ok && await r.json().catch(() => null);
    if (!j || !Array.isArray(j[1])) fail(502, 'Market data is unavailable right now.');
    return { name, updated: j[0].lastupdated || 'unknown', points: j[1].filter(p => typeof p.value === 'number').map(p => [p.date, p.value]).reverse() };
  }));
  const data = { indicators, fetched: new Date().toISOString() };
  await db('SET', 'market:' + country, JSON.stringify(data), 'EX', 86400);
  return data;
}
async function ask(u, question) {
  if (!env.ANTHROPIC_API_KEY) fail(503, 'The AI assistant is not set up yet.');
  if (!u.consent) fail(403, 'Turn on AI sharing first.');
  const month = new Date().toISOString().slice(0, 7);
  await locked(u.id, x => {
    if (x.ai.month !== month) x.ai = { month, count: 0 };
    if (x.ai.count >= AI_LIMIT[x.plan]) fail(429, 'Monthly AI limit reached for your plan.');
    x.ai.count++;
  });
  // only totals by month and category leave the server: no name, email or notes
  const totals = {};
  for (const t of u.tx) { const k = `${t.date.slice(0, 7)} ${t.type} ${t.category}`; totals[k] = (totals[k] || 0) + t.cents / 100; }
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 800,
      system: `You are Zevora, a ${u.type === 'business' ? 'business finance (income means revenue)' : 'personal budgeting'} assistant. Use only the AED totals given, show your calculations, say when data is missing, and do not give regulated investment advice or promise returns.`,
      messages: [...(u.chat || []).filter(m => m.ai).slice(-3).flatMap(m => [{ role: 'user', content: m.q }, { role: 'assistant', content: m.a }]), { role: 'user', content: `Totals: ${JSON.stringify(totals)}\n\nQuestion: ${question}` }] })
  });
  if (!r.ok) fail(502, 'The AI service did not respond. Try again.');
  const out = (await r.json()).content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  await locked(u.id, x => remember(x, question, out, true));
  return out;
}

// Google sign-in (OpenID Connect, code flow with state, nonce and PKCE)
async function google(a, q, req, res) {
  const id = env.GOOGLE_CLIENT_ID, secret = env.GOOGLE_CLIENT_SECRET, base = env.APP_URL;
  const secure = env.VERCEL ? '; Secure' : '';
  const g = (v, age) => `g=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secure}`;
  const go = (url, cookies) => { res.statusCode = 302; if (cookies) res.setHeader('Set-Cookie', cookies); res.setHeader('Location', url); res.setHeader('Cache-Control', 'no-store'); res.end(); };
  if (!id || !secret || !base) return go('/app?error=unavailable');
  const redirect_uri = base.replace(/\/$/, '') + '/api/app?a=googleCallback';
  await limit('google', req.headers['x-real-ip'] || req.socket.remoteAddress, 20, 900);
  if (a === 'google') {
    const s = { state: c.randomBytes(16).toString('hex'), nonce: c.randomBytes(16).toString('hex'), verifier: c.randomBytes(32).toString('base64url'), type: q.get('type') === 'business' ? 'business' : 'personal', exp: Date.now() + 600000 };
    const p = Buffer.from(JSON.stringify(s)).toString('base64url');
    return go('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: id, redirect_uri, response_type: 'code', scope: 'openid email profile', state: s.state, nonce: s.nonce, code_challenge: sha(s.verifier).toString('base64url'), code_challenge_method: 'S256', prompt: 'select_account' }), g(`${p}.${hmac(p)}`, 600));
  }
  const bad = code => go('/app?error=' + code, g('', 0));
  const [p, sig] = (/(?:^|;\s*)g=([^;]+)/.exec(req.headers.cookie || '')?.[1] || '').split('.');
  if (!sig || !same(sig, hmac(p))) return bad('google');
  const s = JSON.parse(Buffer.from(p, 'base64url'));
  if (Date.now() > s.exp || q.get('state') !== s.state || !q.get('code')) return bad('google');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code: q.get('code'), client_id: id, client_secret: secret, redirect_uri, grant_type: 'authorization_code', code_verifier: s.verifier }) });
  if (!r.ok) return bad('google');
  // the token comes straight from Google over HTTPS; its claims are still checked
  const t = JSON.parse(Buffer.from((await r.json()).id_token.split('.')[1], 'base64url'));
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(t.iss) || t.aud !== id || t.exp * 1000 < Date.now() || t.nonce !== s.nonce || !t.email_verified) return bad('google');
  const gk = 'google:' + hmac(t.sub), email = String(t.email).toLowerCase(), ek = 'email:' + hmac(email);
  let uid = await db('GET', gk), u = uid && await load(uid);
  if (!u) {
    uid = c.randomUUID();
    // never attach Google to an existing password account automatically
    if (!await db('SET', ek, uid, 'NX')) return bad('exists');
    u = { id: uid, name: str(t.name, 80) || 'Member', email, google: t.sub, ...await password(c.randomBytes(32).toString('hex')), type: s.type, plan: 'free', disabled: false, sv: 0, consent: false, created: new Date().toISOString(), tx: [], goals: [], ai: { month: '', count: 0 } };
    await save(u); await db('SADD', 'users', uid); await db('SET', gk, uid);
  }
  if (u.disabled) return bad('suspended');
  const sp = Buffer.from(JSON.stringify({ name: 'u', id: u.id, sv: u.sv, exp: Date.now() + 7200000 })).toString('base64url');
  go('/app', [g('', 0), `u=${sp}.${hmac(sp)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=7200${secure}`]);
}

const PRICE = { plus: ['personal'], premium: ['personal'], business: ['business'], businessplus: ['business'] };
// test keys only, unless STRIPE_LIVE=1 is set on purpose
const billing = () => !!env.APP_URL && /^sk_(test_|live_)/.test(env.STRIPE_SECRET_KEY || '') && (env.STRIPE_SECRET_KEY.startsWith('sk_test_') || env.STRIPE_LIVE === '1');
async function stripe(path, method = 'GET', data) {
  if (!billing()) fail(503, 'Payments are not set up yet.');
  const r = await fetch('https://api.stripe.com/v1/' + path, { method, headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY }, body: data && new URLSearchParams(data) });
  if (!r.ok) fail(502, 'The payment service did not respond. Try again.');
  return r.json();
}
async function pay(a, b, u) {
  if (a === 'checkout') {
    const p = Object.hasOwn(PRICE, b.plan) && PRICE[b.plan];
    if (FUTURE.includes(b.plan)) fail(400, 'This plan is not available yet.');
    if (!p || p[0] !== (u.type || 'personal')) fail(400, 'That plan is for a different account type.');
    if (u.plan === b.plan) fail(400, 'You already have this plan.');
    const base = env.APP_URL?.replace(/\/$/, '');
    const s = await stripe('checkout/sessions', 'POST', { mode: 'subscription', client_reference_id: u.id, customer_email: u.email, 'metadata[plan]': b.plan, success_url: base + '/app?paid={CHECKOUT_SESSION_ID}', cancel_url: base + '/app', 'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'aed', 'line_items[0][price_data][unit_amount]': String(Math.round((await prices())[b.plan][b.period === 'year' ? 1 : 0] * 100)), 'line_items[0][price_data][recurring][interval]': b.period === 'year' ? 'year' : 'month', 'line_items[0][price_data][product_data][name]': 'Zevora ' + b.plan });
    return { url: s.url };
  }
  if (a === 'confirm') {
    if (!/^cs_\w+$/.test(b.session || '')) fail(400, 'Unknown payment.');
    const s = await stripe('checkout/sessions/' + b.session);
    if (s.client_reference_id !== u.id || s.payment_status !== 'paid' || !s.subscription || !Object.hasOwn(PRICE, s.metadata.plan)) fail(400, 'Payment not completed.');
    if (u.sub === s.subscription || (u.used || []).includes(b.session)) return { ok: true };
    if (u.sub) await stripe('subscriptions/' + u.sub, 'DELETE');
    await locked(u.id, x => { x.sub = s.subscription; x.plan = s.metadata.plan; x.checked = Date.now(); x.used = [...(x.used || []), b.session].slice(-20); });
  } else {
    if (!u.sub) fail(400, 'No subscription to cancel.');
    await stripe('subscriptions/' + u.sub, 'DELETE');
    await locked(u.id, x => { delete x.sub; x.plan = 'free'; });
  }
  return { ok: true };
}
// picks up cancellations and failed renewals
async function sync(u) {
  if (!u.sub || !billing() || Date.now() - (u.checked || 0) < 6 * 3600e3) return u;
  const s = await stripe('subscriptions/' + u.sub);
  return locked(u.id, x => { x.checked = Date.now(); if (!['active', 'trialing'].includes(s.status)) { x.plan = 'free'; delete x.sub; } });
}

async function route(a, b, req, res, q) {
  if (a === 'content') return { ...DEFAULTS, ...JSON.parse(await db('GET', 'content') || '{}'), prices: await prices() };
  const ip = req.headers['x-real-ip'] || req.socket.remoteAddress;
  if (a === 'contact') {
    const m = { id: c.randomUUID(), at: new Date().toISOString(), name: str(b.name, 100), email: str(b.email, 200), message: str(b.message, 2000) };
    if (!m.name || !m.message || !m.email.includes('@')) fail(400, 'Fill in all fields.');
    await limit('contact', ip, 5, 3600);
    await db('LPUSH', 'messages', seal(m, 'message')); await db('LTRIM', 'messages', 0, 499);
    return { ok: true };
  }
  if (a === 'forgot') {
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !env.APP_URL) fail(503, 'Password reset email is not set up yet.');
    const email = str(b.email, 200).toLowerCase();
    await limit('forgot', ip, 10, 3600); await limit('forgote', email, 3, 3600);
    const id = await db('GET', 'email:' + hmac(email)), u = id && await load(id);
    if (u && !u.disabled && !u.google) {
      const token = c.randomBytes(32).toString('base64url');
      await db('SET', 'reset:' + hmac(token), { id, sv: u.sv }, 'EX', 1800);
      // the token sits after #, so it never appears in server logs
      const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ from: env.EMAIL_FROM, to: email, subject: 'Reset your Zevora password', text: `Open this link within 30 minutes to choose a new password:\n${env.APP_URL.replace(/\/$/, '')}/app#reset=${token}\n\nIf you did not ask for this, ignore this email.` }) });
      if (!r.ok) console.error('reset email failed', r.status);
    }
    return { ok: true };
  }
  if (a === 'reset') {
    await limit('reset', ip, 10, 3600);
    const key = 'reset:' + hmac(String(b.token || '')), t = await db('GET', key), pass = String(b.password || '').slice(0, 200);
    if (pass.length < 12) fail(400, 'Use a password of at least 12 characters.');
    if (!t || !await db('SET', 'used:' + key, '1', 'NX', 'EX', 1800)) fail(400, 'This link has expired. Ask for a new one.');
    const h = await password(pass);
    await locked(t.id, x => { if (x.sv !== t.sv) fail(400, 'This link has expired. Ask for a new one.'); Object.assign(x, h); x.sv++; });
    await db('DEL', key); return { ok: true };
  }
  if (a === 'signup' || a === 'signin') {
    const email = str(b.email, 200).toLowerCase(), pass = String(b.password || '').slice(0, 200);
    await limit(a, ip, 10, 900); await limit(a + 'e', email, 8, 900);
    const ek = 'email:' + hmac(email);
    let u;
    if (a === 'signup') {
      const name = str(b.name, 80);
      if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter your name and a valid email.');
      if (pass.length < 12) fail(400, 'Use a password of at least 12 characters.');
      u = { id: c.randomUUID(), name, email, type: b.type === 'business' ? 'business' : 'personal', ...await password(pass), plan: 'free', disabled: false, sv: 0, consent: false, created: new Date().toISOString(), tx: [], goals: [], ai: { month: '', count: 0 } };
      if (!await db('SET', ek, u.id, 'NX')) fail(400, 'Could not create that account. Try signing in.');
      await save(u); await db('SADD', 'users', u.id);
    } else {
      const id = await db('GET', ek); u = id && await load(id);
      const h = await password(pass, u ? u.salt : '00');
      if (!u || !same(h.pw, u.pw) || u.disabled) fail(401, 'Email or password is incorrect.');
    }
    start(res, 'u', u.id, u.sv, 7200);
    return { ok: true };
  }
  if (a === 'adminLogin') {
    await limit('admin', ip, 5, 900);
    const step = totp(String(b.code || ''));
    if (!same(b.password || '', env.ADMIN_PASSWORD) || step === undefined) fail(401, 'Wrong password or code.');
    if (!await db('SET', 'totp:' + step, '1', 'NX', 'EX', 120)) fail(401, 'Code already used. Wait for the next one.');
    start(res, 'a', 'admin', +(await db('GET', 'adminVersion') || 0), 1800);
    await audit('admin signed in'); return { ok: true };
  }

  if (a.startsWith('admin')) {
    await admin(req);
    if (a === 'adminData') {
      const users = [];
      for (const id of await db('SMEMBERS', 'users')) { const u = await load(id); if (u) users.push({ id, name: u.name, email: u.email, plan: u.plan, type: u.type, disabled: u.disabled, created: u.created, entries: u.tx.length }); }
      return { users, messages: (await db('LRANGE', 'messages', 0, 499)).map(s => open(s, 'message')), audit: await db('LRANGE', 'audit', 0, 99), content: await route('content') };
    }
    if (a === 'adminView') { const u = await load(str(b.id, 40)); if (!u) fail(404, 'Not found.'); const why = str(b.reason, 200); if (why.length < 5) fail(400, 'Enter a reason for viewing this data.'); await audit(`viewed data of ${u.id}: ${why}`); return view(u); }
    if (a === 'adminUser') {
      const id = str(b.id, 40);
      const u = await locked(id, async x => {
        if (b.action === 'plan' && b.value in AI_LIMIT) x.plan = b.value;
        else if (b.action === 'toggle') { x.disabled = !x.disabled; x.sv++; }
        else if (b.action === 'reset') { if (String(b.value).length < 12) fail(400, 'Temporary password needs 12+ characters.'); Object.assign(x, await password(String(b.value))); x.sv++; }
        else if (b.action !== 'delete') fail(400, 'Unknown action.');
      });
      if (b.action === 'delete') await remove(u);
      await audit(`${b.action} ${b.value && b.action === 'plan' ? b.value + ' ' : ''}on ${id}`);
    } else if (a === 'adminSave') {
      await db('SET', 'content', JSON.stringify({ headline: str(b.headline, 120) || DEFAULTS.headline, intro: str(b.intro, 400) || DEFAULTS.intro, email: str(b.email, 200) }));
      await audit('edited website text');
    } else if (a === 'adminPrices') {
      const p = {};
      for (const k in PRICES) { p[k] = [Number(b[k + 'm']), Number(b[k + 'y'])]; if (!p[k].every(n => n >= 1 && n <= 100000)) fail(400, 'Every price must be between 1 and 100,000.'); }
      await db('SET', 'pricing', JSON.stringify(p)); await audit('changed pricing ' + JSON.stringify(p));
    } else if (a === 'adminDeleteMessage') {
      for (const s of await db('LRANGE', 'messages', 0, 499)) if (open(s, 'message').id === b.id) await db('LREM', 'messages', 1, s);
    } else if (a === 'adminLogout') { await db('INCR', 'adminVersion'); cookie(res, 'a', '', 0); }
    else fail(404, 'Not found.');
    return { ok: true };
  }

  const u = await user(req);
  if (a === 'me' || a === 'export') return { ...view(await sync(u)), ai: !!env.ANTHROPIC_API_KEY, billing: billing(), sub: !!u.sub };
  if (a === 'market') {
    if (u.type !== 'business' || u.plan === 'free') fail(403, 'Market intelligence needs a Business plan.');
    await limit('market', u.id, 30, 3600); return market(q.get('country'));
  }
  if (['checkout', 'confirm', 'cancel'].includes(a)) { await limit('pay', u.id, 20, 900); return pay(a, b, u); }
  if (a === 'ask') { await limit('ask', u.id, 10, 60); return { answer: await ask(u, str(b.question, 500) || fail(400, 'Type a question.')) }; }
  if (a === 'deleteAccount') {
    await limit('del', u.id, 5, 900);
    if (u.google ? b.password !== 'DELETE' : !same((await password(String(b.password || ''), u.salt)).pw, u.pw)) fail(401, u.google ? 'Type DELETE to confirm.' : 'Wrong password.');
    await remove(u); cookie(res, 'u', '', 0); return { ok: true };
  }
  await locked(u.id, async x => {
    if (a === 'addTx') {
      const t = entry(b, x);
      const n = x.tx.findIndex(o => o.id === b.id);
      if (n >= 0) x.tx[n] = { ...t, id: b.id };
      else { if (x.tx.length >= 3000) fail(400, 'Entry limit reached.'); x.tx.push(t); }
    } else if (a === 'import') {
      if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 500) fail(400, 'Import 1 to 500 rows.');
      if (x.tx.length + b.rows.length > 3000) fail(400, 'Entry limit reached.');
      x.tx.push(...b.rows.map(r => entry(r || {}, x)));
    } else if (a === 'deleteTx') {
      x.tx = x.tx.filter(t => t.id !== b.id);
      for (const i of x.invoices || []) if (i.txId === b.id) { i.paid = null; delete i.txId; }
    }
    else if (a === 'addGoal') {
      if (x.plan === 'free') fail(403, 'Savings goals need Plus or Premium.');
      if (x.goals.length >= 20) fail(400, 'Goal limit reached.');
      x.goals.push({ id: c.randomUUID(), name: str(b.name, 60) || 'Goal', target: cents(b.target), saved: b.saved > 0 ? cents(b.saved) : 0 });
    } else if (a === 'deleteGoal') x.goals = x.goals.filter(g => g.id !== b.id);
    else if (a === 'budget') {
      if (x.plan === 'free') fail(403, 'Budgets need a paid plan.');
      const k = str(b.category, 40); if (!k || k === '__proto__') fail(400, 'Enter a category.');
      x.budgets = x.budgets || {};
      if (Number(b.amount) === 0) delete x.budgets[k];
      else { if (Object.keys(x.budgets).length >= 40) fail(400, 'Budget limit reached.'); x.budgets[k] = cents(b.amount); }
    }
    else if (['invoice', 'invoicePaid', 'deleteInvoice'].includes(a)) {
      if (x.type !== 'business' || x.plan === 'free') fail(403, 'Invoices need a Business plan.');
      x.invoices = x.invoices || [];
      if (a === 'invoice') {
        const party = str(b.party, 80), due = str(b.due, 10);
        if (!party || !/^\d{4}-\d\d-\d\d$/.test(due) || isNaN(Date.parse(due))) fail(400, 'Enter a name and due date.');
        if (x.invoices.length >= 500) fail(400, 'Invoice limit reached.');
        x.invoices.push({ id: c.randomUUID(), kind: b.kind === 'payable' ? 'payable' : 'receivable', party, number: str(b.number, 30), cents: cents(b.amount), due, paid: null });
      } else {
        const i = x.invoices.find(v => v.id === b.id); if (!i) fail(404, 'Not found.');
        if (a === 'deleteInvoice') { if (i.paid) fail(400, 'Mark it unpaid first.'); x.invoices = x.invoices.filter(v => v !== i); }
        else if (b.paid === true && !i.paid) {
          // cash basis: money is recorded when it actually moves
          const t = entry({ date: new Date().toISOString().slice(0, 10), type: i.kind === 'receivable' ? 'income' : 'expense', category: i.kind === 'receivable' ? 'Invoices' : 'Bills', amount: i.cents / 100 }, x);
          x.tx.push(t); i.paid = t.date; i.txId = t.id;
        } else if (b.paid === false && i.paid) { x.tx = x.tx.filter(t => t.id !== i.txId); i.paid = null; delete i.txId; }
      }
    }
    else if (a === 'saveChat') { const t = str(b.q, 500), r = str(b.a, 3000); if (t && r) remember(x, t, r, false); }
    else if (a === 'clearChat') x.chat = [];
    else if (a === 'consent') x.consent = b.on === true;
    else if (a === 'password') {
      if (!same((await password(String(b.current || ''), x.salt)).pw, x.pw)) fail(401, 'Current password is wrong.');
      if (String(b.next || '').length < 12) fail(400, 'Use 12+ characters.');
      Object.assign(x, await password(String(b.next))); x.sv++; start(res, 'u', x.id, x.sv, 7200);
    } else if (a === 'signout') { x.sv++; cookie(res, 'u', '', 0); }
    else fail(404, 'Not found.');
  });
  return { ok: true };
}
function entry(b, x) {
  const date = str(b.date, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || isNaN(Date.parse(date))) fail(400, 'Every entry needs a date as YYYY-MM-DD.');
  if (!['income', 'expense'].includes(b.type)) fail(400, 'Type must be income or expense.');
  return { id: c.randomUUID(), date, type: b.type, category: str(b.category, 40) || 'Other', cents: cents(b.amount), household: x.plan !== 'free' && b.household === 'on' };
}
async function remove(u) { if (u.sub) await stripe('subscriptions/' + u.sub, 'DELETE'); if (u.google) await db('DEL', 'google:' + hmac(u.google)); await db('DEL', 'email:' + hmac(u.email)); await db('SREM', 'users', u.id); await drop(u.id); }

module.exports = async (req, res) => {
  const send = (code, data) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(data)); };
  try {
    if (!/^[0-9a-f]{64}$/i.test(env.DATA_KEY || '') || (env.SESSION_SECRET || '').length < 32 || (env.ADMIN_PASSWORD || '').length < 14 || (env.ADMIN_TOTP_SECRET || '').length < 26) fail(503, 'Server is not set up. See README.');
    const q = new URL(req.url, 'http://x').searchParams, a = q.get('a') || '';
    if (req.method === 'GET' && (a === 'google' || a === 'googleCallback')) return await google(a, q, req, res);
    let b = {};
    if (req.method === 'POST') {
      const o = req.headers.origin;
      if ((o && new URL(o).host !== req.headers.host) || !String(req.headers['content-type']).startsWith('application/json')) fail(403, 'Forbidden');
      if (req.body && typeof req.body === 'object') b = req.body;
      else { let s = ''; for await (const d of req) { s += d; if (s.length > 120000) fail(413, 'Too large'); } b = JSON.parse(s || '{}'); }
    } else if (!['content', 'me', 'export', 'adminData', 'market'].includes(a)) fail(405, 'Not allowed');
    send(200, await route(a, b, req, res, q));
  } catch (e) {
    if (!e.code || typeof e.code !== 'number') console.error(e.message);
    send(typeof e.code === 'number' ? e.code : 500, { error: typeof e.code === 'number' ? e.message : 'Something went wrong.' });
  }
};
