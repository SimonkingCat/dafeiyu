import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBus} from '../src/bus.mjs';
import {assemble} from '../src/assemble.mjs';
import {strength, selectMemories, describeMood, fitCtx, estTokens, attentionOf} from '../src/mind.mjs';
import {moodNew, pushMood, relaxMood, liteMood} from '../src/organs/mood.mjs';
import {newDrives, riseDrives, topNeed, FIRE} from '../src/organs/drive.mjs';
import {createInitiativeOrgan} from '../src/organs/initiative.mjs';
import {makeConsent} from '../src/organs/judge.mjs';
import {filterLine, createGuard} from '../src/filter.mjs';
import {decodePackets, packet} from '../src/plugins/chat-bilibili.mjs';
import {wavSeconds} from '../src/plugins/tts.mjs';
import {createRag} from '../src/rag.mjs';

test('信号线：出错只记日志，不影响别的处理', () => {
  const logs = []; const bus = createBus({log: (...a) => logs.push(a.join(' '))});
  let got = 0; bus.on('x', () => { throw new Error('坏了'); }, 'bad'); bus.on('x', () => got++);
  bus.emit('x', {}); assert.equal(got, 1); assert.equal(bus.health().bad.errors, 1);
});

test('总装：超预算先剪 prio 小的，按 order 排', () => {
  const ps = [{name: 'a', order: 2, prio: 90, fn: () => 'A'.repeat(50)}, {name: 'b', order: 1, prio: 10, fn: () => 'B'.repeat(50)}, {name: 'c', order: 3, prio: 50, fn: () => 'C'.repeat(10)}];
  const job = {}; const t = assemble(ps, job, {budget: 70});
  assert.deepEqual(job.ctxDropped, ['b']); assert.ok(t.startsWith('A'));
});

test('记忆：重要的忘得慢，初见保底', () => {
  const now = Date.now(), day = 86400e3;
  assert.ok(strength({imp: 5, t: now - day}, now) > strength({imp: 1, t: now - day}, now));
  assert.equal(strength({imp: 1, t: now - 30 * day, first: true}, now), 0.5);
  const mem = [{id: 1, text: '小王说过：我最喜欢吃火锅', imp: 3, t: now, src: 'viewer', uid: '1'}, {id: 2, text: '今天打过了竹林首领', imp: 3, t: now, src: 'game'}];
  assert.equal(selectMemories(mem, '竹林首领难不难', {now})[0].id, 2);
  assert.equal(selectMemories(mem, '火锅', {now, roomOnly: true}).length, 0);
});

test('心情：一步只走三分之一、最多 0.15，会回落', () => {
  const M = moodNew(); pushMood(M, '开心', 0.95, '测试');
  assert.ok(Math.abs(M.开心.v - 0.65) < 1e-9);
  const t0 = Date.now(); M.开心.t0 = t0; relaxMood(M, t0 + 20 * 60000);
  assert.ok(M.开心.v < 0.62 && M.开心.v > 0.5);
  assert.match(describeMood(M, t0), /开心|^$/);
  assert.equal(liteMood({...moodNew(), 失落: {v: 0.6}}).face, 'sad');
});

test('欲望：好奇时提问欲涨得快，到 FIRE 才算想说', () => {
  const D = newDrives(); riseDrives(D, {好奇: {v: 0.9}}, 30, {quietMin: 10});
  assert.ok(D.ask.v >= FIRE); assert.equal(topNeed(D, ['ask']), 'ask');
});

test('主动闸门：主播刚说话不插嘴；不是主动的话直接放行', () => {
  const bus = createBus(); const ini = createInitiativeOrgan({bus});
  bus.emit('chat', {owner: true, now: Date.now()});
  assert.equal(ini.gate({kind: 'filler'}).ok, false);
  assert.equal(ini.gate({kind: 'reply', priority: 4}).ok, true);
});

test('判断：欺负人的不干，同一人 10 分钟最多 3 件', () => {
  const c = makeConsent();
  assert.equal(c({tags: ['伤害路人']}).ok, false);
  for (let i = 0; i < 3; i++) assert.equal(c({}, {by: 'u'}).ok, true);
  assert.equal(c({}, {by: 'u'}).ok, false);
});

test('筛：敏感词换安全句，带「主人」的那句去掉', () => {
  const guard = createGuard({words: ['坏词']});
  assert.equal(filterLine({say: '这里有坏词'}, {kind: 'filler', guard}), null);
  assert.equal(filterLine({say: '你好呀。主人说要加油。大家好！'}, {kind: 'reply'}).say, '你好呀。大家好！');
  assert.equal(filterLine({say: '主人公很帅。'}, {kind: 'reply'}).say, '主人公很帅。');
});

test('其它小件：注意力、预算、B 站封包、wav 时长、知识库', () => {
  assert.equal(attentionOf('大肥鱼你好'), 4.6); assert.equal(attentionOf('666'), 3.6);
  const ctx = '你记得的：\n- ' + '很长的记忆'.repeat(200) + '\n别的';
  assert.ok(estTokens(fitCtx(ctx, 20)) <= 20);
  const p = decodePackets(packet(5, {cmd: 'DANMU_MSG', info: []})); assert.equal(p[0].data.cmd, 'DANMU_MSG');
  const wav = Buffer.alloc(44 + 32000); wav.write('RIFF', 0); wav.write('WAVE', 8); wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(32000, 40);
  assert.equal(wavSeconds(wav), 1);
  const rag = createRag({dir: new URL('../examples/knowledge', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')}); rag.start(); rag.stop();
  assert.ok(rag.search('心情有几根弦').length >= 1);
});
