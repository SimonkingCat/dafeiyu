// 好感器官：只记「你和这个人之间发生过什么」（被你逗笑、纠正过你、你拒过 TA 的活），回 TA 的时候给她看。
// 不按发言次数加分：喜不喜欢一个人是她自己的感觉。每人留最近 8 件、30 天；同一件事 6 小时内不重复记。
// 收：quote.reaction · memory.corrected（只收观众的）· judge.decline    公开：affinity
import {readJson, writeJsonAtomic} from '../util.mjs';
const day = (t, tz = 8) => new Date(t + tz * 3600e3).toISOString().slice(5, 10);
export function createAffinityOrgan({bus, file, log = () => {}}) {
  let P = {}, dirty = false;
  function note(uid, text, at = Date.now()) {
    if (!uid || !text) return; const a = P[uid] || (P[uid] = []);
    const last = a.at(-1); if (last && last.text === text && at - last.at < 6 * 3600e3) return;
    a.push({at, text: String(text).slice(0, 90)}); while (a.length > 8) a.shift(); dirty = true;
  }
  bus.on('quote.reaction', ({uid, said, kind}) => note(uid, `被你那句「${String(said).slice(0, 30)}」${kind || '逗笑了'}`));
  bus.on('memory.corrected', ({uid, fresh, src}) => { if (src === 'viewer' && uid) note(String(uid), `纠正过你：${String(fresh).replace(/^.{0,12}? 说：/, '').slice(0, 50)}`); });
  bus.on('judge.decline', ({by, label, why}) => { if (by) note(String(by), `派过「${String(label).slice(0, 20)}」，你没接（${String(why).slice(0, 20)}）`); });
  bus.publish('affinity', () => ({people: Object.keys(P).length}));
  return {
    load() { P = readJson(file, null)?.people || {}; const cut = Date.now() - 30 * 86400e3; for (const k of Object.keys(P)) { P[k] = P[k].filter(e => e.at >= cut); if (!P[k].length) delete P[k]; } },
    async save() { if (!dirty) return; dirty = false; try { await writeJsonAtomic(file, {at: new Date().toISOString(), people: P}); } catch (e) { dirty = true; log('好感 存盘出错', e.message); } },
    note,
    line(uid) { const a = uid ? P[String(uid)] : null; if (!a?.length) return ''; return `你和 TA 之间最近发生的事（只是经历，喜不喜欢 TA 你自己定）：${a.slice(-5).map(e => `${day(e.at)} ${e.text}`).join('；')}`; },
  };
}
