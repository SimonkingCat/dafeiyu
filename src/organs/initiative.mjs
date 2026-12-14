// 主动器官：她自己找话说之前先问这里开不开口（不花 token，本地掷骰子）。
// 「主动」= proactive 标记、filler（冷场闲聊）、priority ≤3 的 comment。回观众、播报、道谢不管。
// 规则：主播本人 90 秒内说过话不插嘴；1 分钟内 ≥5 条弹幕不闲聊；两句主动的话至少隔 60 秒；
//   概率 p = 基础(filler 0.6 / 其他 0.75) × 安静程度 × (0.75 + 0.6×活力 − 0.5×困)，同一种 5 分钟内第二次减半，夹在 0.05～0.95。
// 收：chat {owner, now}    读：mood    发：initiative.allow / initiative.deny    公开：initiative
const isProactive = job => job.proactive === true || job.kind === 'filler' || (job.kind === 'comment' && (job.priority ?? 1) <= 3);
export function createInitiativeOrgan({bus, gap = 60000}) {
  const S = {ownerAt: 0, heat: [], holdUntil: 0, lastAt: 0, lastEv: {}, ok: 0, no: {}, byEv: {}};
  bus.on('chat', ({owner, now = Date.now()} = {}) => { if (owner) S.ownerAt = now; else { S.heat.push(now); while (S.heat.length && now - S.heat[0] > 5 * 60000) S.heat.shift(); } });
  bus.publish('initiative', () => ({ok: S.ok, no: {...S.no}, byEv: {...S.byEv}, lastAt: S.lastAt}));
  function gate(job, {lastSpokeAt = 0, now = Date.now(), rnd = Math.random} = {}) {
    const ev = job.ev || job.kind || '?';
    const no = (why, quiet = false) => { S.no[why] = (S.no[why] || 0) + 1; if (!quiet) bus.emit('initiative.deny', {ev, kind: job.kind, why}); return {ok: false, why, quiet}; };
    if (!isProactive(job)) { if (job.kind === 'comment' && (job.priority ?? 1) <= 5 && !job.must && now - S.ownerAt < 90000) return no('主播刚在聊'); return {ok: true}; }
    if (job.kind === 'filler' && now < S.holdUntil) return no('还在等', true);
    if (now - S.ownerAt < 90000) return no('主播刚在聊');
    const heat = S.heat.filter(t => now - t < 60000).length; if (heat >= 5 && job.kind === 'filler') return no('弹幕正热闹');
    if (now - S.lastAt < gap) return no('刚主动说过');
    const M = bus.read('mood') || {}, v = k => Number(M[k]?.v) || 0, energy = (v('开心') + v('兴奋')) / 2, quiet = (now - lastSpokeAt) / 1000;
    let p = (job.kind === 'filler' ? 0.6 : 0.75) * (quiet < 20 ? 0.25 : quiet < 60 ? 0.65 : 1) * (0.75 + 0.6 * energy - 0.5 * v('困'));
    if (now - (S.lastEv[ev] || 0) < 5 * 60000) p *= 0.5;
    p = Math.max(0.05, Math.min(0.95, p));
    if (rnd() < p) { S.ok++; S.lastAt = now; S.lastEv[ev] = now; S.byEv[ev] = (S.byEv[ev] || 0) + 1; bus.emit('initiative.allow', {ev, kind: job.kind}); return {ok: true, p}; }
    if (job.kind === 'filler') S.holdUntil = now + 45000 + Math.floor(rnd() * 75000);
    return no('掷骰子没开口');
  }
  return {gate, isProactive, S};
}
