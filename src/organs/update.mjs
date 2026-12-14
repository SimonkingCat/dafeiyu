// 新旧顶替器官（思路学自 Zep / Graphiti「事实带有效期，新的顶掉旧的，旧的留着当历史」，没有搬代码）：
// 新记下一条（主播说的、游戏大事、观众说自己的事），后台看它是不是让某条旧记忆「过时了」。
//   例：旧「这个首领打不过」← 新「一命没倒打过了」；旧「小王住北京」← 新「小王搬到上海了」。
// 过时的旧记忆不删，标上被谁顶替、哪天起不成立；想起来时带「这是以前的情况」。
// 收：memory.added    读：memory    发：memory.superseded {oldId, newId, old, fresh}    公开：update
// 花费：攒 2 分钟一批，一批最多 4 条；后台预算 update。
export function createUpdateOrgan({bus, ask, name = '大肥鱼', log = () => {}, every = 2 * 60000}) {
  const Q = []; const n = {checked: 0, superseded: 0}; let tm = null;
  bus.publish('update', () => ({...n}));
  bus.on('memory.added', p => {
    if (!p?.text || String(p.text).length < 6) return;
    if (!['owner', 'game', 'event', 'viewer'].includes(p.src)) return;
    if (/第\s*\d+\s*(次|条命)/.test(p.text)) return; // 计数类不看，省预算
    Q.push(p); if (Q.length > 20) Q.shift();
  });
  async function run() {
    if (!Q.length) return; const batch = Q.splice(0, 4); const mem = bus.read('memory'); if (!mem?.recall) return;
    const items = [];
    for (const p of batch) { const c = mem.recall(p.text, {k: 4}).filter(m => m.id !== p.id && (p.src !== 'viewer' || m.uid === String(p.uid || '')) && m.t < (p.at || Date.now())); if (c.length) items.push({p, c}); }
    if (!items.length) return; n.checked += items.length;
    const prompt = `你在帮直播间 AI 主播「${name}」整理记忆。每组里有一条「新记下的事」和几条「以前记的事」。
判断：新的这条是不是让以前的某条「不再成立」了（情况变了、进度往前了、被更新了）。只是话题相近、或者两条可以同时成立的，不算。
${items.map((it, i) => `第 ${i + 1} 组 新：${it.p.text}\n${it.c.map((m, j) => `  旧 ${j + 1}：${m.text}`).join('\n')}`).join('\n')}
只输出 JSON：{"顶替":[{"组":1,"旧":2}]}（没有就给空数组）`;
    const j = await ask(prompt, 300); if (!j || !Array.isArray(j.顶替)) return;
    for (const r of j.顶替) {
      const it = items[(Number(r.组) || 0) - 1]; const old = it?.c[(Number(r.旧) || 0) - 1]; if (!it || !old) continue;
      n.superseded++; bus.emit('memory.superseded', {oldId: old.id, newId: it.p.id, old: old.text, fresh: it.p.text});
      log('新旧顶替', `旧：${old.text.slice(0, 30)}`, `新：${String(it.p.text).slice(0, 30)}`);
    }
  }
  return {start() { tm = setInterval(() => void run().catch(e => log('新旧顶替 出错', String(e?.message || e).slice(0, 80))), every); tm.unref?.(); }, stop() { clearInterval(tm); }, run, _q: Q};
}
