// 观察器官：观众在聊什么。同一件事出现几次才变成「大家在关心」：
//   词表（游戏适配器的 topics() + config.topicWords）里的词，2 小时内 ≥3 个不同的人提到 → 发 topic.hot，同一话题 6 小时只发一次；
//   词表认不出的，按意思归类（向量相近 ≥0.8 的 3 个人，需要向量服务，没有就跳过）。
// 收：chat（只看观众，主播本人的不算）    发：topic.hot {topic, n}    公开：observe
import {createSemLedger} from '../mind.mjs';
export function createObserveOrgan({bus, words = () => [], queryVec = () => null, log = () => {}, semDelay = 3000}) {
  const LEDGER = new Map(), HOT = [], SEM = createSemLedger(); let ENT = [], ENT_AT = 0;
  function ents(now) {
    if (now - ENT_AT < 3600e3 && ENT.length) return ENT; ENT_AT = now;
    const w = new Map();
    try { for (const x of words() || []) { if (typeof x === 'string') { if (x.length >= 2) w.set(x, x); } else if (x?.name) for (const k of [x.name, ...(x.aliases || [])]) if (k && k.length >= 2) w.set(k, x.name); } } catch {}
    ENT = [...w.entries()].sort((a, b) => b[0].length - a[0].length); return ENT;
  }
  function hot(topic, n, now) { HOT.push({topic, n, at: now}); while (HOT.length > 5) HOT.shift(); bus.emit('topic.hot', {topic, n}); log('观察', `${n} 个人在说「${topic}」`); }
  function bySense(m, text, now, seen) {
    const go = () => {
      try {
        if (seen.size || text.length < 6 || /^[哈嘿hH23３？?！!。.～~\s]+$/.test(text)) return;
        const v = queryVec(text); if (!v) return;
        const r = SEM.add({uid: m.uid, v, text, at: now}); if (r) hot(r.topic, r.n, now);
      } catch {}
    };
    if (semDelay > 0) setTimeout(go, semDelay).unref?.(); else go();
  }
  function observe(m, text, now = Date.now()) {
    if (!m?.uid) return; const seen = new Set();
    for (const [k, topic] of ents(now)) {
      if (seen.has(topic) || !text.includes(k)) continue; seen.add(topic);
      const e = LEDGER.get(topic) || {uids: new Map(), pushedAt: 0}; e.uids.set(String(m.uid), now);
      for (const [u, t] of e.uids) if (now - t > 2 * 3600e3) e.uids.delete(u);
      LEDGER.set(topic, e);
      if (e.uids.size >= 3 && now - e.pushedAt > 6 * 3600e3) { e.pushedAt = now; hot(topic, e.uids.size, now); }
    }
    bySense(m, text, now, seen);
  }
  bus.on('chat', ({m, text, now, owner}) => { if (!owner) observe(m, text, now); });
  bus.publish('observe', () => HOT.slice());
  return {
    observe,
    line(now = Date.now()) { const h = HOT.filter(x => now - x.at < 2 * 3600e3).at(-1); return h ? `这阵子有 ${h.n} 个人都在说「${h.topic}」，大家挺在意这个，可以接着聊聊。` : ''; },
  };
}
