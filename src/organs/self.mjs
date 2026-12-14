// 自我器官：她自己这阵子「怎么看」。每 4 小时让大模型读她最近记住的事、此刻心情、刚说过的话，
// 外加这几小时别的器官发来的信号，用她自己的口吻写一张卡：世界观 / 价值观 / 理想 / 在意 / 变化。
// 每栏要写出依据（第几条经历），说不出依据的那栏沿用上一张（学 Generative Agents 论文「反思要有凭据」）。不给她「该怎么想」的提示。
// 收：drive.outcome · topic.hot · judge.decline · quote.saved · slang.used · mood.shift · memory.corrected
// 读：memory · mood.lite    发：self.updated    公开：self
// 存：fish-self.json；每一版追加 out/fish-self-history.jsonl。交话：self（order 10，prio 90，max 240）
import {appendLine, readJson, writeJsonAtomic} from '../util.mjs';
const KEYS = ['世界观', '价值观', '理想', '在意', '变化'];
const NEED = {share: '分享', ask: '提问', invite: '请大家留下', confide: '说心里话', play: '想玩'};
export function createSelfOrgan({bus, ask, file, historyFile, xFile, said = () => [], name = '大肥鱼', every = 4 * 3600e3, log = () => {}}) {
  let card = null, busy = false, xdirty = false; const timers = [];
  const X = {since: Date.now(), out: {}, topics: [], decl: [], slang: {}, shift: {}, corr: [], quotes: []};
  const reset = () => { xdirty = true; Object.assign(X, {since: Date.now(), out: {}, topics: [], decl: [], slang: {}, shift: {}, corr: [], quotes: []}); };
  bus.on('drive.outcome', ({need, ok}) => { const o = X.out[need] || (X.out[need] = {ok: 0, no: 0}); ok ? o.ok++ : o.no++; xdirty = true; });
  bus.on('topic.hot', ({topic, n}) => { if (X.topics.length < 8) X.topics.push(`${topic}（${n} 个人）`); xdirty = true; });
  bus.on('judge.decline', ({label, why}) => { if (X.decl.length < 6) X.decl.push(`${label}：${why}`); xdirty = true; });
  bus.on('slang.used', ({word}) => { X.slang[word] = (X.slang[word] || 0) + 1; xdirty = true; });
  bus.on('mood.shift', ({k, why}) => { const key = `${k}（${String(why || '').slice(0, 14)}）`; X.shift[key] = (X.shift[key] || 0) + 1; xdirty = true; });
  bus.on('quote.saved', ({text}) => { if (X.quotes.length < 5) X.quotes.push(String(text).slice(0, 60)); xdirty = true; });
  bus.on('memory.corrected', ({old, fresh}) => { if (X.corr.length < 6) X.corr.push(`以为「${String(old).slice(0, 40)}」，其实「${String(fresh).slice(0, 40)}」`); xdirty = true; });
  bus.publish('self', () => card);
  function line() { const c = card; if (!c) return ''; return ['世界观', '价值观', '理想', '在意'].map(k => c[k] ? `${k}：${c[k]}` : '').filter(Boolean).join('；'); }
  bus.provide('self', {order: 10, prio: 90, max: 240}, () => { const t = line(); return t ? `你自己这阵子的想法（你自己写的，不是规定，可以变）：${t.slice(0, 200)}` : ''; });
  function signals() {
    const L = [];
    for (const [k, o] of Object.entries(X.out)) L.push(`你想${NEED[k] || k}的时候：有人接 ${o.ok} 次，没人接 ${o.no} 次`);
    if (X.topics.length) L.push(`大家一起在聊：${X.topics.join('、')}`);
    for (const d of X.decl) L.push(`你拒绝了观众派的活：${d}`);
    const sl = Object.entries(X.slang).sort((a, b) => b[1] - a[1]).slice(0, 5); if (sl.length) L.push(`你用过的梗：${sl.map(([w, n]) => `${w}×${n}`).join('、')}`);
    const sh = Object.entries(X.shift).sort((a, b) => b[1] - a[1]).slice(0, 5); if (sh.length) L.push(`心情最常被推动的原因：${sh.map(([w, n]) => `${w}×${n}`).join('、')}`);
    for (const c of X.corr) L.push(`你被纠正过：${c}`);
    for (const q of X.quotes) L.push(`你说的这句大家很喜欢：「${q}」`);
    return L;
  }
  async function write() {
    if (busy) return; busy = true;
    try {
      const old = readJson(file, null); if (old?.at && Date.now() - Date.parse(old.at) < every - 60000) { card = old; return; }
      const mem = bus.read('memory')?.recent?.({k: 40, max: 2400}) || []; if (mem.length < 5) return;
      const sig = signals(), all = [...mem, ...sig]; const md = bus.read('mood.lite') || {}; const recent = said().slice(-8);
      const prompt = `你是直播间 AI 主播「${name}」。下面是你最近记住的事、这几小时发生在你身上的事、你此刻的心情和你刚说过的话。
${old ? `你上一次写的自我卡（${String(old.at).slice(5, 16).replace('T', ' ')}）：\n${KEYS.map(k => `${k}：${old[k] || '（空）'}`).join('\n')}\n` : '这是你第一次写自我卡。\n'}
你最近记住的事和这几小时的经历（带编号）：
${all.map((m, i) => `${i + 1}. ${m}`).join('\n')}
此刻的心情：${(md.top || []).map(x => `${x.lvl}${x.k}`).join('、') || '平平常常'}
你刚说过的话：
${recent.map(s => `- ${String(s).slice(0, 80)}`).join('\n') || '（无）'}

用你自己的口吻、第一人称，写一张「我现在怎么看」的自我卡。只根据上面这些经历来写，没经历过的不要编。上一张卡里还成立的可以留，想法变了就改，变了什么写在「变化」里。
每栏一两句具体的话：
世界观：你怎么看这个直播间、怎么看来这里的人
价值观：你喜欢什么、不喜欢什么、在乎什么
理想：你希望自己、希望这个直播间变成什么样
在意：这阵子你心里挂着的事
变化：跟上一张比哪里想法变了（第一次写就写「第一次写」）
每一栏（变化除外）都要在「依据」里写出你是根据上面哪几条经历想的（编号）；说不出依据的那一栏就照抄上一张，没有上一张就空着。
不写观众的隐私。只输出 JSON：{"世界观":"…","价值观":"…","理想":"…","在意":"…","变化":"…","依据":{"世界观":[1,3],"价值观":[…],"理想":[…],"在意":[…]}}`;
      const j = await ask(prompt, 1200);
      if (!j || !KEYS.some(k => j[k])) { log('自我卡 这次没写成'); return; }
      const basis = {}, c = {at: new Date().toISOString()};
      for (const k of KEYS) {
        const ids = k === '变化' ? [] : (Array.isArray(j.依据?.[k]) ? j.依据[k] : []).map(Number).filter(n => n >= 1 && n <= all.length);
        if (k !== '变化' && (!j[k] || !ids.length)) { c[k] = old?.[k] || ''; basis[k] = old?.依据?.[k] || []; continue; }
        c[k] = String(j[k] || '').replace(/\s+/g, ' ').trim().slice(0, 160);
        if (ids.length) basis[k] = [...new Set(ids)].slice(0, 4).map(n => String(all[n - 1]).slice(0, 120));
      }
      c.依据 = basis; c.经历 = sig;
      await writeJsonAtomic(file, c); await appendLine(historyFile, JSON.stringify(c)); card = c; reset();
      bus.emit('self.updated', {变化: c.变化}); log('自我卡 写好了', `变化：${c.变化}`.slice(0, 80));
    } catch (e) { log('自我卡 出错', String(e?.message || e).slice(0, 80)); }
    finally { busy = false; }
  }
  return {
    async save() { if (!xdirty) return; xdirty = false; try { await writeJsonAtomic(xFile, X); } catch (e) { xdirty = true; log('自我卡 存盘出错', e.message); } },
    start() {
      const x = readJson(xFile, null); if (x && typeof x === 'object') for (const k of Object.keys(X)) if (x[k] != null) X[k] = x[k];
      const old = readJson(file, null); if (old) card = old;
      const a = setTimeout(() => void write(), 3 * 60000); a.unref?.(); const b = setInterval(() => void write(), 30 * 60000); b.unref?.(); timers.push(a, b);
    },
    stop() { for (const t of timers) clearInterval(t); },
    write, line, signals,
  };
}
