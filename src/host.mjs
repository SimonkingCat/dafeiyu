// 说话主机：嘴。事件 → 排队 → 问模型 → 筛 → 语音 → 推给浮层。同一时间只说一句。
//   enqueue：主动的话先过主动闸门；回复最多排 6 条，满了丢最不重要、最早的；新点评顶掉排队中的闲聊和同级以下点评；按优先级排。
//   pump：排太久的扔掉（回复 120 秒、其他 90 秒，播报不过期）→ 几条回复并成一句 → 拼上下文（房间 + 知识库 + 鱼脑）→ 问模型
//     → 卡住了 40 秒后重答一次 → 跟最近 40 句太像（4-gram Dice >0.5）就重写一次，还像就不说 → 筛 → 截 120 字 → 话题冷却
//     → 合成语音 → 推 speech 事件 → 等这句播完（最多 40 秒）再说下一句。
import {createHash, randomUUID} from 'node:crypto';
import {writeFile, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {estTokens, fitCtx, g4, overused} from './mind.mjs';
import {makePersona} from './persona.mjs';
import {filterLine} from './filter.mjs';
import {appendLine} from './util.mjs';

export const QUIET_KINDS = ['comment', 'filler', 'welcome'];
const REALQ = /[？?]|吗|怎么|为什么|为啥|什么|啥|多少|几[个次天点号岁]|能不能|会不会|是不是|有没有|哪|如何|咋|呢|求|教|讲讲|说说|介绍|解释|区别|原理/;
// 心情 → 给语音的一句语气指令（CosyVoice 这类支持 instruct 的 TTS 才用得上）
export const MOOD_SAY = {开心: ['用开心、轻快的语气说', '非常开心、带着笑意地说'], 兴奋: ['用兴奋的语气说，语速稍快', '特别兴奋、激动地说，语速快一点'], 紧张: ['用有点紧张的语气说', '很紧张、有点着急地说'], 失落: ['用有点低落的语气说，语速稍慢', '很失落、带点委屈地说，语速慢一点'], 好奇: ['用好奇、感兴趣的语气说', '非常好奇、追问似的说'], 得意: ['用得意、有点小骄傲的语气说', '特别得意、骄傲地说'], 困: ['用懒洋洋、有点困的语气说', '困得不行、迷迷糊糊地说']};

export function parseLine(raw) {
  const text = String(raw ?? '').trim(); if (!text) return {};
  const object = text.match(/\{[\s\S]*\}/)?.[0];
  try { const v = JSON.parse(object || text); if (typeof v === 'string') return {say: v.trim()}; if (!v || typeof v !== 'object' || Array.isArray(v)) return {}; return {...v, say: typeof v.say === 'string' ? v.say.trim() : ''}; }
  catch { if (object || /^[{\[`]/.test(text)) return {}; return {say: text.replace(/^[“"]|[”"]$/g, '')}; }
}

export class Host {
  constructor({brain, llm, tts = [], rag, room, game = () => null, persona, guard, config = {}, dataDir, emit = () => {}, sendDanmu = null, log = () => {}}) {
    Object.assign(this, {brain, llm, tts, rag, room, game, persona, guard, cfg: config, dataDir, emit, sendDanmu, log});
    this.queue = []; this.current = null; this.busy = false; this.lastSpokeAt = Date.now(); this.history = []; this.recent40 = []; this.topicAt = {}; this.lastError = null;
    this.topics = (config.cooldownTopics || []).map(t => ({...t, re: new RegExp(t.re, 'i'), ms: (t.minutes || 30) * 60000}));
  }
  topicAgo(k) { return Date.now() - (this.topicAt[k] || 0); }
  hotTopics() { return this.topics.filter(t => this.topicAgo(t.k) < t.ms); }
  simMax(say) { const A = g4(say); let best = {v: 0, line: ''}; if (A.size < 3) return best; for (const x of this.recent40) { if (!x.g.size) continue; let n = 0; for (const t of A) if (x.g.has(t)) n++; const v = 2 * n / (A.size + x.g.size); if (v > best.v) best = {v, line: x.s}; } return best; }
  remember40(say) { this.recent40.push({s: say, g: g4(say)}); if (this.recent40.length > 40) this.recent40.shift(); }

  enqueue(job) {
    job.id = randomUUID(); job.at = Date.now(); job.priority ??= 1;
    if (job.optional && Date.now() < (this.nextIdleAt || 0)) return false;
    const g = this.brain.initiative.gate(job, {lastSpokeAt: this.lastSpokeAt});
    if (!g.ok) { if (!g.quiet) this.log('这句先不说', job.kind, g.why); return false; }
    if ((job.kind === 'comment' || job.kind === 'announce') && job.priority >= 8 && job.text) this.brain.onBigEvent(job.text, {imp: 3, happy: /打过|新纪录|最好|进入第|击败|首杀/.test(job.text)});
    if (job.kind === 'reply') { const rs = this.queue.filter(j => j.kind === 'reply'); if (rs.length >= 6) { const drop = rs.reduce((a, b) => b.priority < a.priority || (b.priority === a.priority && b.at < a.at) ? b : a); this.queue.splice(this.queue.indexOf(drop), 1); } }
    if (job.kind === 'comment' && job.priority >= 5) this.lastBig = Date.now();
    else if (job.kind === 'comment' && job.priority <= 3 && Date.now() - (this.lastBig || 0) < 40000) return false;
    if (job.kind === 'comment') this.queue = this.queue.filter(j => j.kind !== 'filler' && !(j.kind === 'comment' && j.priority <= job.priority));
    this.queue.push(job); this.queue.sort((a, b) => b.priority - a.priority || a.at - b.at);
    void this.pump(); return true;
  }

  groupReplies(job) {
    if (job.kind !== 'reply' || job.members || job.to === '主播本人') return;
    const more = this.queue.filter(j => j.kind === 'reply' && j.to !== '主播本人').slice(0, 5); if (!more.length) return;
    this.queue = this.queue.filter(j => !more.includes(j)); job.group = [job, ...more];
    for (const j of job.group) { j.to0 ??= j.to; j.q0 ??= j.question; }
    const names = [...new Set(job.group.map(j => j.to0))]; job.to = names.join('、'); job.question = job.group.map(j => j.q0).join(' / ');
    job.prompt = `弹幕一起来了几条，合成一句话回（${names.length > 1 ? '依次点名接上，同一个话题就一起答' : '这是同一个人连发的，当一件事答'}${names.length >= 3 ? '；人多，每人一句短话，整段别超过 90 字' : ''}）：\n${job.group.map(j => `观众「${j.to0}」：「${j.q0}」`).join('\n')}\n问到进度就照公开记录答，知识类照「知识库查到的」答；记录里没有的一句带过，别编。`;
  }
  roomCtx(job) {
    let ctx = '';
    if (job.optional) { this.nextIdleAt = Date.now() + 60000; const r = this.room.recent({mins: 10, max: 8}); if (r.length) ctx += '刚才房间里的对话：\n' + r.join('\n'); }
    if (job.kind === 'reply') {
      const g = job.group || [job];
      const r = this.room.recent({skip: new Set(g.map(j => `${j.uid}|${j.q0 ?? j.question}`)), omitU: new Set(g.filter(j => j.uid).map(j => String(j.uid)))});
      if (r.length) ctx = `直播间本场最近半小时的对话（真实记录，旧→新；「你→某人」是你自己说过的，只用来接话头、别重复）：\n${r.join('\n')}`;
    }
    return ctx;
  }
  extraCtx(job) {
    if (!this.rag) return '';
    if (job.kind === 'reply') { const q = String(job.question || ''); return REALQ.test(q) || q.length >= 8 ? this.rag.text(q, {k: job.group ? 5 : 3, max: job.group ? 800 : 600}) : ''; }
    const q = String(job.topic || job.text || job.prompt || '').slice(0, 120); return q ? this.rag.text(q, {k: 1, max: 300, min: 3}) : '';
  }
  facts(kind) { try { return this.game()?.facts?.(kind) || {}; } catch { return {}; } }

  async ask(task, fallback, len = 60, ctx = '', {kind = null, optional = false, quick = false, sysx = ''} = {}) {
    if (!this.llm) return fallback ? {say: fallback} : null;
    const g = this.game() || {}; const FX = this.facts(kind); const fixedKeys = g.fixedKeys || [];
    const fixed = {}, dyn = {}; for (const [k, v] of Object.entries(FX)) { if (v === undefined) continue; (fixedKeys.includes(k) ? fixed : dyn)[k] = v; }
    // 提示词按「从头一字不差的前缀」排，吃得到接口的前缀缓存：不常变的在前，每次都变的在后
    const system = makePersona(this.persona, g.talk || {}) + (Object.keys(fixed).length ? `\n\n公开记录里不常变的部分：${JSON.stringify(fixed)}` : '') + (this.cfg.extraRules ? `\n\n${this.cfg.extraRules}` : '') + (sysx ? `\n\n${sysx}` : '');
    const hot = kind === 'reply' ? [] : this.hotTopics(); const ov = overused(this.recent40);
    let user = `公开记录：${JSON.stringify(dyn)}\n你最近说过（只用来别重复，不是事实）：${this.history.slice(-10).join(' / ') || '（无）'}\n`
      + (hot.length ? `这些话题刚说过，这次别提：${hot.map(t => t.name).join('、')}\n` : '')
      + (ov.length ? `这些说法你最近说太多了，这次一个都别用：${ov.map(x => `「${x}」`).join('')}\n` : '')
      + (ctx ? `\n${ctx}` : '') + `\n任务：${task}`
      + (/只输出 JSON/.test(task + sysx) ? '' : `\n只输出 JSON：{"say":"要说的话，口语，${len}字以内，别重复最近说过的","short":"≤16字的弹幕版，完整一句"}`);
    const cap = Number(this.cfg.ctxBudgetTokens) || 7000, all = estTokens(system) + estTokens(user);
    if (ctx && all > cap) { const nc = fitCtx(ctx, Math.max(0, estTokens(ctx) - (all - cap))); user = user.replace(`\n${ctx}`, nc ? `\n${nc}` : ''); }
    if (optional) user += '\n此刻也可以留白，选择留白时只输出 {"skip":true}。';
    const CHAT = ['welcome', 'thanks'].includes(kind);
    const temperature = CHAT ? 1.0 : kind === 'reply' ? 0.9 : 0.8;
    const fast = Date.now() - (this.failAt || 0) < 120000;
    const q0 = String(this.curQ || ''); const realQ = REALQ.test(q0) || [...q0.replace(/\s/g, '')].length >= 14;
    const deep = kind === 'reply' && realQ && !fast && !quick && this.cfg.deepThink !== false && !this.queue.some(j => j.kind === 'reply');
    try {
      const r = await this.llm.chat({messages: [{role: 'system', content: system}, {role: 'user', content: user}], temperature, maxTokens: 1400, deep, fast});
      const v = parseLine(r.content); this.failAt = 0; this.lastError = null; this.model = r.model;
      if (optional && v.skip === true) return {skip: true};
      if (!v.say) return fallback ? {say: fallback} : null;
      return {...v, say: String(v.say).replace(/\s+/g, ' '), short: v.short ? [...String(v.short)].slice(0, 20).join('') : null};
    } catch (e) { this.failAt = Date.now(); this.lastError = e.message; this.log('问模型失败', e.message); return fallback ? {say: fallback} : null; }
  }

  async voiceFor(say) {
    if (!this.tts.length || Date.now() - (this.ttsFailAt || 0) < 90000) return null; // 语音刚失败过：90 秒内只上字幕
    const t = this.cfg.moodVoice === false ? null : this.brain.moodLite().top?.[0];
    const instruct = t && MOOD_SAY[t.k] ? MOOD_SAY[t.k][t.lvl === '很' ? 1 : 0] : null;
    for (const p of this.tts) {
      try {
        const a = await p.synthesize(say, {instruct, mood: t?.k || null}); if (!a?.data) continue;
        const ext = a.ext || 'wav', name = `${createHash('sha256').update(`${p.name}|${say}|${instruct}`).digest('hex').slice(0, 24)}.${ext}`;
        const dir = join(this.dataDir, 'audio'); await mkdir(dir, {recursive: true}); await writeFile(join(dir, name), a.data);
        return {url: `/api/audio/${name}`, duration: a.duration || null, engine: p.name};
      } catch (e) { this.lastError = `语音 ${p.name}：${e.message}`; this.log('语音', p.name, e.message); }
    }
    this.ttsFailAt = Date.now(); return null;
  }

  async pump() {
    if (this.busy) return;
    let job = this.queue.shift();
    while (job && job.staleMs && Date.now() - job.at > job.staleMs) job = this.queue.shift();
    if (!job) return;
    this.busy = true; let published = false;
    try {
      if (Date.now() - job.at > (job.kind === 'reply' ? 120000 : 90000) && job.kind !== 'announce') return;
      let line = job.text ? {say: job.text, short: job.short || null} : null;
      this.groupReplies(job);
      let ctx = this.roomCtx(job);
      if (!line && job.prompt) { for (const x of [this.extraCtx(job), this.brain.brainCtx(job)]) if (x) ctx += (ctx ? '\n' : '') + x; }
      this.curQ = job.kind === 'reply' ? (job.group || [job]).map(j => j.q0 ?? j.question ?? '').join(' ') : '';
      const len = job.len || (job.group?.length > 1 ? 90 : 60);
      if (!line && job.prompt) line = await this.ask(job.prompt, job.fallback, len, ctx, {kind: job.kind, optional: job.optional, quick: !!job.retried, sysx: job.sys || ''});
      if (line?.skip) return;
      if (line && job.onLine) try { job.onLine(line); } catch {}
      // 模型卡住拿了兜底话：40 秒后重答一次；兜底话 3 分钟内只说一次
      if (job.kind === 'reply' && job.fallback && line?.say === job.fallback && !job.retried) {
        const g = job.group || [job];
        setTimeout(() => this.enqueue({kind: 'reply', priority: job.priority, to: job.to, uid: job.group ? null : job.uid, question: job.question, retried: 1, members: g, prompt: `${job.prompt}\n（刚才你卡住了没答上这条，现在接着答，开头别道歉。）`}), 40000).unref?.();
        if (Date.now() - (this.fbAt || 0) < 180000) return; this.fbAt = Date.now();
      }
      if (line?.say && job.kind !== 'reply' && job.kind !== 'thanks' && job.prompt) {
        const s1 = this.simMax(line.say);
        if (s1.v > 0.5) {
          const l2 = await this.ask(`${job.prompt}\n（你想说的这句跟你最近说过的「${String(s1.line).slice(0, 40)}」太像了。换一个具体的新内容，或者换个话题；实在没有新东西就只输出 {"say":""}。）`, null, len, ctx, {kind: job.kind, quick: true});
          if (!l2?.say || this.simMax(l2.say).v > 0.5) { this.log('跳过重复的话', String(line.say).slice(0, 40)); return; }
          line = l2;
        }
      }
      line = filterLine(line, {kind: job.kind, to: job.to, guard: this.guard, dropPatterns: (this.cfg.dropPatterns || []).map(s => new RegExp(s, 'i')), replaceWords: this.cfg.replaceWords || {}, log: this.log});
      if (!line?.say) return;
      const say = [...line.say.trim()].slice(0, 120).join('');
      if (QUIET_KINDS.includes(job.kind) && job.priority <= 6) { const hot = this.topics.find(t => t.re.test(say) && this.topicAgo(t.k) < t.ms); if (hot) { this.log('跳过冷却中的话题', hot.k); return; } }
      for (const t of this.topics) if (t.re.test(say)) this.topicAt[t.k] = Date.now();
      const clip = await this.voiceFor(say);
      const duration = clip?.duration || Math.max(4, [...say].length * 0.22);
      const to = job.to && job.to !== '主播本人' ? job.to : null;
      this.current = {id: randomUUID(), kind: job.kind, to, question: job.question || null, text: say, url: clip?.url || null, duration, at: new Date().toISOString()};
      this.history.push(say); if (this.history.length > 12) this.history.shift(); this.remember40(say);
      this.room.spoke({text: say, to, kind: job.kind});
      if (job.kind === 'reply') for (const j of job.members || job.group || [job]) if (j.uid) this.room.chat(j.uid, j.to0 ?? j.to, j.q0 ?? j.question, say);
      if (this.sendDanmu && this.cfg.sendDanmu && line.short && ['reply', 'announce'].includes(job.kind)) { try { this.sendDanmu(`${this.persona.name}：${line.short}`.slice(0, this.cfg.danmuMaxChars || 20), job.uid); } catch (e) { this.log('发弹幕', e.message); } }
      try { job.onSpoken?.(say); } catch {}
      this.brain.markSpoken([...(job.recalled || []), ...(job.group || [job]).flatMap(j => j.memory?.candidates || [])], say, {kind: job.kind});
      this.emit('speech', this.current); published = true; this.lastSpokeAt = Date.now();
      void appendLine(join(this.dataDir, 'speech.jsonl'), JSON.stringify({at: this.current.at, kind: job.kind, to, q: job.question || null, say, voice: !!clip})).catch(() => {});
      await new Promise(r => setTimeout(r, Math.min(40, duration + 1.2) * 1000));
      this.lastSpokeAt = Date.now();
    } catch (e) { this.lastError = e.message; this.log('说话主机', e.message); }
    finally { this.busy = false; this.current = null; if (published) this.emit('speech', null); setTimeout(() => void this.pump(), 300).unref?.(); }
  }
  view() { return {queue: this.queue.map(j => ({kind: j.kind, priority: j.priority, to: j.to || null})), current: this.current, lastError: this.lastError, model: this.model || null}; }
}
