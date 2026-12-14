// 判断器官：观众给她派活（比如在游戏里做某件事）时，她自己愿不愿意。
// 选项上的 tags 由游戏适配器打：伤害路人/欺负弱小 不干；冒险 在很紧张（≥0.75）时不干；跑腿 在很困（≥0.85）时不干；
// 同一个人 10 分钟最多派 3 件。理由会照实回给观众，所以写成她的口吻。没打标签的一律愿意。
// 读：mood    发：judge.decline {label, why, by}    公开：judge
export function makeConsent({mood = () => null, clock = Date.now, perPerson = 3, windowMin = 10} = {}) {
  const recent = new Map();
  return function consent(option, {by = null} = {}) {
    const tags = new Set(option?.tags || []), M = mood() || {}, g = k => Number(M?.[k]?.v) || 0, now = clock();
    if (tags.has('伤害路人') || tags.has('欺负弱小')) return {ok: false, why: '这种欺负人的事本鱼不干～换一个吧'};
    if (tags.has('冒险') && g('紧张') >= 0.75) return {ok: false, why: '本鱼这会儿有点慌，等这波稳住再冒险'};
    if (tags.has('跑腿') && g('困') >= 0.85) return {ok: false, why: '本鱼有点困了，跑腿的先缓缓'};
    if (by) {
      const k = String(by), list = (recent.get(k) || []).filter(t => now - t < windowMin * 60000);
      if (list.length >= perPerson) { recent.set(k, list); return {ok: false, why: '你刚派过好几件啦，让别人也派一个～'}; }
      list.push(now); recent.set(k, list);
    }
    return {ok: true};
  };
}
export function createJudgeOrgan({bus}) {
  const rule = makeConsent({mood: () => bus.read('mood')}); const n = {ok: 0, no: 0};
  bus.publish('judge', () => ({...n}));
  return {
    consent(option, ctx = {}) {
      const r = rule(option, ctx);
      if (r.ok) n.ok++; else { n.no++; bus.emit('judge.decline', {label: option?.label || '', why: r.why, by: ctx.by || null}); }
      return r;
    },
  };
}
