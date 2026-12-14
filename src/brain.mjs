// 鱼脑：把十二个器官装到一条信号线上，再把弹幕、互动、游戏状态变成信号。
// 这里只在本地算（记忆、心情、开不开口），不当场调大模型；后台器官（纠错、顶替、金句、自我卡）走 bg 预算。
// 思路参考 B 站视频《六个插件：给你的大肥鱼DSH装上灵魂》里的三个：半衰期遗忘的记忆、七根弦的心情、本地掷骰子的主动搭话。
import {join} from 'node:path';
import {createBus} from './bus.mjs';
import {assemble} from './assemble.mjs';
import {readJson, writeJsonAtomic, dayOf, hourOf} from './util.mjs';
import {createEmbedStore} from './embed.mjs';
import {createMoodOrgan} from './organs/mood.mjs';
import {createDriveOrgan} from './organs/drive.mjs';
import {createInitiativeOrgan} from './organs/initiative.mjs';
import {createJudgeOrgan} from './organs/judge.mjs';
import {createObserveOrgan} from './organs/observe.mjs';
import {createMemoryOrgan} from './organs/memory.mjs';
import {createCorrectOrgan} from './organs/correct.mjs';
import {createUpdateOrgan} from './organs/update.mjs';
import {createQuotesOrgan} from './organs/quotes.mjs';
import {createAffinityOrgan} from './organs/affinity.mjs';
import {createSelfOrgan} from './organs/self.mjs';
import {createSlangOrgan} from './organs/slang.mjs';

/** 后台大模型预算：每个来源每小时最多调几次，超了这一小时先不调（说话不拦）。 */
export const BG_BUDGET = {self: 2, correct: 6, update: 10, quotes: 2};

export function createBrain({dataDir, llm, embedder = null, game = () => null, persona, said = () => [], log = () => {}, ctxChars = 1800, bgBudget = {}, tz = 8, privateRe = null}) {
  const D = f => join(dataDir, f);
  const bus = createBus({log});
  const S = n => { const s = bus.scope(n, log); return {bus: s, log: s.log}; };
  const name = persona?.name || '大肥鱼';
  const names = persona?.names || [name];
  // 后台调用：失败 90 秒内先不打；每个来源每小时有预算
  const BGC = new Map(); let failAt = 0;
  const bg = src => async (prompt, max) => {
    if (!llm || Date.now() - failAt < 90000) return null;
    const h = Math.floor(Date.now() / 3600e3), k = `${h}|${src}`, n = BGC.get(k) || 0, cap = bgBudget[src] ?? BG_BUDGET[src] ?? 20;
    if (n >= cap) return null; BGC.set(k, n + 1);
    try { return await llm.json(prompt, {max}); } catch (e) { failAt = Date.now(); log('后台', src, e.message); return null; }
  };

  const embed = createEmbedStore({embedder, file: D('fish-vec.json'), log});
  const mood = createMoodOrgan({...S('mood'), file: D('organs/mood.json')});
  const drive = createDriveOrgan({...S('drive'), file: D('organs/drive.json')});
  const initiative = createInitiativeOrgan({...S('initiative')});
  const judge = createJudgeOrgan({...S('judge')});
  const observe = createObserveOrgan({...S('observe'), words: () => game()?.topics?.() || [], queryVec: t => embed.queryVec(t)});
  const memory = createMemoryOrgan({...S('memory'), file: D('organs/memory.json'), mergedFile: D('out/fish-mem-merged.jsonl'), queryVec: t => embed.queryVec(t), vecOf: embed.vecOf, embedUp: embed.up, game});
  createCorrectOrgan({...S('correct'), ask: bg('correct'), said, name});
  const update = createUpdateOrgan({...S('update'), ask: bg('update'), name});
  const quotes = createQuotesOrgan({...S('quotes'), ask: bg('quotes'), name, names, file: D('quotes.jsonl'), topFile: D('quotes-top.json'), pendingFile: D('organs/quotes-pending.json')});
  const affinity = createAffinityOrgan({...S('affinity'), file: D('organs/affinity.json')});
  const self = createSelfOrgan({...S('self'), ask: bg('self'), said, name, file: D('fish-self.json'), historyFile: D('out/fish-self-history.jsonl'), xFile: D('organs/self-x.json')});
  const slang = createSlangOrgan({...S('slang'), file: D('slang.json'), exprFile: D('expressions.json')});

  const B = {heat: [], lastDeaths: null, deathRun: [], praise: [], likes: [], lastQ: null};
  const push = (k, target, why, now = Date.now(), o = {}) => bus.emit('mood.push', {k, target, why, now, o});
  const PRAISE = /厉害|太强|好强|牛|666|6{3,}|nb|NB|好帅|太帅|可爱|聪明|进步|出师|稳了|漂亮/;
  const TECH = /模型|训练|数据|算法|延迟|代码|显卡|电脑|推理|视觉|识别|脚本|服务器|token|ai|AI/;
  const SELF = /我(?:换|改|现在|以前|不再|不喜欢|不爱|是|在|叫|喜欢|最喜欢|最爱|爱|今天|刚|明天|昨天|家|上学|上班|下班|学|做|玩|养|也|们家|老家|这边|这里)/;
  // 主播本人的私事不记：钱、家里、工作、学校这类。可以在 config.privateWords 里加自己的词。
  const OWNER_PRIV = privateRe || /钱|块|美元|工资|收入|存款|家里|老婆|老公|女朋友|男朋友|学校|专业|导师|公司|上班的地方|地址|电话|身份证|密码|token/i;

  /** 一条弹幕。m = {uid, name, text, at}；owner = 是不是主播本人。 */
  function onChat(m, {owner = false} = {}) {
    try {
      if (!m || m.historical) return;
      const text = String(m.text || '').trim(), now = Date.parse(m.at) || Date.now();
      if (!text || new RegExp(`^${name}[:：]`).test(text)) return;
      bus.emit('chat', {m, text, now, owner});
      if (text.length >= 4) embed.warmQuery(text);
      if (owner) {
        push('开心', 0.75, '主播在聊', now, {tag: '主播在聊'});
        if (PRAISE.test(text) && !/[？?]/.test(text)) push('得意', 0.75, '主播夸了', now, {step: 0.5, cap: 0.25, tag: '主播夸了'});
        if (text.length >= 6 && !OWNER_PRIV.test(text)) {
          const q = B.lastQ && now - B.lastQ.at < 120000 ? `（回答「${B.lastQ.text.slice(0, 30)}」）` : '';
          memory.remember(`主播说：${text}${q}`, {who: '主播本人', src: 'owner', imp: TECH.test(text) ? 4 : 3, at: now});
        }
        return;
      }
      B.heat.push(now); while (B.heat.length && now - B.heat[0] > 5 * 60000) B.heat.shift();
      if (/[？?吗]|怎么|为什么|多少|是不是|啥|什么/.test(text)) { B.lastQ = {text, at: now}; if (TECH.test(text)) push('好奇', 0.75, '有人问技术', now, {tag: '有人问技术'}); }
      if (text.length >= 4 && (SELF.test(text) || /以后叫我|别再叫我/.test(text)) && !/[？?]/.test(text))
        memory.remember(`${String(m.name || '观众').slice(0, 12)} 说过：${text}`, {who: String(m.name || ''), uid: m.uid, src: 'viewer', imp: 3, at: now});
      if (B.heat.filter(t => now - t < 3 * 60000).length >= 6) { push('开心', 0.75, '弹幕热闹', now, {tag: '弹幕热闹'}); push('兴奋', 0.55, '弹幕热闹', now, {tag: '弹幕热闹'}); }
      if (PRAISE.test(text) && !/[？?]/.test(text)) { B.praise = B.praise.filter(t => now - t < 2 * 60000); B.praise.push(now); if (B.praise.length >= 2) push('得意', 0.7, '大家在夸', now, {step: 0.4, cap: 0.2, tag: '大家在夸'}); }
    } catch (e) { log('鱼脑 读弹幕出错', e.message); }
  }
  /** 关注、点赞、礼物、上舰、醒目留言。e = {kind:'follow'|'like'|'gift'|'guard'|'superchat', paid, coins}。只是她自己的反应，不催礼物。 */
  function onInteract(e) {
    try {
      if (!e?.kind) return; const now = Date.now();
      if (e.kind === 'follow') push('开心', 0.75, '有人关注', now, {tag: '有人关注'});
      else if (e.kind === 'like') { B.likes.push(now); while (B.likes.length && now - B.likes[0] > 60000) B.likes.shift(); if (B.likes.length >= 5) push('开心', 0.7, '大家在点赞', now, {tag: '大家在点赞'}); }
      else if (e.kind === 'gift') { const big = e.paid && Number(e.coins) >= 10000; push('开心', big ? 0.9 : 0.8, '收到礼物', now, {step: big ? 0.5 : 0.4, cap: big ? 0.3 : 0.2, tag: '收到礼物'}); if (big) push('兴奋', 0.7, '收到礼物', now, {step: 0.4, cap: 0.25, tag: '收到礼物'}); }
      else if (e.kind === 'guard' || e.kind === 'superchat') { const tg = e.kind === 'guard' ? '有人上舰' : '收到醒目留言'; push('开心', 0.95, tg, now, {step: 0.6, cap: 0.35, tag: tg}); push('兴奋', 0.8, tg, now, {step: 0.5, cap: 0.3, tag: tg}); push('得意', 0.7, tg, now, {step: 0.5, cap: 0.3, tag: tg}); }
    } catch (err) { log('鱼脑 读互动出错', err.message); }
  }
  /** 每 15 秒一拍：欲望涨、按游戏状态推心情（倒下、打得久、深夜、冷场）。 */
  function onTick(now = Date.now()) {
    try {
      const last = B.heat.at(-1) || 0;
      bus.emit('tick', {now, quietMin: (now - last) / 60000});
      const g = game(); const st = g?.status?.() || null; const deaths = Number(g?.records?.()?.deathCount);
      if (Number.isFinite(deaths)) {
        if (B.lastDeaths != null && deaths > B.lastDeaths) {
          B.deathRun = B.deathRun.filter(t => now - t < 15 * 60000); B.deathRun.push(now); const many = B.deathRun.length >= 3;
          push('失落', many ? 0.8 : 0.6, many ? `15 分钟里倒了 ${B.deathRun.length} 次` : '刚倒下', now, {tag: '刚倒下'}); push('紧张', 0.2, '刚倒下', now); push('兴奋', 0.2, '刚倒下', now);
        }
        B.lastDeaths = deaths;
      }
      const fs = Number(st?.fightSecs) || 0;
      if (st?.bossActive && fs >= 150) { const why = `这一把打了 ${Math.floor(fs / 60)} 分多钟`; push('紧张', fs >= 300 ? 0.8 : 0.65, why, now); push('兴奋', 0.6, why, now); }
      const hr = hourOf(now, tz); if (hr >= 2 && hr < 7) push('困', 0.6, '深夜', now, {tag: '深夜'});
      if (now - last > 10 * 60000) push('开心', 0.35, '好一阵没人说话', now, {tag: '好一阵没人说话'});
    } catch (e) { log('鱼脑 读游戏出错', e.message); }
  }
  /** 大事（打过首领、新纪录……）：记一条，推一下心情。 */
  function onBigEvent(text, {imp = 3, happy = true} = {}) {
    const t = String(text || '').trim(); if (!t) return;
    memory.remember(t, {src: 'game', imp});
    if (!happy) return;
    const tag = /打过|击败|首杀/.test(t) ? '打过首领' : /新纪录|最好/.test(t) ? '打出新纪录' : /进入第/.test(t) ? '打进新阶段' : '刚有好事';
    const big = tag === '打过首领', now = Date.now(), why = t.slice(0, 14);
    push('兴奋', 0.85, why, now, {step: big ? 0.6 : 1 / 3, cap: big ? 0.35 : 0.15, tag});
    push('得意', big ? 0.9 : 0.7, why, now, {step: big ? 0.7 : 0.45, cap: big ? 0.45 : 0.25, tag});
    if (big) { push('开心', 0.9, why, now, {step: 0.6, cap: 0.35, tag}); push('失落', 0.15, why, now, {step: 0.8, cap: 0.5, tag}); }
  }
  /** 回观众时的人物卡：这个人说过的事 + 你们之间发生过的事。 */
  function personCard(uid, topic = '') {
    const facts = memory.personFacts(uid, {topic});
    const parts = facts.map(f => `（${f.ago}）${f.text}`);
    const al = affinity.line(uid); if (al) parts.push(al);
    return {text: parts.join('\n'), candidates: facts};
  }
  const CTX = {day: '', n: 0, drop: {}};
  function brainCtx(job) {
    try {
      const q = job.kind === 'reply' ? String(job.question || '') : String(job.topic || job.text || job.prompt || '').slice(0, 200);
      const t = assemble(bus.providers(), job, {budget: ctxChars, q});
      const d = dayOf(Date.now(), tz); if (CTX.day !== d) { CTX.day = d; CTX.n = 0; CTX.drop = {}; }
      CTX.n++; for (const n of job.ctxDropped || []) CTX.drop[n] = (CTX.drop[n] || 0) + 1;
      return t;
    } catch (e) { log('鱼脑 拼上下文出错', e.message); return ''; }
  }
  function markSpoken(cands, say, meta = {}) { memory.markSpoken(cands, say, Date.now()); bus.emit('fish.said', {text: say, kind: meta.kind || null, at: Date.now()}); }

  const timers = [];
  async function saveAll() {
    await Promise.all([memory.save(), drive.save(), mood.save(), affinity.save(), quotes.save(), self.save()]);
    await writeJsonAtomic(D('organs/signals.json'), {at: new Date().toISOString(), ...bus.stats(), ctx: CTX}).catch(() => {});
  }
  return {
    bus, mood, drive, initiative, judge, observe, memory, quotes, affinity, self, slang, embed,
    onChat, onInteract, onTick, onBigEvent, personCard, brainCtx, markSpoken,
    feel: (k, target, why, o = {}) => push(k, target, why, Date.now(), o),
    moodLite: () => ({...mood.lite(), drive: drive.view()}),
    async start() {
      bus.seed(readJson(D('organs/signals.json'), null));
      mood.load(); drive.load(); affinity.load(); quotes.load(); await memory.load();
      embed.start({list: () => memory.list()});
      memory.startDedup(); update.start(); quotes.start(); self.start();
      const a = setInterval(() => onTick(), 15000); a.unref?.();
      const b = setInterval(() => void saveAll(), 60000); b.unref?.();
      timers.push(a, b);
      log('鱼脑', `记忆 ${memory.S.mem.length} 条`);
    },
    async stop() { for (const t of timers) clearInterval(t); for (const o of [mood, memory, update, quotes, self]) o.stop?.(); await embed.stop(); await saveAll(); },
    view() { return {...memory.view(), mood: mood.view(), drive: drive.view(), signals: bus.stats().count, health: bus.health(), embed: embed.view(), ctx: CTX, gate: {ok: initiative.S.ok, no: initiative.S.no}}; },
  };
}
