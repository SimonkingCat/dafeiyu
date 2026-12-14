// 事件表：她「为什么开口」都从这里进（say(事件名, 数据)）。每件事 build 出一个 job 交给说话主机。
// job 字段：kind（reply/welcome/thanks/filler/comment/announce）、priority（大的先说）、prompt（让模型写）或 text（固定台词）、
//   fallback（模型挂了时的兜底）、可选 staleMs（排队太久就不说）、optional（可以不说）、proactive（主动开口，要过主动闸门）、
//   to/uid/question（回谁、问了什么）、must（主播在聊也照说）、onSpoken(say)（说出口后回调）。
// 游戏适配器可以用 events 加自己的事件（见 docs/plugins.md）；同名的游戏事件优先。
import {attentionOf} from './mind.mjs';

export function coreEvents({names}) {
  return {
    /** 回一条弹幕。data = {m, owner, memory}（memory 是人物卡 + 聊过的） */
    'danmu.reply': {build: ({m, owner = false, memory = null}) => ({
      kind: 'reply', priority: owner ? 7 : attentionOf(m.text, names), to: owner ? '主播本人' : String(m.name || '观众'), uid: m.uid || null, question: String(m.text || ''), receivedAt: Date.now(), memory,
      prompt: `${owner ? '主播本人' : `观众「${m.name || '观众'}」`}发弹幕：「${m.text}」${memory?.text ? `\n你跟 TA 之间记得的：\n${memory.text}` : ''}\n接住这句话回 TA。问到进度、在干嘛就照公开记录答，攻略、机制照「知识库查到的」答；记录里没有的一句带过，别编。`,
      fallback: '本鱼脑子卡了一下，稍后答你～',
    })},
    /** 老朋友来了（渠道给 enter 事件，且这个人以前来过） */
    'welcome.back': {build: ({name}) => ({kind: 'welcome', priority: 3, staleMs: 45000, to: name, prompt: `老朋友「${name}」又来直播间了，用一句话自然地打个招呼（别太夸张，别念记录）。`, fallback: `${name} 来啦～`})},
    /** 谢礼物 / 上舰 / 醒目留言。data = {name, gift, num, kind, text} */
    'thanks': {build: ({name, gift = '礼物', num = 1, kind = 'gift', text = ''}) => ({
      kind: 'thanks', priority: kind === 'superchat' ? 7 : 6, to: name,
      prompt: kind === 'superchat' ? `「${name}」发了醒目留言：「${text}」。先谢一句，再接住他说的话。` : `「${name}」送了 ${num} 个${gift}。用一句话真诚地谢谢，别夸张、别催别人送。`,
      fallback: `谢谢 ${name}～`,
    })},
    'follow': {build: ({name}) => ({kind: 'thanks', priority: 4, staleMs: 60000, to: name, prompt: `「${name}」刚点了关注。一句话谢谢 TA，轻松一点。`, fallback: `谢谢 ${name} 的关注～`})},
    /** 冷场闲聊：可以不说（optional），要过主动闸门 */
    'filler': {build: ({hint = ''} = {}) => ({kind: 'filler', priority: 1, optional: true, proactive: true, prompt: `直播间安静了一会儿。${hint}看看公开记录、刚才的对话和你此刻的心情，随口说一句有内容的话，可以分享、可以问大家一个好回答的问题。别重复刚说过的。`, fallback: ''})},
    /** 欲望器官攒满了想问大家一个问题 */
    'idle.ask': {build: ({line = ''} = {}) => ({kind: 'comment', priority: 5, proactive: true, prompt: `${line || '你想问问在场的人一个问题。'}问一个具体、好回答的问题，一句话。`, fallback: ''})},
    /** 游戏或外部系统的一句点评：data = {text, priority, must} 或 {prompt, priority} */
    'comment': {build: ({text = null, prompt = null, priority = 4, must = false, staleMs = 60000}) => ({kind: 'comment', priority, must, staleMs, ...(text ? {text} : {prompt: `${prompt}\n用你自己的话说一句。`}), fallback: ''})},
    /** 播报（不过期）：data = {text} */
    'announce': {build: ({text, priority = 8}) => ({kind: 'announce', priority, must: true, text})},
  };
}
