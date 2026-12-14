// 信号线：器官之间不直接调用、不改别人的数据，只做这几件事：
//   emit(信号, 内容) 发信号；on(信号, 处理) 收信号；
//   publish(名字, () => 只读视图) 公开自己的状态；read(名字) 读别人公开的状态；
//   provide(名字, {order, prio, max, when}, (job, q) => 文字) 登记自己要交进提示词的一段话（见 assemble.mjs）。
// 一个处理出错只记日志，不影响别的器官。scope(器官名) 给每个器官一条自己的线，出错和干活都记在它名下（health()）。
import {dayOf} from './util.mjs';

export function createBus({log = () => {}, clock = Date.now} = {}) {
  const subs = new Map(), views = new Map(), recent = [], H = {}, PROV = [];
  let day = '', count = {};
  const roll = () => { const d = dayOf(clock()); if (d !== day) { day = d; count = {}; for (const h of Object.values(H)) h.errors = 0; } };
  const hp = name => H[name] || (H[name] = {errors: 0, lastErr: null, lastErrAt: 0, lastActive: 0});
  const B = {
    on(type, fn, owner = null) {
      const w = p => {
        try { fn(p); if (owner) hp(owner).lastActive = clock(); }
        catch (e) { const m = String(e?.message || e).slice(0, 120); log('信号线 处理出错', owner || '', type, m); if (owner) B.fail(owner, `${type}：${m}`); }
      };
      (subs.get(type) || subs.set(type, []).get(type)).push(w);
      return () => { const a = subs.get(type); const i = a ? a.indexOf(w) : -1; if (i >= 0) a.splice(i, 1); };
    },
    emit(type, payload = {}, owner = null) {
      roll(); count[type] = (count[type] || 0) + 1; if (owner) hp(owner).lastActive = clock();
      if (type !== 'tick') { recent.push({at: clock(), type, p: JSON.stringify(payload ?? {}).slice(0, 120)}); if (recent.length > 60) recent.shift(); }
      for (const fn of subs.get(type) || []) fn(payload);
    },
    publish(name, view) { views.set(name, view); },
    read(name) { try { return views.get(name)?.() ?? null; } catch { return null; } },
    provide(name, spec, fn) { const i = PROV.findIndex(p => p.name === name); const p = {name, order: 50, prio: 50, max: 0, ...spec, fn}; if (i >= 0) PROV[i] = p; else PROV.push(p); },
    providers() { return PROV.slice(); },
    fail(owner, msg) { roll(); const h = hp(owner); h.errors++; h.lastErr = String(msg).slice(0, 120); h.lastErrAt = clock(); },
    alive(owner) { hp(owner).lastActive = clock(); },
    seed(saved) {
      try {
        if (saved?.day !== dayOf(clock())) return;
        day = saved.day; for (const [k, v] of Object.entries(saved.count || {})) count[k] = (count[k] || 0) + Number(v || 0);
      } catch {}
    },
    health() { roll(); return JSON.parse(JSON.stringify(H)); },
    stats() { roll(); return {day, count: {...count}, recent: recent.slice(-20), organs: [...views.keys()], health: B.health()}; },
    scope(owner, baseLog = log) {
      return {
        on: (t, fn) => B.on(t, fn, owner),
        emit: (t, p) => B.emit(t, p, owner),
        publish: B.publish, read: B.read, alive: () => B.alive(owner),
        provide: (n, s, fn) => B.provide(n, s, (job, q) => { try { return fn(job, q); } catch (e) { B.fail(owner, `交话出错：${String(e?.message || e).slice(0, 80)}`); return ''; } }),
        log: (...a) => { if (/出错|没写成|没学成/.test(String(a[0] || '') + String(a[1] || ''))) B.fail(owner, a.join(' ')); else B.alive(owner); baseLog(...a); },
      };
    },
  };
  return B;
}
