// 端到端：不联网。假的大模型 + 不开语音 + 不开网页，喂一条弹幕，看她有没有回、记没记、心情动没动。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFish} from '../src/index.mjs';

test('喂一条弹幕，她会回、会记、心情会动', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dafeiyu-test-'));
  const prompts = []; const said = [];
  const llm = {
    ready: () => true,
    async chat({messages}) { prompts.push(messages); return {content: '{"say":"小王你好呀，本鱼也爱吃火锅！","short":"你好呀"}', model: 'fake'}; },
    async json() { return null; },
  };
  const fish = createFish({dataDir: dir, web: false, knowledgeDir: null, maxSilenceSeconds: 9999}, {llm, tts: [], chat: null, log: () => {}, onEmit: (t, d) => { if (t === 'speech' && d) said.push(d); }});
  await fish.start();
  fish.hear({uid: '42', name: '小王', text: '大肥鱼，我喜欢吃火锅', at: new Date().toISOString()});
  for (let i = 0; i < 50 && !said.length; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(said[0]?.text, '小王你好呀，本鱼也爱吃火锅！');
  assert.equal(said[0]?.to, '小王');
  assert.match(prompts[0][0].content, /大肥鱼/); // 人设在 system
  assert.match(prompts[0][1].content, /任务：/);
  assert.ok(fish.brain.memory.list().some(m => m.uid === '42' && m.first)); // 记下「小王说过」并标初见
  await fish.stop();
  assert.ok(existsSync(join(dir, 'organs', 'memory.json')));
  rmSync(dir, {recursive: true, force: true});
});
