// 心情器官：七根弦（开心、兴奋、紧张、失落、好奇、得意、困）。
// 被事情推一下只走差值的三分之一、一次最多 0.15（大事可以给更大的 step/cap）；平时按半衰期 20 分钟回到常态，
// 顶在 0.8 以上超过 30 分钟就改成 5 分钟回落，不会被定死。
// 收：mood.push {k, target, why, now, o} · drive.outcome {mood} · topic.hot {topic}
// 发：mood.shift {k, why}
// 公开：mood（原始七根弦）· mood.lite（离常态最远的两种 + 表情）
// 交话：mood（order 50，prio 80，max 160）
import {BASE, describeMood} from '../mind.mjs';
import {readJson, writeJsonAtomic} from '../util.mjs';

export const moodNew = () => Object.fromEntries(Object.keys(BASE).map(k => [k, {v: BASE[k], why: '', at: 0, highSince: 0}]));
export function fixMood(j) { return {...moodNew(), ...Object.fromEntries(Object.entries(j || {}).filter(([k]) => k in BASE))}; }
export function pushMood(M, k, target, why, now = Date.now(), o = {}) {
  const s = M[k]; if (!s) return false;
  const step = o.step ?? 1 / 3, cap = o.cap ?? 0.15;
  let d = (target - s.v) * step; d = Math.max(-cap, Math.min(cap, d));
  s.v = Math.max(0.05, Math.min(0.95, s.v + d));
  if (Math.abs(d) > 0.02) { s.why = why; s.at = now; s.tag = o.tag || null; }
  return true;
}
export function relaxMood(M, now = Date.now()) {
  for (const [k, s] of Object.entries(M)) {
    const dt = Math.min(10 * 60000, now - (s.t0 || now)); s.t0 = now;
    const hl = s.v > 0.8 && s.highSince && now - s.highSince > 30 * 60000 ? 5 * 60000 : 20 * 60000;
    s.v = BASE[k] + (s.v - BASE[k]) * Math.pow(0.5, dt / hl);
    if (s.v > 0.8) s.highSince ||= now; else s.highSince = 0;
  }
}
/** 浮层用：离常态最远的两种、该摆什么表情（happy/sad/wide/sleepy）。原因只给 tag（短标签）。 */
export function liteMood(M, now = Date.now()) {
  const up = Object.entries(M).map(([k, s]) => ({k, v: Math.round(s.v * 100) / 100, d: Math.round((s.v - BASE[k]) * 100) / 100, tag: now - (s.at || 0) < 20 * 60000 ? (s.tag || '') : ''}))
    .filter(x => x.d > 0.15).sort((a, b) => (b.d * (b.k === '困' ? 0.5 : 1)) - (a.d * (a.k === '困' ? 0.5 : 1))).slice(0, 2)
    .map(x => ({...x, lvl: x.d >= 0.3 && x.k !== '困' ? '很' : '有点'}));
  const top = up[0]?.k;
  const face = !top ? null : /开心|兴奋|得意/.test(top) ? 'happy' : top === '失落' ? 'sad' : top === '紧张' ? 'wide' : top === '困' ? 'sleepy' : null;
  return {at: now, top: up, face, all: Object.fromEntries(Object.entries(M).map(([k, s]) => [k, Math.round(s.v * 100) / 100])), base: BASE};
}

export function createMoodOrgan({bus, file, log = () => {}}) {
  let M = moodNew(), dirty = false; const RING = [];
  const push = ({k, target, why, now = Date.now(), o = {}} = {}) => {
    const before = M[k]?.v;
    if (pushMood(M, k, target, why, now, o)) { dirty = true; if (Math.abs(M[k].v - (before ?? 0)) > 0.02) bus.emit('mood.shift', {k, why}); }
  };
  bus.on('mood.push', push);
  bus.on('drive.outcome', ({mood}) => { if (mood) push({k: mood[0], target: mood[1], why: mood[2], o: mood[3]}); });
  bus.on('topic.hot', ({topic}) => push({k: '好奇', target: 0.7, why: `大家在说${topic}`, o: {step: 0.3, cap: 0.1}}));
  bus.publish('mood', () => M);
  bus.publish('mood.lite', () => { relaxMood(M); return liteMood(M); });
  bus.provide('mood', {order: 50, prio: 80, max: 160}, () => { relaxMood(M); return describeMood(M, Date.now()); });
  const tm = setInterval(() => { try { relaxMood(M); RING.push([Date.now(), ...Object.keys(BASE).map(k => Math.round(M[k].v * 100) / 100)]); if (RING.length > 1440) RING.shift(); } catch {} }, 60000); tm.unref?.();
  return {
    load() { const j = readJson(file, null); M = fixMood(j?.mood); },
    async save() { if (!dirty) return; dirty = false; try { await writeJsonAtomic(file, {at: new Date().toISOString(), mood: M}); } catch (e) { dirty = true; log('心情器官 存盘出错', e.message); } },
    push,
    view: () => { relaxMood(M); return Object.fromEntries(Object.entries(M).map(([k, s]) => [k, Math.round(s.v * 100) / 100])); },
    lite: (now = Date.now()) => { relaxMood(M, now); return liteMood(M, now); },
    detail: (now = Date.now()) => { relaxMood(M, now); return {at: now, keys: Object.keys(BASE), base: BASE, line: describeMood(M, now), ring: RING}; },
    stop() { clearInterval(tm); },
  };
}
