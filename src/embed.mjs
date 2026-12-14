// 向量记忆（可选）：按意思想起来。这里只管缓存和节奏，真正算向量的是 embedder 插件（见 plugins/embed-*.mjs）。
//   · 后台每 20 秒给还没向量的记忆补算一批（32 条），存 fish-vec.json（换模型就整份作废重算）
//   · 弹幕一到先把这句的向量算好放缓存（warmQuery）；回话拼上下文时同步取缓存，没算好就照旧只按字面找
//   · 一次失败等 1.5 秒（批量 8 秒）；5 分钟里失败 3 次停 10 分钟。没配 embedder 时一切照常，只是不按意思找。
import {readJson, writeJsonAtomic} from './util.mjs';

export function createEmbedStore({embedder = null, file, log = () => {}}) {
  const S = {up: false, fails: [], pauseUntil: 0, model: embedder?.model || null, vec: new Map(), q: new Map(), dirty: false, list: () => [], stats: {ok: 0, fail: 0, embedded: 0}};
  const timers = [];
  function fail(why) {
    const now = Date.now(); S.stats.fail++; S.fails = S.fails.filter(t => now - t < 5 * 60000); S.fails.push(now);
    if (S.fails.length >= 3) { S.up = false; S.pauseUntil = now + 10 * 60000; S.fails = []; log('向量 连败 3 次，停 10 分钟，先按字面找', why); }
  }
  async function post(texts) {
    if (!embedder || Date.now() < S.pauseUntil) return null;
    try {
      const v = await Promise.race([embedder.embed(texts), new Promise((_, rej) => setTimeout(() => rej(new Error('超时')), texts.length > 1 ? 8000 : 1500))]);
      if (!Array.isArray(v) || v.length !== texts.length) { fail('格式不对'); return null; }
      S.up = true; S.stats.ok++;
      return v.map(x => { const f = Float32Array.from(x); let n = 0; for (const y of f) n += y * y; n = Math.sqrt(n) || 1; return f.map(y => y / n); }); // 归一化，点积就是余弦
    } catch (e) { fail(String(e?.message || e).slice(0, 40)); return null; }
  }
  async function fill() {
    const todo = S.list().filter(m => !S.vec.has(m.id)).slice(0, 32); if (!todo.length) return;
    const v = await post(todo.map(m => m.text)); if (!v) return;
    todo.forEach((m, i) => S.vec.set(m.id, v[i])); S.stats.embedded += todo.length; S.dirty = true;
  }
  async function save() {
    if (!S.dirty) return; S.dirty = false;
    const live = new Set(S.list().map(m => m.id)); for (const id of S.vec.keys()) if (!live.has(id)) S.vec.delete(id); // 记忆忘了，向量也删
    const v = {}; for (const [id, f] of S.vec) v[id] = Buffer.from(f.buffer, f.byteOffset, f.byteLength).toString('base64');
    try { await writeJsonAtomic(file, {model: S.model, v}); } catch (e) { S.dirty = true; log('向量 存盘出错', e.message); }
  }
  return {
    start({list}) {
      S.list = list; if (!embedder) return;
      const j = readJson(file, null);
      if (j && j.model === S.model) for (const [id, b] of Object.entries(j.v || {})) { const buf = Buffer.from(b, 'base64'); S.vec.set(Number(id), new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)); }
      const a = setInterval(() => void fill(), 20000); a.unref?.(); const b = setInterval(() => void save(), 5 * 60000); b.unref?.(); timers.push(a, b);
      void fill();
    },
    stop() { for (const t of timers) clearInterval(t); return save(); },
    warmQuery(text) {
      const t = String(text || '').slice(0, 300); if (!embedder || !t || S.q.has(t)) return;
      S.q.set(t, null); if (S.q.size > 400) S.q.delete(S.q.keys().next().value);
      void post([t]).then(v => { if (v) S.q.set(t, v[0]); });
    },
    queryVec(text) { return S.q.get(String(text || '').slice(0, 300)) || null; },
    vecOf: id => S.vec.get(id) || null,
    up: () => S.up,
    view: () => ({on: !!embedder, up: S.up, model: S.model, n: S.vec.size, ...S.stats}),
    save,
  };
}
