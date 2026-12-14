// 房间记录：本场的弹幕和她说过的话（内存），加上每位观众最近 8 回聊天（存 viewers.json）。
// 回弹幕时拼「本场最近半小时的对话」和「你跟这个人聊过的」；陪看闲聊时拼「刚才房间里的对话」。
// 只存渠道给的 uid、显示名和原话，不存别的个人信息。删 data/ 目录就全没了。
import {readJson, writeJsonAtomic} from './util.mjs';
const clip = (s, n) => [...String(s || '')].slice(0, n).join('');

export function createRoom({file, max = 600, hostName = '大肥鱼', log = () => {}}) {
  const L = []; let V = {}, dirty = false;
  return {
    load() { V = readJson(file, null)?.viewers || {}; },
    async save() { if (!dirty) return; dirty = false; try { await writeJsonAtomic(file, {at: new Date().toISOString(), viewers: V}); } catch (e) { dirty = true; log('房间记录 存盘出错', e.message); } },
    /** 观众或主播本人的一条弹幕 */
    heard(m, {owner = false} = {}) { L.push({at: Date.parse(m.at) || Date.now(), uid: m.uid ? String(m.uid) : null, name: owner ? '主播本人' : clip(m.name || '观众', 16), text: clip(m.text, 120)}); if (L.length > max) L.shift(); },
    /** 她自己说的一句 */
    spoke({text, to = null, kind = null}) { L.push({at: Date.now(), uid: null, name: hostName, me: true, to, kind, text: clip(text, 140)}); if (L.length > max) L.shift(); },
    /** 本场最近的对话，旧 → 新 */
    recent({mins = 30, max = 20, skip = new Set(), omitU = new Set()} = {}) {
      const now = Date.now();
      return L.filter(x => now - x.at < mins * 60000 && !skip.has(`${x.uid}|${x.text}`) && !(x.uid && omitU.has(x.uid))).slice(-max)
        .map(x => x.me ? `你${x.to ? `→${x.to}` : ''}：${x.text}` : `${x.name}：${x.text}`);
    },
    /** 她最近说过的 n 句 */
    mine(n = 10) { return L.filter(x => x.me).slice(-n).map(x => x.text); },
    /** 回过某人一句后记下来；相隔 3 小时以上算新来一回 */
    chat(uid, name, said, reply) {
      if (!uid) return; const k = String(uid); const v = V[k] || (V[k] = {name: '', visits: 0, last: 0, history: []});
      const now = Date.now(); if (now - (v.last || 0) > 3 * 3600e3) v.visits++;
      v.name = clip(name, 16); v.last = now; v.history.push({at: now, said: clip(said, 80), reply: clip(reply, 90)}); while (v.history.length > 8) v.history.shift(); dirty = true;
    },
    /** 给回某人时看的一段：本场他说过的 + 以前聊过的几回 */
    viewer(uid, {max = 4} = {}) {
      if (!uid) return ''; const k = String(uid); const now = Date.now();
      const here = L.filter(x => x.uid === k && now - x.at < 6 * 3600e3).slice(-max - 1, -1).map(x => `TA：${x.text}`);
      const v = V[k]; const before = (v?.history || []).slice(-3).map(h => `（${new Date(h.at + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ')}）TA：${h.said} → 你：${h.reply}`);
      const out = [];
      if (v?.visits > 1) out.push(`TA 来过 ${v.visits} 回了。`);
      if (before.length) out.push(`以前聊过的：\n${before.join('\n')}`);
      if (here.length) out.push(`TA 本场刚才说的：\n${here.join('\n')}`);
      return out.join('\n');
    },
    lastHeardAt() { const x = [...L].reverse().find(y => !y.me); return x?.at || 0; },
  };
}
