// 说出口前的最后一道筛（纯函数）：
//   ① 敏感词（含常见谐音，词表文件由你自己准备）：命中整句换成安全句；这种话没有安全句就不说。
//   ② 带「主人」的那一句整句去掉（「主人公」不算）——AI 主播在直播间不喊主人。
//   ③ config.dropPatterns 里的正则：命中的那一句整句去掉（比如内部术语、测试用的词）。
//   ④ config.replaceWords：说出口前替换（比如把内部的代号换成「AI」）。
import {readFileSync} from 'node:fs';

const END = /(?<=[。！？!?～~…；;\n])/;
const HAS_WORD = s => /[\p{L}\p{N}]/u.test(s);
export const dropSentences = (t, re) => { const out = String(t).split(END).filter(x => !re.test(x)).join('').replace(/^[\s，,、。！？!?～~…；;]+/, '').trim(); return HAS_WORD(out) ? out : ''; };
const OWNER = /主人(?!公)/;

/** 敏感词表：一行一个词，# 开头是注释。比对前去掉空格和符号、转小写。 */
export function createGuard({file = null, words = []} = {}) {
  let list = [...words];
  if (file) { try { list.push(...readFileSync(file, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'))); } catch {} }
  const norm = s => String(s || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const W = [...new Set(list.map(norm).filter(Boolean))];
  return {hit(text) { const t = norm(text); return W.find(w => t.includes(w)) || null; }, size: W.length};
}

export const SAFE = {reply: '这个本鱼不聊，咱们聊点别的～', welcome: '欢迎来玩～', thanks: '谢谢支持～'};

export function filterLine(line, {kind, to, guard, safe = SAFE, dropPatterns = [], replaceWords = {}, log = () => {}} = {}) {
  if (!line?.say) return line;
  if (guard) {
    const h = guard.hit(line.say);
    if (h) { log('敏感词 拦下这句', kind, String(line.say).slice(0, 40)); const alt = safe?.[kind]; if (!alt) return null; line = {say: kind === 'reply' && to && !guard.hit(to) ? `${String(to).split('、')[0]}，${alt}` : alt, short: null}; }
    else if (line.short && guard.hit(line.short)) line = {...line, short: null};
  }
  for (const re of [OWNER, ...dropPatterns]) {
    if (line?.say && re.test(String(line.say) + String(line.short || ''))) {
      const s0 = String(line.say); line = {...line, say: dropSentences(s0, re), short: line.short && re.test(line.short) ? null : line.short};
      log('去掉一句', kind, s0.slice(0, 40), '→', String(line.say).slice(0, 30) || '（整句不说）');
    }
  }
  if (line?.say) for (const [a, b] of Object.entries(replaceWords)) { line.say = line.say.split(a).join(b); if (line.short) line.short = line.short.split(a).join(b); }
  return line;
}
