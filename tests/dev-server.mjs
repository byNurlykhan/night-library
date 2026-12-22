// Жергілікті сынақ сервері: сайт + уақытша база (өшірілгенде бәрі жойылады). Нақты серверге қосылмайды.
// Іске қосу: node tests/dev-server.mjs → http://localhost:8766  (сынақ кіруі: admin / admin12345)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { make } from './env.mjs';
const { handle } = await make();
await handle({ action: '__setup', data: { adminPassword: 'admin12345' } }, { 'x-cron-secret': 'sec' });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/api') {
    let body = ''; for await (const c of req) body += c;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(await handle(JSON.parse(body || '{}'), { ip: 'local' })));
  }
  if (path === '/config.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end("window.NL_CONFIG={API_URL:'/api',POLL_SECONDS:30};"); }
  try {
    const f = await readFile(new URL('../frontend' + (path === '/' ? '/index.html' : path), import.meta.url));
    res.setHeader('Content-Type', types[extname(path) || '.html'] || 'application/octet-stream'); res.setHeader('Cache-Control', 'no-store'); res.end(f);
  } catch { res.statusCode = 404; res.end(); }
}).listen(8766, '127.0.0.1');
