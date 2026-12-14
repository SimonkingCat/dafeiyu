// 欲望器官：她自己「想说话」的五种冲动，每种 0～1。
//   share 分享、ask 提问（直播间安静 5 分钟以上涨得快一半）、invite 请大家留下、confide 说说感受、play 想叫大家派活/投票。
// 按心情涨（开心得意时爱分享、好奇时爱问、失落紧张时想倾诉；困了都涨得慢）。到 FIRE=0.7 算真想说，说过回落到 REST=0.1。
// 闭环：说了有人接 → 开心一点；没人接 → 失落一点，这种冲动清零。
// 思路参考 B 站 UP 主 玛露Marrow 的 SurfCore「目的机制」；代码是自己写的，没有搬它的代码（它的许可证不允许商用）。
// 收：tick {now, quietMin} · topic.hot（提问、分享各 +0.2）
// 发：drive.spoke {need} · drive.outcome {need, ok, mood}
// 读：mood    公开：drive
import {readJson, writeJsonAtomic} from '../util.mjs';

export const NEEDS = Object.freeze({
  share: {label: '分享', rate: 0.010}, ask: {label: '提问', rate: 0.012}, invite: {label: '邀请', rate: 0.010},
  confide: {label: '倾诉', rate: 0.006}, play: {label: '想玩', rate: 0.008},
});
export const FIRE = 0.7, REST = 0.1;
export const newDrives = () => Object.fromEntries(Object.keys(NEEDS).map(k => [k, {v: 0.3, at: 0, n: 0}]));
export function fixDrives(D) { const out = newDrives(); for (const k of Object.keys(out)) { const d = D?.[k]; if (d && Number.isFinite(d.v)) out[k] = {v: Math.max(0, Math.min(1, d.v)), at: Number(d.at) || 0, n: Number(d.n) || 0}; } return out; }
export function moodBoost(k, M) {
  const g = x => Number(M?.[x]?.v) || 0;
  const f = {share: 0.6 + g('开心') + 0.6 * g('得意') + 0.4 * g('兴奋'), ask: 0.5 + 1.2 * g('好奇'), invite: 0.4 + g('开心') + 0.3 * g('兴奋'), confide: 0.3 + 1.5 * g('失落') + g('紧张'), play: 0.4 + g('兴奋') + 0.6 * g('好奇') + 0.4 * g('开心')}[k] ?? 1;
  return Math.max(0.1, f * (1 - 0.6 * g('困')));
}
export function riseDrives(D, M, dtMin, {quietMin = 0} = {}) {
  if (!(dtMin > 0)) return D;
  const dt = Math.min(dtMin, 30); // 关机很久回来也最多补 30 分钟
  for (const [k, d] of Object.entries(D)) { let r = NEEDS[k].rate * moodBoost(k, M) * dt; if (k === 'ask' && quietMin >= 5) r *= 1.5; d.v = Math.min(1, d.v + r); }
  return D;
}
export function topNeed(D, allowed = Object.keys(NEEDS), min = FIRE) { let best = null; for (const k of allowed) { const v = D?.[k]?.v ?? 0; if (v >= min && (!best || v > D[best].v)) best = k; } return best; }
export function outcome(D, k, ok) {
  if (!D?.[k]) return null;
  if (ok) return ['开心', 0.65, '有人接话', {step: 0.3, cap: 0.1}];
  D[k].v = 0; return ['失落', 0.35, '没人接话', {step: 0.3, cap: 0.08}];
}
const SAY = {share: '跟大家分享点什么（刚发生的事、幕后小事、你刚想到的）', ask: '问问在场的人一个好回答的问题', invite: '请在看的朋友留下来（点个关注）', confide: '说说你自己此刻的感受', play: '叫大家给你派个活，或者投票选接下来干什么'};
export function driveLine(D, allowed = Object.keys(NEEDS)) { const k = topNeed(D, allowed, 0.5); return k ? `这会儿你最想${SAY[k]}。` : ''; }
export const driveView = D => Object.fromEntries(Object.entries(D || {}).map(([k, d]) => [k, Math.round(d.v * 100) / 100]));

export function createDriveOrgan({bus, file, log = () => {}}) {
  let D = newDrives(), at = 0, dirty = false;
  bus.on('tick', ({now = Date.now(), quietMin = 0} = {}) => { const dt = at ? (now - at) / 60000 : 0; at = now; riseDrives(D, bus.read('mood'), dt, {quietMin}); dirty = true; });
  bus.on('topic.hot', () => { for (const k of ['ask', 'share']) D[k].v = Math.min(1, D[k].v + 0.2); dirty = true; });
  bus.publish('drive', () => driveView(D));
  return {
    load() { D = fixDrives(readJson(file, null)?.drive); },
    async save() { if (!dirty) return; dirty = false; try { await writeJsonAtomic(file, {at: new Date().toISOString(), drive: D}); } catch (e) { dirty = true; log('欲望器官 存盘出错', e.message); } },
    want: k => (D?.[k]?.v ?? 0) >= FIRE,
    top: (allowed, min) => topNeed(D, allowed, min),
    line: allowed => driveLine(D, allowed),
    satisfied(k, now = Date.now()) { const d = D[k]; if (!d) return; d.v = REST; d.at = now; d.n++; dirty = true; bus.emit('drive.spoke', {need: k}); },
    feedback(k, ok) { const p = outcome(D, k, ok); dirty = true; bus.emit('drive.outcome', {need: k, ok: !!ok, mood: p || null}); },
    view: () => driveView(D),
  };
}
