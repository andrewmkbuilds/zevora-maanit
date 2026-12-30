// Local testing: node server.js
const http = require('http'), fs = require('fs'), path = require('path');
const api = require('./api/app');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png' };
http.createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/api/app') return api(req, res);
  p = p === '/' ? '/index.html' : p === '/admin' ? '/admin.html' : p === '/app' ? '/app.html' : p;
  const f = path.join(__dirname, 'public', path.basename(p));
  fs.readFile(f, (e, d) => {
    res.writeHead(e ? 404 : 200, { 'Content-Type': types[path.extname(f)] || 'text/plain' });
    res.end(e ? 'Not found' : d);
  });
}).listen(3000, () => console.log('http://localhost:3000'));
