// 弹幕插件：控制台。在终端里打字当弹幕，方便没开播时试她。
//   普通一行 = 观众「测试观众」说的；以 ! 开头 = 主播本人说的；/gift 名字 = 模拟送礼；/follow 名字 = 模拟关注。
// 弹幕插件接口（接别的平台时照这个写，见 docs/plugins.md）：
//   一个 EventEmitter，start()/stop()；发 'message' {id, uid, name, text, at, owner?}、'interaction' {kind, uid, name, gift?, num?, paid?, coins?, text?}、'enter' {uid, name}
//   可选 send(text, {replyTo}) 发弹幕。
import {EventEmitter} from 'node:events';
import {createInterface} from 'node:readline';
export function createConsoleChat({name = '测试观众', uid = 'console-1'} = {}) {
  const ev = new EventEmitter(); let rl = null, n = 0;
  ev.start = () => {
    rl = createInterface({input: process.stdin});
    rl.on('line', line => {
      const t = line.trim(); if (!t) return; const at = new Date().toISOString();
      const gift = /^\/gift\s*(.*)$/.exec(t), follow = /^\/follow\s*(.*)$/.exec(t);
      if (gift) return ev.emit('interaction', {kind: 'gift', uid: 'console-2', name: gift[1] || '路过的朋友', gift: '小花花', num: 1, paid: false, coins: 0});
      if (follow) return ev.emit('interaction', {kind: 'follow', uid: 'console-3', name: follow[1] || '新朋友'});
      const owner = t.startsWith('!');
      ev.emit('message', {id: `c${++n}`, uid: owner ? 'owner' : uid, name: owner ? '主播' : name, text: owner ? t.slice(1).trim() : t, at, owner});
    });
    console.log('控制台弹幕已就绪：直接打字发弹幕；! 开头算主播本人；/gift 名字、/follow 名字 模拟互动。');
  };
  ev.stop = () => rl?.close();
  return ev;
}
