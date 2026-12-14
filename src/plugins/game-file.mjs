// 游戏适配器（示例）：从一个 JSON 文件读游戏现状。你的游戏脚本 / AI 玩家只要定时把状态写进这个文件，大肥鱼就能「看到」游戏。
// 文件格式（都可选）：
//   {"name":"某游戏","scene":"第二章 竹林","doing":"在打首领 XX","bossActive":true,"fightSecs":180,"deathCount":12,
//    "facts":{"此刻":"……","今天的战绩":"……"},"events":[{"id":"e1","text":"打过了首领 XX！","priority":8}]}
// events 里每条新的（id 没见过的）会让她播报一次。适配器接口见 docs/plugins.md。
import {readFileSync} from 'node:fs';

export function createFileGame({file, id = 'file', name = '游戏', intro = '', rule = '', topics = [], pollMs = 3000} = {}) {
  let st = {}, seen = new Set(), tm = null, first = true;
  const read = () => { try { st = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')) || {}; } catch {} return st; };
  return {
    id, get name() { return st.name || name; },
    talk: {intro: intro || `【在播什么】你在直播间陪大家看 AI 玩《${name}》。`, rule},
    fixedKeys: ['游戏'],
    facts() { const s = read(); return {游戏: s.name || name, 此刻: [s.scene, s.doing].filter(Boolean).join('，') || undefined, 倒下次数: s.deathCount, ...(s.facts || {})}; },
    status() { return {bossActive: !!st.bossActive, fightSecs: Number(st.fightSecs) || 0}; },
    records() { return {deathCount: Number.isFinite(Number(st.deathCount)) ? Number(st.deathCount) : undefined}; },
    topics: () => topics,
    start(fish) {
      tm = setInterval(() => {
        const s = read();
        for (const e of s.events || []) {
          if (!e?.id || seen.has(e.id)) continue; seen.add(e.id);
          if (!first) fish.say('comment', {text: e.text, prompt: e.prompt, priority: e.priority ?? 6, must: (e.priority ?? 6) >= 8});
        }
        first = false;
      }, pollMs); tm.unref?.();
    },
    stop() { clearInterval(tm); },
  };
}
export const noneGame = {id: 'none', name: '聊天', talk: {intro: '【在播什么】今天没开游戏，就是和大家聊天。'}, facts: () => ({}), status: () => ({}), records: () => ({}), topics: () => []};
