// 记忆器官：一条一条的长期记忆（主播本人说过的、观众自己说过的事、直播里的大事），每条有重要度 1～5，
// 越重要忘得越慢（半衰期 6 小时～10 天，见 mind.mjs strength）。同一句再记只更新时间和次数。
// 想起来：词对得上 + 意思像（向量，可没有）× 还记得多牢；实际说出口的那条「离上次记牢的时间减半」，并且 15 分钟内不再选。
// 每位观众第一次被记下的那件事不忘（保底 0.5）。超过 3000 条按强度只留 2700。
// 意思几乎一样（余弦 ≥0.95、同来源同一人）的每 30 分钟合成一条，被合掉的原文挪进 out/fish-mem-merged.jsonl（只挪不删）。
// 换游戏：每条记 game；别的游戏的记忆照样想得起来，但前面加「（玩《X》那会儿的事）」，不当现状。
// 收：memory.corrected · memory.superseded    发：memory.added    公开：memory {recent, recall, n}
// 交话：memory（order 60，prio 60，max 900）
import {readFile, rename, appendFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {selectMemories, strength, tokSet, selectViewerFacts, mergeDups} from '../mind.mjs';
import {writeJsonAtomic} from '../util.mjs';

const MAX_MEM = 3000;
const fmtAgo = t => { const d = (Date.now() - t) / 60000; return d < 60 ? `${Math.max(1, Math.round(d))} 分钟前` : d < 1440 ? `${Math.round(d / 60)} 小时前` : `${Math.round(d / 1440)} 天前`; };
export const whenSaid = (t, tz = 8) => { const d = (Date.now() - t) / 86400000; if (d < 1) return fmtAgo(t); const s = new Date(t + tz * 3600e3).toISOString(); return `${s.slice(5, 10)} 说的，${Math.round(d)} 天前`; };
export const clarityNote = m => { const r = strength(m) / Math.max(1, m.imp); return (r >= 0.7 ? '' : r >= 0.35 ? '，记得有点模糊了' : '，只剩个印象') + (m.first ? '，这是你们第一次见面那会儿的事' : '') + (m.fixed ? '，这是被纠正后的说法' : '') + (m.supersededBy ? '，这是以前的情况，后来已经变了，别当成现在' : ''); };

export function createMemoryOrgan({bus, file, mergedFile, queryVec = () => null, vecOf = () => null, embedUp = () => false, log = () => {}, game = () => null}) {
  const gid = () => game()?.id || null;
  const otherGame = m => { const g = gid(); return m.game && g && m.game !== g; };
  const asNow = m => otherGame(m) ? {...m, text: `（玩《${m.gameName || m.game}》那会儿的事）${m.text}`} : m;
  const S = {mem: [], seq: 0, loaded: false, dirty: false, recalledAt: new Map(), stats: {recall: 0, add: 0, fixed: 0, superseded: 0}};

  function remember(text, {who = null, uid = null, src = 'room', imp = 2, at = Date.now(), key = null, fixed = false} = {}) {
    const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160); if (t.length < 4) return null;
    const k = key || `${src}|${uid || ''}|${t}`; const old = S.mem.find(m => m.k === k);
    if (old) { old.last = Math.max(old.last, at); old.t = Math.max(old.t, at); old.hits = (old.hits || 0) + 1; S.dirty = true; return old; }
    const g = game();
    const m = {id: ++S.seq, k, t: at, last: at, text: t, who, uid: uid ? String(uid) : null, src, imp: Math.max(1, Math.min(5, imp)), hits: 0, game: g?.id || null, gameName: g?.name || null};
    if (fixed) m.fixed = true;
    if (src === 'viewer' && uid && !S.mem.some(x => x.src === 'viewer' && x.uid === String(uid))) m.first = true;
    S.mem.push(m); S.stats.add++; S.dirty = true;
    if (S.mem.length > MAX_MEM) { const now = Date.now(); S.mem.sort((a, b) => strength(b, now) - strength(a, now)); S.mem.length = Math.floor(MAX_MEM * 0.9); }
    bus.emit('memory.added', {id: m.id, src, text: t, uid: m.uid, at});
    return m;
  }
  function recall(q, options = {}) {
    const picked = selectMemories(S.mem.filter(m => !m.wrong), q, {...options, mentionedAt: S.recalledAt, qvec: queryVec(q), vecOf});
    if (picked.length) S.stats.recall++;
    return picked.map(asNow);
  }
  function recent({k = 40, max = 2400, now = Date.now()} = {}) {
    const sc = m => strength(m, now) * (1 + Math.max(0, 3 - (now - m.t) / 86400000)) * (otherGame(m) ? 0.5 : 1);
    const pool = S.mem.filter(m => !m.wrong && strength(m, now) >= 0.3).sort((a, b) => sc(b) - sc(a)); const out = []; let len = 0, nv = 0;
    for (const m of pool) { if (out.length >= k) break; if (m.src === 'viewer') { if (nv >= 10) continue; nv++; } const t = `${asNow(m).text}（${whenSaid(m.t)}）`; if (len + t.length > max) continue; out.push(t); len += t.length; }
    return out;
  }
  function personFacts(uid, options = {}) {
    return selectViewerFacts(S.mem.filter(m => !m.wrong), uid, {...options, mentionedAt: S.recalledAt})
      .map(f => { const m = S.mem.find(x => x.id === f.id); return {...f, ago: whenSaid(f.at) + (m ? clarityNote(m) : '')}; });
  }
  function markSpoken(candidates, say, now = Date.now()) {
    const spoken = tokSet(say);
    for (const {id, text} of candidates || []) {
      const words = tokSet(text); const common = [...words].filter(w => spoken.has(w)).length;
      if ((text.length >= 4 && say.includes(text)) || (common >= 3 && common >= words.size / 2)) {
        S.recalledAt.set(id, now); const m = S.mem.find(x => x.id === id);
        if (m) { m.last = now - Math.max(0, now - (m.last || m.t)) / 2; S.dirty = true; }
      }
    }
    for (const [id, at] of S.recalledAt) if (now - at >= 15 * 60000) S.recalledAt.delete(id);
  }
  function candidates(q, k = 5) {
    const live = S.mem.filter(m => !m.wrong); const out = new Map();
    for (const m of selectMemories(live, q, {k, max: 800, qvec: queryVec(q), vecOf})) out.set(m.id, m);
    const qs = tokSet(q), now = Date.now();
    for (const x of live.map(m => ({m, c: [...tokSet(m.text)].filter(w => qs.has(w)).length})).filter(x => x.c > 0).sort((a, b) => b.c - a.c || strength(b.m, now) - strength(a.m, now)).slice(0, k)) out.set(x.m.id, x.m);
    return [...out.values()].slice(0, k);
  }
  bus.on('memory.corrected', ({id = null, fresh = '', who = null, uid = null, src = 'room'} = {}) => {
    const target = id != null ? S.mem.find(m => m.id === id) : null;
    if (target) { target.imp = 1; target.wrong = true; target.last = Math.min(target.last || target.t, Date.now() - 3 * 86400000); }
    if (fresh) remember(fresh, {who, uid, src, imp: 4, fixed: true});
    S.stats.fixed++; S.dirty = true;
  });
  bus.on('memory.superseded', ({oldId, newId} = {}) => {
    const o = S.mem.find(m => m.id === oldId); if (!o || o.supersededBy) return;
    o.supersededBy = newId; o.validTo = Date.now(); o.imp = Math.max(1, o.imp - 1); S.stats.superseded++; S.dirty = true;
  });
  async function dedup() {
    try {
      if (!S.loaded || !embedUp()) return;
      const {keep, merged} = mergeDups(S.mem, vecOf); if (!merged.length) return;
      await mkdir(dirname(mergedFile), {recursive: true});
      await appendFile(mergedFile, merged.map(x => JSON.stringify({at: new Date().toISOString(), into: x.into, ...x.m})).join('\n') + '\n');
      S.mem = keep; S.dirty = true; log('记忆 合并重复', `${merged.length} 条，剩 ${S.mem.length} 条`);
    } catch (e) { log('记忆 合并重复出错', e.message); }
  }
  bus.provide('memory', {order: 60, prio: 60, max: 900}, (job, q) => {
    const reply = job.kind === 'reply';
    const ms = recall(q, {uid: null, k: reply ? 4 : 2, max: reply ? 420 : 220, roomOnly: true});
    job.recalled = ms.map(m => ({id: m.id, text: m.text}));
    return ms.length ? `你记得的（按话题想起来的，旧事已经淡了的没给你；拿来接话，别一条条念。超过一天的是旧话，说的时候带上日期，那时候的情况现在可能已经变了，别说成「现在」「一直」）：\n${ms.map(m => `- ${m.text}（${whenSaid(m.t)}${clarityNote(m)}）`).join('\n')}` : '';
  });
  bus.publish('memory', () => ({recent, recall: (q, o) => candidates(q, o?.k || 5), n: S.mem.length}));
  const timers = [];
  return {
    S, remember, recall, recent, personFacts, markSpoken, list: () => S.mem,
    async load() {
      try { await rename(`${file}.next`, file); log('记忆', 'memory.json.next 换上了'); } catch {} // 换游戏时手工写好的融合记忆放 .next，重启时换上
      try {
        const j = JSON.parse(String(await readFile(file, 'utf8')).replace(/^﻿/, ''));
        S.mem = (j.mem || []).filter(m => m && m.text); S.seq = Math.max(0, ...S.mem.map(m => m.id || 0));
      } catch {}
      S.loaded = true;
    },
    async save() { if (!S.dirty) return; S.dirty = false; try { await writeJsonAtomic(file, {at: new Date().toISOString(), mem: S.mem}); } catch (e) { S.dirty = true; log('记忆 存盘出错', e.message); } },
    startDedup() { const a = setTimeout(dedup, 10 * 60000); a.unref?.(); const b = setInterval(dedup, 30 * 60000); b.unref?.(); timers.push(a, b); },
    stop() { for (const t of timers) clearInterval(t); },
    view(now = Date.now()) {
      return {mem: S.mem.length, strong: S.mem.filter(m => strength(m, now) >= 1).length, bySrc: S.mem.reduce((a, m) => (a[m.src] = (a[m.src] || 0) + 1, a), {}),
        first: S.mem.filter(m => m.first).length, fixed: S.mem.filter(m => m.fixed).length, wrong: S.mem.filter(m => m.wrong).length, superseded: S.mem.filter(m => m.supersededBy).length};
    },
  };
}
