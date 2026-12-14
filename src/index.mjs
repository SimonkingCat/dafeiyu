// 大肥鱼：对外只有这一个入口 createFish(config, plugins)。
//   fish.hear(m)            喂一条弹幕 {uid, name, text, at, owner}
//   fish.interact(e)        喂一个互动 {kind, uid, name, ...}
//   fish.say(事件名, 数据)   让她因为某件事开口（事件表见 events.mjs，游戏适配器可以加）
//   fish.start() / stop()
// plugins 可以直接传对象覆盖配置里的：{llm, tts:[...], chat, game, embedder}
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ensureDir, makeLog} from './util.mjs';
import {createBrain} from './brain.mjs';
import {Host} from './host.mjs';
import {createRag} from './rag.mjs';
import {createRoom} from './room.mjs';
import {coreEvents} from './events.mjs';
import {loadPersona} from './persona.mjs';
import {createGuard} from './filter.mjs';
import {createWeb} from './server.mjs';
import {createOpenAILLM} from './plugins/llm-openai.mjs';
import {buildTTS} from './plugins/tts.mjs';
import {buildEmbed} from './plugins/embed.mjs';
import {createConsoleChat} from './plugins/chat-console.mjs';
import {createBilibiliChat} from './plugins/chat-bilibili.mjs';
import {createFileGame, noneGame} from './plugins/game-file.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function createFish(config = {}, plugins = {}) {
  const base = config.baseDir || process.cwd();
  const P = f => f ? resolve(base, f) : null;
  const log = plugins.log || makeLog(config.persona?.name || '大肥鱼');
  const dataDir = ensureDir(P(config.dataDir || 'data'));
  const persona = loadPersona({...(config.persona || {}), file: P(config.persona?.file)});
  const ownerIds = new Set((config.ownerIds || []).map(String));

  const llm = plugins.llm !== undefined ? plugins.llm : config.llm?.type === 'none' ? null : createOpenAILLM({...(config.llm || {}), log});
  const tts = plugins.tts || buildTTS(config.tts || [], log);
  const embedder = plugins.embedder !== undefined ? plugins.embedder : buildEmbed(config.embed);
  const chat = plugins.chat !== undefined ? plugins.chat : config.chat?.type === 'bilibili' ? createBilibiliChat({credentialFile: P(config.chat.credentialFile || 'bili.local.json'), log}) : config.chat?.type === 'console' ? createConsoleChat(config.chat) : null;
  const game = plugins.game || (config.game?.type === 'file' ? createFileGame({...config.game, file: P(config.game.file)}) : noneGame);

  const room = createRoom({file: join(dataDir, 'viewers.json'), hostName: persona.name, log});
  const rag = config.knowledgeDir ? createRag({dir: P(config.knowledgeDir), log}) : null;
  const guard = createGuard({file: P(config.sensitiveWordsFile), words: config.sensitiveWords || []});
  const privateRe = config.privateWords?.length ? new RegExp(config.privateWords.join('|'), 'i') : null;
  let host = null;
  const brain = createBrain({dataDir, llm, embedder, game: () => game, persona, said: () => host?.history || [], log, ctxChars: config.ctxChars || 1800, bgBudget: config.bgBudget || {}, tz: config.tzOffsetHours ?? 8, privateRe});
  let web = null;
  host = new Host({brain, llm, tts, rag, room, game: () => game, persona, guard, config, dataDir, log,
    emit: (t, d) => { web?.broadcast(t, d); try { plugins.onEmit?.(t, d); } catch {} }, sendDanmu: chat?.send ? (text, uid) => chat.send(text, {replyTo: uid}) : null});
  const events = {...coreEvents({names: persona.names}), ...(game.events || {})};

  const fish = {
    brain, host, room, rag, persona, game, chat, llm,
    say(name, data = {}) {
      const e = events[name]; if (!e) { log('没有这个事件', name); return false; }
      const job = e.build(data); if (!job) return false; job.ev = name;
      if (job.text === undefined && !job.prompt) return false;
      return host.enqueue(job);
    },
    hear(m) {
      if (!m?.text) return;
      const owner = !!m.owner || ownerIds.has(String(m.uid));
      if (/^\s*$/.test(m.text) || m.historical) return;
      room.heard(m, {owner}); brain.onChat(m, {owner});
      if (config.replyToDanmu === false) return;
      const card = owner ? {text: '', candidates: []} : brain.personCard(m.uid, m.text);
      const past = owner ? '' : room.viewer(m.uid);
      fish.say('danmu.reply', {m, owner, memory: {text: [past, card.text].filter(Boolean).join('\n'), candidates: card.candidates}});
    },
    interact(e) {
      brain.onInteract(e);
      if (['gift', 'guard', 'superchat'].includes(e.kind) && config.thanks !== false) fish.say('thanks', {name: e.name, gift: e.gift, num: e.num, kind: e.kind, text: e.text});
      if (e.kind === 'follow' && config.thanks !== false) fish.say('follow', {name: e.name});
    },
    async start() {
      await brain.start(); rag?.start();
      if (config.web !== false) { web = createWeb({fish, publicDir: P(config.publicDir) || join(ROOT, 'public'), dataDir, host: config.web?.host || '127.0.0.1', port: config.web?.port || 8096, log}); await web.start(); }
      game.start?.(fish);
      if (chat) {
        chat.on('message', m => fish.hear(m)); chat.on('interaction', e => fish.interact(e));
        chat.on('enter', e => { const v = room.viewer(e.uid); if (/来过 \d+ 回/.test(v)) fish.say('welcome.back', {name: e.name}); });
        try { await chat.start(); } catch (e) { log('弹幕没接上', e.message); }
      }
      // 冷场闲聊：安静超过 maxSilenceSeconds 就试一次（要过主动闸门，可能不说）；欲望攒满了问大家一句
      const silence = (config.maxSilenceSeconds ?? 120) * 1000;
      this._idle = setInterval(() => {
        if (host.busy || host.queue.length) return;
        if (Date.now() - host.lastSpokeAt > silence) fish.say('filler', {hint: brain.observe.line()});
        else if (brain.drive.want('ask') && Date.now() - host.lastSpokeAt > 30000 && fish.say('idle.ask', {line: brain.drive.line(['ask'])})) brain.drive.satisfied('ask');
      }, 5000); this._idle.unref?.();
      if (!llm?.ready?.()) log('提醒', '没有大模型密钥，她只会说固定台词。设置环境变量后重启：', config.llm?.apiKeyEnv || 'DEEPSEEK_API_KEY');
    },
    async stop() { clearInterval(this._idle); chat?.stop?.(); game.stop?.(); rag?.stop(); await web?.stop(); await brain.stop(); await room.save(); },
  };
  setInterval(() => void room.save(), 60000).unref?.();
  return fish;
}
export {createBrain, Host, createRag, createRoom, coreEvents, loadPersona, createGuard};
export {createOpenAILLM, buildTTS, buildEmbed, createConsoleChat, createBilibiliChat, createFileGame, noneGame};
