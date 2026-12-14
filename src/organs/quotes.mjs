// 金句器官：她说完一句，接下来 90 秒里观众的反应记分（笑 +1、夸 +1、喊她名字 +1；主播本人的反应翻倍，最多 3；同一个人只算一次）。
// 攒够 3 句 ≥2 分（或有句子等了 3 小时）就让大模型挑最多 5 句「真说得好」的，追加到 quotes.jsonl（永不删），前 30 句放 quotes-top.json。
// 冷场、主动开口时带一句当口吻参考（每句 2 小时冷却）。思路参考 Neuro-sama「人格从精选的直播记录里来」。
// 收：fish.said · chat · reaction（外部渠道的反应，比如粉丝群）    发：quote.saved · quote.reaction    公开：quotes
// 交话：quotes（order 20，prio 20，max 160，只在 filler / proactive）
import {readFileSync, existsSync} from 'node:fs';
import {appendLine, readJson, writeJsonAtomic} from '../util.mjs';

const LAUGH = /哈哈|hhh|笑死|草|233|绷不住|乐死|xswl|蚌埠住/i;
const PRAISE = /(^|[^0-9])6{1,}([^0-9]|$)|厉害|可爱|好家伙|绝了|妙啊|有道理|会说|笑了|学到了|太对了|说得好/;
export function makeReactionScore(names = ['大肥鱼', '本鱼', '肥鱼']) {
  const at = t => names.some(n => t.includes(n));
  return {
    score(text, owner = false) { const t = String(text || ''); let s = 0; if (LAUGH.test(t)) s++; if (PRAISE.test(t)) s++; if (at(t)) s++; return owner ? Math.min(3, s * 2) : Math.min(2, s); },
    kind(text) { const t = String(text || ''); return LAUGH.test(t) ? '逗笑了' : PRAISE.test(t) ? '夸了' : '接了'; },
  };
}

export function createQuotesOrgan({bus, file, topFile, pendingFile, ask, name = '大肥鱼', names, log = () => {}, window = 90000}) {
  const R = makeReactionScore(names);
  const C = []; let top = null, topAt = 0, dirty = false, tm = null; const usedAt = new Map(); const n = {cand: 0, saved: 0};
  bus.publish('quotes', () => ({...n, pending: C.filter(c => c.score >= 2).length}));
  bus.on('fish.said', ({text, kind, at = Date.now()}) => {
    const t = String(text || '').trim(); if (t.length < 8 || kind === 'announce') return;
    C.push({text: t, kind, at, score: 0, who: new Set(), reacts: []}); n.cand++; dirty = true;
    while (C.length && at - C[0].at > 6.5 * 3600e3) C.shift(); if (C.length > 400) C.shift();
  });
  bus.on('chat', ({m, text, now = Date.now(), owner}) => {
    const c = [...C].reverse().find(x => now - x.at >= 0 && now - x.at <= window); if (!c) return;
    const who = owner ? 'owner' : String(m?.uid || m?.name || ''); if (!who || c.who.has(who)) return;
    const s = R.score(text, owner); if (!s) return;
    c.who.add(who); c.score += s; dirty = true; if (c.reacts.length < 4) c.reacts.push(String(text).slice(0, 30));
    if (!owner && m?.uid) bus.emit('quote.reaction', {uid: String(m.uid), name: String(m.name || ''), said: c.text, text: String(text).slice(0, 40), kind: R.kind(text)});
  });
  bus.on('reaction', ({said, score = 1, text, at = Date.now()}) => {
    const t = String(said || '').trim(); if (t.length < 8) return;
    let c = C.find(x => x.text === t); if (!c) { c = {text: t, kind: 'ext', at, score: 0, who: new Set(), reacts: []}; C.push(c); n.cand++; }
    c.score += score; dirty = true; if (c.reacts.length < 4) c.reacts.push(`（群）${String(text || '').slice(0, 26)}`);
  });
  async function pick() {
    const cs = C.filter(c => c.score >= 2 && !c.done).sort((a, b) => b.score - a.score).slice(0, 15); if (!cs.length) return;
    const prompt = `下面是直播间 AI 主播「${name}」这几小时说过的、观众有反应的话（后面是观众的反应）。挑出最多 5 句「真说得好」的：好笑、接梗接得妙、有她自己的性格、换个场合也站得住。
不要：只是报数字、念赛况、蹭观众情绪的套话、提到政治或观众隐私的。
${cs.map((c, i) => `${i + 1}. ${c.text}　〔反应：${c.reacts.join(' / ')}〕`).join('\n')}
只输出 JSON：{"金句":[{"编号":1,"为什么":"一句话"}]}（没有就空数组）`;
    const j = await ask(prompt, 500); for (const c of cs) c.done = true; dirty = true;
    if (!j || !Array.isArray(j.金句)) return;
    for (const r of j.金句) {
      const c = cs[(Number(r.编号) || 0) - 1]; if (!c) continue;
      await appendLine(file, JSON.stringify({at: new Date(c.at).toISOString(), text: c.text, score: c.score, reacts: c.reacts, why: String(r.为什么 || '').slice(0, 60), kind: c.kind}));
      n.saved++; bus.emit('quote.saved', {text: c.text, score: c.score}); log('金句', c.text.slice(0, 40));
    }
    try {
      const all = readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      await writeJsonAtomic(topFile, {at: new Date().toISOString(), items: all.sort((a, b) => b.score - a.score || String(b.at).localeCompare(String(a.at))).slice(0, 30)}); topAt = 0;
    } catch {}
  }
  const o = {
    async save() { if (!dirty) return; dirty = false; try { await writeJsonAtomic(pendingFile, {at: new Date().toISOString(), c: C.map(c => ({...c, who: [...c.who]}))}); } catch (e) { dirty = true; log('金句 存盘出错', e.message); } },
    load() { const j = readJson(pendingFile, null); const now = Date.now(); for (const c of j?.c || []) if (now - c.at < 6.5 * 3600e3 && !C.some(x => x.text === c.text)) C.push({...c, who: new Set(c.who || [])}); C.sort((a, b) => a.at - b.at); },
    start() { let last = Date.now(); tm = setInterval(() => { const k = C.filter(c => c.score >= 2 && !c.done).length; if (k >= 3 || (k && Date.now() - last > 3 * 3600e3)) { last = Date.now(); void pick().catch(e => log('金句 出错', String(e?.message || e).slice(0, 80))); } }, 30 * 60000); tm.unref?.(); },
    stop() { clearInterval(tm); },
    pick, _c: C,
    line(now = Date.now()) {
      if (now - topAt > 30 * 60000) { topAt = now; try { top = existsSync(topFile) ? JSON.parse(readFileSync(topFile, 'utf8')).items || [] : []; } catch { top = []; } }
      const free = (top || []).filter(q => now - (usedAt.get(q.text) || 0) > 2 * 3600e3); if (!free.length) return '';
      const q = free[Math.floor((now / 60000) % free.length)]; usedAt.set(q.text, now);
      return `你以前说过、大家很喜欢的一句（学这个感觉，别重复原句）：「${q.text}」`;
    },
  };
  bus.provide('quotes', {order: 20, prio: 20, max: 160, when: job => job.kind === 'filler' || job.proactive}, () => o.line());
  return o;
}
