// 说法器官：梗表 + 「大家一般怎么接话」（思路学自 MaiBot 的表达学习、SillyTavern 世界书「提到才带」，没有搬代码）。
// 只在回观众、观众话里提到某个梗时，才把意思带给她，不主动塞。
// 梗表 slang.json：{items:[{词, 意思, 怎么用}]}；接话表 expressions.json：{items:[{场合, 说法, 例子}]}。
// 这两份表可以手写，也可以自己写个定时任务从聊天记录里让大模型挑（见 docs/plugins.md）。文件每 10 分钟重读。
// 发：slang.used {word}    公开：slang    交话：slang（order 30，prio 40）· expr（order 35，prio 30），只在 reply
import {readFile} from 'node:fs/promises';

export function slangPick(text, items, used = new Map(), now = Date.now()) {
  const t = String(text || ''); const list = (items || []).filter(x => x && x.词 && x.意思);
  const hit = list.filter(x => t.includes(x.词)).slice(0, 2);
  for (const x of hit) used.set(x.词, now);
  return hit.length ? `大家这阵子的梗（知道意思，接得自然就用，别硬塞，一次最多用一个）：${hit.map(x => `「${x.词}」：${x.意思}${x.怎么用 ? `（${x.怎么用}）` : ''}`).join('；')}` : '';
}
const grams = s => { const t = String(s || '').replace(/[\s，。！？、,.!?~～…]+/g, ''); const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
export function exprPick(text, items, used = new Map(), now = Date.now(), {k = 2} = {}) {
  const list = (items || []).filter(x => x && x.场合 && x.说法 && now - (used.get(x.场合) || 0) > 20 * 60000); if (!list.length) return '';
  const q = grams(text);
  const scored = list.map(x => ({x, s: [...grams(x.场合)].filter(g => q.has(g)).length})).sort((a, b) => b.s - a.s);
  const pick = scored.filter(y => y.s >= 2).slice(0, k).map(y => y.x);
  if (!pick.length) pick.push(scored[Math.floor((now / 60000) % scored.length)].x);
  for (const x of pick) used.set(x.场合, now);
  return `大家平时这么接话（学口吻，别照抄原句）：${pick.map(x => `${x.场合} → ${x.说法}${x.例子 ? `（比如「${x.例子}」）` : ''}`).join('；')}`;
}

export function createSlangOrgan({bus, file, exprFile}) {
  let S = {at: 0, items: []}, E = {at: 0, items: []}; const used = new Map(), eused = new Map();
  const reload = (box, f) => { if (Date.now() - box.at < 10 * 60000) return; box.at = Date.now(); void readFile(f, 'utf8').then(t => { box.items = JSON.parse(t.replace(/^﻿/, '')).items || []; }).catch(() => {}); };
  bus.publish('slang', () => ({n: S.items.length, expr: E.items.length}));
  const isReply = job => job.kind === 'reply';
  const o = {
    line(q) { reload(S, file); const before = new Map(used); const out = slangPick(q, S.items, used); for (const [w, t] of used) if (before.get(w) !== t) bus.emit('slang.used', {word: w}); return out; },
    exprLine(q) { reload(E, exprFile); return exprPick(q, E.items, eused); },
    _set(slang, expr) { if (slang) S = {at: Date.now(), items: slang}; if (expr) E = {at: Date.now(), items: expr}; },
  };
  bus.provide('slang', {order: 30, prio: 40, max: 260, when: isReply}, (job, q) => o.line(q));
  bus.provide('expr', {order: 35, prio: 30, max: 220, when: isReply}, (job, q) => o.exprLine(q));
  return o;
}
