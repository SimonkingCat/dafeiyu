// 纠错器官（思路学自 MaiBot「记忆反馈纠错」，没有搬它的代码）：
// 有人说「不对 / 搞错了 / 其实是……」，后台让大模型判一下：是不是在纠正她？纠正的是哪条记忆？正确说法是什么？
//   主播本人纠正的：旧记忆降级（以后不再想起），新说法记成「被纠正后的说法」。
//   观众纠正的：只记一条「某某说：……」，不降级旧的（防止有人故意乱纠正）。
// 收：chat    读：memory    发：memory.corrected {id, old, fresh, who, uid, src}    公开：correct
// 花费：后台预算 correct；同一个观众 10 分钟最多判一次。
export const LOOKS = /不对|不是这样|错了|搞错|记错|说错|其实是|其实已经|早就|早都|不是.{1,12}是/;
export function looksLikeCorrection(text) { const t = String(text || ''); return t.length >= 5 && t.length <= 120 && LOOKS.test(t) && !/[？?]$/.test(t); }
export function createCorrectOrgan({bus, ask, said = () => [], name = '大肥鱼', log = () => {}}) {
  const last = new Map(); const n = {seen: 0, ok: 0};
  bus.publish('correct', () => ({...n}));
  async function judge({m, text, now = Date.now(), owner}) {
    const key = owner ? 'owner' : String(m?.uid || '');
    if (!owner && now - (last.get(key) || 0) < 10 * 60000) return; last.set(key, now); n.seen++;
    const cands = bus.read('memory')?.recall?.(text, {k: 5}) || [];
    const lines = said().map(s => `- ${String(s).slice(0, 100)}`).join('\n') || '（无）';
    const prompt = `你在帮直播间 AI 主播「${name}」核对她的记忆。${owner ? '主播本人' : '一位观众'}刚刚说：「${text}」
她刚说过的话：
${lines}
她记得的相关的事（带编号）：
${cands.map((c, i) => `${i + 1}. ${c.text}`).join('\n') || '（无）'}
判断：这句话是不是在纠正她（说她讲错了、记错了，或者告诉她情况已经变了）？如果是，纠正的是上面哪一条（编号，对不上就 0），正确的说法是什么（一句完整的话，写清楚主语，不超过 60 字）。
只输出 JSON：{"纠正":true/false,"编号":0,"正确说法":"…"}`;
    const j = await ask(prompt, 300); if (!j || !j.纠正 || !j.正确说法) return;
    const i = Number(j.编号) || 0, c = i >= 1 && i <= cands.length ? cands[i - 1] : null;
    const fresh = owner ? String(j.正确说法).slice(0, 80) : `${String(m?.name || '观众').slice(0, 12)} 说：${String(j.正确说法).slice(0, 70)}`;
    n.ok++;
    bus.emit('memory.corrected', {id: owner && c ? c.id : null, old: c?.text || '', fresh, who: owner ? '主播本人' : String(m?.name || ''), uid: owner ? null : m?.uid || null, src: owner ? 'owner' : 'viewer'});
    log('纠错', owner ? '主播本人' : '观众', `新：${fresh.slice(0, 40)}`);
  }
  bus.on('chat', p => { if (!looksLikeCorrection(p?.text)) return; void judge(p).catch(e => log('纠错 出错', String(e?.message || e).slice(0, 80))); });
  return {judge};
}
