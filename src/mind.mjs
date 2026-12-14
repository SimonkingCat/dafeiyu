// 纯函数：分词、记忆强度和挑选、心情描述、注意力、上下文预算。不碰网络、文件、定时器，好测。

// ── 分词：中文按相邻两字切，英文数字按词 ──
export function toks(s) {
  const out = []; const t = String(s || '').toLowerCase();
  for (const m of t.matchAll(/[㐀-鿿]+|[a-z0-9][a-z0-9_.-]*/g)) {
    const w = m[0];
    if (/^[a-z0-9]/.test(w)) { if (w.length >= 2 || /\d/.test(w)) out.push(w); continue; }
    if (w.length === 1) { out.push(w); continue; }
    for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
  }
  return out;
}
const STOP = new Set('什么 为什 么这 怎么 么样 么回 时候 是不 不是 这个 那个 主播 人说 说过 回答 一下 现在 可以 没有 还是 就是 觉得 知道 的话 这么 那么 多少 因为 所以 我们 你们 他们 它们 一个 自己 大肥 肥鱼 本鱼 啊啊 哈哈 呢呢 了吗 的吗 是什 么时 么呀 么啊 吗吗 应该 感觉 已经 然后 但是 不会 一直 真的 有点'.split(' '));
export const tokSet = s => new Set(toks(String(s).replace(/（回答「[^」]*」）/g, '')).filter(t => (t.length >= 2 || /[a-z0-9]/.test(t)) && !STOP.has(t)));

// ── 记忆强度：重要度 1～5 对应半衰期 6 小时、12 小时、1 天、3 天、10 天 ──
const HL = [6, 12, 24, 72, 240].map(h => h * 3600e3);
export const strength = (m, now = Date.now()) => {
  const v = m.imp * Math.pow(0.5, (now - (m.last || m.t)) / HL[Math.max(0, Math.min(4, m.imp - 1))]);
  return m.first ? Math.max(v, 0.5) : v; // 初见不忘：第一次见面记下的那件事保底 0.5
};

const tokensByMemory = new WeakMap();
/** 按话题挑记忆：字面重合 + 意思像（向量，可没有）+ 同一观众，再乘还记得多牢。 */
export function selectMemories(memories, query, options = {}) {
  const {uid = null, k = 4, max = 420, now = Date.now(), skipUid = null, roomOnly = false, mentionedAt = new Map(), qvec = null, vecOf = null} = options;
  const terms = tokSet(query);
  if (!terms.size && !uid && !qvec) return [];
  const ranked = [];
  for (const memory of memories) {
    const weight = strength(memory, now);
    if (weight < 0.15 || (skipUid && memory.uid === skipUid) || (roomOnly && memory.src === 'viewer')) continue;
    if (now - (mentionedAt.get(memory.id) || 0) < 15 * 60000) continue; // 15 分钟内刚说出口过的先不想
    let cached = tokensByMemory.get(memory);
    if (!cached || cached.text !== memory.text) { cached = {text: memory.text, tokens: tokSet(memory.text)}; tokensByMemory.set(memory, cached); }
    let overlap = 0;
    for (const term of terms) if (cached.tokens.has(term)) overlap += /^[a-z0-9]/.test(term) ? 1.5 : 1;
    const sameViewer = uid && memory.uid === String(uid);
    let sem = 0;
    if (qvec && vecOf) { const v = vecOf(memory.id); if (v && v.length === qvec.length) { let d = 0; for (let i = 0; i < v.length; i++) d += v[i] * qvec[i]; sem = Math.max(0, (d - 0.45) / 0.2) * 1.2; } }
    const score = (overlap / Math.sqrt(terms.size + 1) + sem + (sameViewer ? 1.2 : 0)) * Math.min(1, 0.35 + weight / 3);
    if (score >= 0.4) ranked.push({memory, score});
  }
  ranked.sort((a, b) => b.score - a.score);
  const result = []; let length = 0;
  for (const {memory} of ranked) {
    if (result.length === k) break;
    if (length + memory.text.length > max) continue;
    result.push(memory); length += memory.text.length;
  }
  return result;
}

/** 某位观众自己说过的事（人物卡用）：跟这次话题对得上的优先，再按新旧。 */
export function selectViewerFacts(memories, uid, {k = 4, max = 220, now = Date.now(), topic = '', explicit = false, mentionedAt = new Map()} = {}) {
  if (!uid) return [];
  const words = tokSet(topic);
  const matches = memories.filter(m => m.uid === String(uid) && m.src === 'viewer' && strength(m, now) >= 0.3)
    .map(m => { const text = m.text.replace(/^[^：]{1,14} 说过：/, ''); return {m, text, overlap: [...tokSet(text)].filter(w => words.has(w)).length}; })
    .filter(({m}) => explicit || now - (mentionedAt.get(m.id) || 0) >= 15 * 60000)
    .sort((a, b) => Number(b.overlap > 0) - Number(a.overlap > 0) || b.m.t - a.m.t || b.overlap - a.overlap);
  const out = []; let len = 0;
  for (const {m, text} of matches) { if (out.length >= k) break; if (len + text.length > max) continue; out.push({id: m.id, text, at: m.t}); len += text.length; }
  return out;
}

// ── 心情：七根弦的常态 ──
export const BASE = {开心: 0.5, 兴奋: 0.3, 紧张: 0.3, 失落: 0.2, 好奇: 0.5, 得意: 0.2, 困: 0.15};
const LEVEL = (k, d) => d >= 0.3 && k !== '困' ? '很' : '有点';
/** 给模型的一句「现在的心情」：离常态 >0.15 的最多两根，30 分钟内的原因放括号。 */
export function describeMood(M, now = Date.now()) {
  if (!M) return '';
  const up = Object.entries(M).filter(([k, s]) => k in BASE && Number.isFinite(s?.v))
    .map(([k, s]) => ({k, s, d: s.v - BASE[k], w: (s.v - BASE[k]) * (k === '困' ? 0.5 : 1)}))
    .filter(x => x.d > 0.15).sort((a, b) => b.w - a.w).slice(0, 2);
  if (!up.length) return '';
  return `现在的心情：${up.map(x => `${LEVEL(x.k, x.d)}${x.k}${x.s.why && now - x.s.at < 30 * 60000 ? `（${x.s.why}）` : ''}`).join('，')}。这是你此刻在意的事，可以影响你想聊什么。`;
}

/** 注意力：回弹幕的轻重。叫她名字 > 提问 > 普通 > 刷屏短句。名字由 names 给。 */
export function attentionOf(text, names = ['大肥鱼', '肥鱼', '本鱼']) {
  const t = String(text || '').trim();
  if (names.some(n => t.includes(n)) || t.includes('@')) return 4.6;
  if (/[？?]|吗|怎么|为什么|为啥|什么|啥|多少|是不是|能不能|会不会/.test(t)) return 4.4;
  if ([...t].length <= 2 || /^(6+|哈+|h+|2333*|草+|。+|！+|!+|\?+|？+|[。.…]+|1+|嗯+|哦+)$/i.test(t)) return 3.6;
  return 4;
}

// ── 上下文预算：粗估 token（中文约 1.6 字一个，其它约 4 字符一个） ──
export function estTokens(s) { let c = 0, o = 0; for (const ch of String(s ?? '')) /[　-鿿豈-﫿＀-￯]/.test(ch) ? c++ : o++; return Math.ceil(c / 1.6 + o / 4); }
/** 超了先整块删「你记得的」记忆段，再从尾部截。人设、规矩、任务不在 ctx 里，永远不剪。 */
export function fitCtx(ctx, room) {
  ctx = String(ctx || ''); if (estTokens(ctx) <= room) return ctx;
  const parts = ctx.split('\n'); const memAt = parts.findIndex(l => l.startsWith('你记得的'));
  if (memAt >= 0) { let end = memAt + 1; while (end < parts.length && parts[end].startsWith('- ')) end++; parts.splice(memAt, end - memAt); ctx = parts.join('\n'); if (estTokens(ctx) <= room) return ctx; }
  const chars = [...ctx]; let n = chars.length;
  while (n > 0 && estTokens(chars.slice(0, n).join('')) > room) n = Math.floor(n * 0.9);
  return chars.slice(0, n).join('');
}

const dot = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i]; return d; };
export {dot};

/** 意思几乎一样（余弦 ≥ th）、同一来源同一人的记忆合成最新那条；被合掉的交给调用方归档。 */
export function mergeDups(mem, vecOf, {th = 0.95} = {}) {
  const groups = new Map(), merged = [];
  for (const m of [...mem].sort((a, b) => b.t - a.t)) {
    const v = vecOf(m.id); if (!v) continue;
    const k = `${m.src}|${m.uid || ''}`; const g = groups.get(k) || groups.set(k, []).get(k);
    const rep = m.dc ? null : g.find(r => r.v.length === v.length && dot(r.v, v) >= th);
    if (rep) { const r = rep.m; r.hits = (r.hits || 0) + (m.hits || 0) + 1; r.dup = (r.dup || 0) + 1 + (m.dup || 0); r.imp = Math.max(r.imp || 0, m.imp || 0); r.last = Math.max(r.last || r.t, m.last || m.t); if (m.first) r.first = true; merged.push({m, into: r.id}); }
    else { m.dc = 1; g.push({m, v}); }
  }
  if (!merged.length) return {keep: mem, merged};
  const gone = new Set(merged.map(x => x.m.id));
  return {keep: mem.filter(m => !gone.has(m.id)), merged};
}

/** 词表认不出的话题按意思归类：win 时间内 need 个不同的人说了意思相近（≥ th）的话，就算一个话题。 */
export function createSemLedger({th = 0.8, need = 3, win = 2 * 3600e3, cool = 6 * 3600e3, max = 300} = {}) {
  let items = [], pushed = [];
  return {
    add({uid, v, text, at}) {
      if (!uid || !v) return null;
      items = items.filter(x => at - x.at < win); pushed = pushed.filter(x => at - x.at < cool);
      const near = items.filter(x => x.uid !== String(uid) && x.v.length === v.length && dot(x.v, v) >= th);
      items.push({uid: String(uid), v, text, at}); if (items.length > max) items.shift();
      const n = new Set([String(uid), ...near.map(x => x.uid)]).size; if (n < need) return null;
      if (pushed.some(p => p.v.length === v.length && dot(p.v, v) >= th)) return null;
      pushed.push({v, at});
      return {topic: String(text).replace(/\s+/g, ' ').slice(0, 16), n};
    },
  };
}

/** 4-gram 集合（去重用）。 */
export const g4 = s => { const a = [...String(s || '').replace(/[\s\p{P}\p{S}]+/gu, '')], g = new Set(); for (let i = 0; i + 4 <= a.length; i++) g.add(a.slice(i, i + 4).join('')); return g; };

/** 她最近 30 句里出现 4 次以上的说法（6～9 字），下一句点名别用。 */
export function overused(list, skip = /^(本鱼)$/) {
  const L = (list || []).slice(-30).map(x => String(x?.s ?? x).replace(/[^一-鿿0-9%]/g, '')); if (L.length < 8) return [];
  const cnt = new Map();
  for (const t of L) { const seen = new Set(); for (let n = 6; n <= 9; n++) for (let i = 0; i + n <= t.length; i++) { const g = t.slice(i, i + n); if (seen.has(g)) continue; seen.add(g); cnt.set(g, (cnt.get(g) || 0) + 1); } }
  const hot = new Set([...cnt].filter(([, v]) => v >= 4).map(([g]) => g)); if (!hot.size) return [];
  const sp = new Map();
  for (const t of L) {
    const m = new Array(t.length).fill(false);
    for (let n = 6; n <= 9; n++) for (let i = 0; i + n <= t.length; i++) if (hot.has(t.slice(i, i + n))) for (let k = i; k < i + n; k++) m[k] = true;
    const seen = new Set();
    for (let i = 0; i < t.length;) { if (!m[i]) { i++; continue; } let k = i; while (k < t.length && m[k]) k++; const s = t.slice(i, k); if (!seen.has(s)) { seen.add(s); sp.set(s, (sp.get(s) || 0) + 1); } i = k; }
  }
  const out = [];
  for (const [s] of [...sp].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)) { if (skip.test(s) || out.some(o => o.includes(s) || s.includes(o))) continue; out.push([...s].slice(0, 16).join('')); if (out.length >= 5) break; }
  return out;
}

/** 从模型回复里取第一段完整 JSON（按括号配对）。 */
export function firstJSON(c) {
  c = String(c || '');
  for (let i = c.indexOf('{'); i >= 0; i = c.indexOf('{', i + 1)) {
    let d = 0, q = false, esc = false;
    for (let k = i; k < c.length; k++) {
      const ch = c[k];
      if (q) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') q = false; continue; }
      if (ch === '"') q = true; else if (ch === '{') d++; else if (ch === '}' && --d === 0) { try { return JSON.parse(c.slice(i, k + 1)); } catch { break; } }
    }
  }
  return null;
}
