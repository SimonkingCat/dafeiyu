// 网页服务：浮层页面 + 推送 + 几个查看用的接口。默认只听本机（127.0.0.1），OBS 用浏览器源加 http://127.0.0.1:8096/overlay.html。
//   GET  /api/events     SSE 推送：speech（她正在说的一句）、mood（心情，每 3 秒）
//   GET  /api/mood       心情和欲望
//   GET  /api/brain      鱼脑状态（记忆条数、信号计数、各器官体检）
//   GET  /api/audio/x    合成好的语音
//   POST /api/chat       {name, uid, text, owner?} 当一条弹幕（接别的平台、测试用）
//   POST /api/say        {event, data} 触发事件表里的一件事（游戏脚本可以用它让她播报）
// 写接口（POST）如果设了环境变量 DAFEIYU_TOKEN，就要带请求头 X-Token。
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join, extname, normalize} from 'node:path';

const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg'};

export function createWeb({fish, publicDir, dataDir, host = '127.0.0.1', port = 8096, log = () => {}}) {
  const clients = new Set();
  const send = (res, type, data) => { if (res.writableLength > 2 * 1024 * 1024) return; res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); };
  const broadcast = (type, data) => { for (const c of clients) send(c, type, data); };
  const json = (res, code, v) => { res.writeHead(code, {'Content-Type': 'application/json; charset=utf-8'}); res.end(JSON.stringify(v)); };
  const body = req => new Promise((ok, no) => { let b = ''; req.on('data', d => { b += d; if (b.length > 1e5) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { no(e); } }); });
  const server = createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x'); const p = u.pathname;
      if (req.method === 'POST') {
        const tk = process.env.DAFEIYU_TOKEN; if (tk && req.headers['x-token'] !== tk) return json(res, 403, {error: 'token'});
        const b = await body(req);
        if (p === '/api/chat') { fish.hear({uid: String(b.uid || b.name || 'web'), name: String(b.name || '观众'), text: String(b.text || ''), at: new Date().toISOString(), owner: !!b.owner}); return json(res, 200, {ok: true}); }
        if (p === '/api/say') return json(res, 200, {ok: fish.say(String(b.event || ''), b.data || {})});
        return json(res, 404, {error: 'not found'});
      }
      if (p === '/api/events') {
        res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive'}); clients.add(res);
        send(res, 'speech', fish.host.current); send(res, 'mood', fish.brain.moodLite());
        req.on('close', () => clients.delete(res)); return;
      }
      if (p === '/api/mood') return json(res, 200, fish.brain.moodLite());
      if (p === '/api/brain') return json(res, 200, {...fish.brain.view(), host: fish.host.view()});
      if (p.startsWith('/api/audio/')) { const n = p.slice(11); if (!/^[a-f0-9]{24}\.(wav|mp3)$/.test(n)) return json(res, 404, {}); const buf = await readFile(join(dataDir, 'audio', n)); res.writeHead(200, {'Content-Type': TYPES[extname(n)], 'Cache-Control': 'max-age=3600'}); return res.end(buf); }
      const f = normalize(join(publicDir, p === '/' ? 'overlay.html' : p)); if (!f.startsWith(normalize(publicDir))) return json(res, 403, {});
      const buf = await readFile(f); res.writeHead(200, {'Content-Type': TYPES[extname(f)] || 'application/octet-stream'}); res.end(buf);
    } catch (e) { if (!res.headersSent) json(res, e.code === 'ENOENT' ? 404 : 500, {error: e.code === 'ENOENT' ? 'not found' : e.message}); }
  });
  const tm = setInterval(() => broadcast('mood', fish.brain.moodLite()), 3000); tm.unref?.();
  return {
    broadcast,
    start: () => new Promise(ok => server.listen(port, host, () => { log('浮层', `http://${host}:${port}/overlay.html`); ok(); })),
    stop: () => { clearInterval(tm); for (const c of clients) c.end(); return new Promise(ok => server.close(() => ok())); },
  };
}
