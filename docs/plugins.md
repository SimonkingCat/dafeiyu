# 插件怎么接

所有插件都可以两种方式给：

1. 写在 `config.json` 里，用内置的那几种；
2. 自己写一个对象，传给 `createFish(config, {llm, tts, chat, game, embedder})`，按下面的接口来。

```js
import {createFish} from 'dafeiyu';
const fish = createFish(config, {game: myGame, chat: myChat});
await fish.start();
```

---

## 大模型

**内置**：`openai`，任何 OpenAI 兼容的 `/chat/completions`。

```json
"llm": {
  "type": "openai",
  "baseUrl": "https://api.deepseek.com",
  "apiKeyEnv": "DEEPSEEK_API_KEY",
  "models": ["deepseek-chat", "备用型号"],
  "deepParams": {"reasoning_effort": "high"},
  "noThinkParams": null
}
```

- `models` 按顺序试，前一个失败换下一个；401/402（密钥、余额）不再换。
- `deepParams`：观众问了真问题时附加的参数（开深度思考）。看你用的接口支持什么，不需要就不写。
- 密钥**只从环境变量读**，名字由 `apiKeyEnv` 定。
- 换别家：通义 `https://dashscope.aliyuncs.com/compatible-mode/v1`、Kimi `https://api.moonshot.cn/v1`、本地 Ollama `http://127.0.0.1:11434/v1` 等，改 `baseUrl` 和 `models` 就行。

**自己写**：

```js
const llm = {
  ready: () => true,
  async chat({messages, temperature, maxTokens, deep, fast}) { return {content: '{"say":"…","short":"…"}', model: 'x'}; }, // 失败就 throw
  async json(prompt, {max}) { return {/* 解析好的对象 */} ?? null; },  // 后台器官用
};
```

## 语音（TTS）

`config.tts` 是列表，**按顺序试**，第一个成功的用上；全失败只上字幕，90 秒后再试。

```json
"tts": [
  {"type": "http", "name": "cosyvoice", "url": "http://127.0.0.1:9880/tts", "tokenEnv": "TTS_TOKEN", "sendInstruct": true, "ext": "wav"},
  {"type": "edge-tts", "voice": "zh-CN-XiaoxiaoNeural", "rate": "+2%", "pitch": "+4Hz"}
]
```

- **edge-tts**：`pip install edge-tts`，不要 key，要联网。`voice` 可以 `edge-tts --list-voices` 查。
- **http**：POST `url`，默认请求体 `{"text":"…","instruct":"用开心、轻快的语气说"}`，回音频字节。
  - 你自己部署的 CosyVoice、GPT-SoVITS 外面包一层这样的小接口就能接。
  - 接口格式不一样时用 `body` 写模板：`"body": {"text": "{{text}}", "text_lang": "zh", "ref_audio_path": "…"}`。
  - `instruct` 是按此刻最强的那根心情弦给的一句语气指令（CosyVoice 的 instruct 模式能用；不支持就设 `"sendInstruct": false`）。
- **自己写**：`{name, async synthesize(text, {instruct, mood}) { return {data: Buffer, ext: 'wav'|'mp3', duration: 秒或null}; }}`

## 弹幕

所有弹幕插件都是一个 EventEmitter：

```js
chat.start(); chat.stop();
chat.on('message', {id, uid, name, text, at, owner?, historical?});   // owner=true 表示主播本人
chat.on('interaction', {kind: 'follow'|'like'|'gift'|'guard'|'superchat', uid, name, gift?, num?, paid?, coins?, text?});
chat.on('enter', {uid, name});                                          // 进房，老观众会被打招呼
chat.send?.(text, {replyTo});                                           // 可选：用你的账号发弹幕
```

### 控制台

`"chat": {"type": "console"}`。终端打字就是弹幕。

### HTTP（任何平台都能接）

不用配，网页服务自带：

```bash
curl -X POST http://127.0.0.1:8096/api/chat -H "Content-Type: application/json" \
  -d '{"name":"小王","uid":"123","text":"大肥鱼晚上好"}'
```

抖音、快手、YouTube、Twitch……只要你有办法拿到弹幕，转发到这个接口就行。

### B 站弹幕

```json
"chat": {"type": "bilibili", "credentialFile": "bili.local.json"},
"ownerIds": ["你的 B 站 uid"],
"sendDanmu": false
```

1. `npm install`（装 `ws`）。
2. 用你**自己**的账号登录 B 站网页版，在浏览器开发者工具里找到 Cookie，写进 `bili.local.json`（已在 `.gitignore`，**千万别提交、别发给别人**）：
   ```json
   {"sessdata": "…", "bili_jct": "…", "buvid3": "…", "dedeuserid": "你的 uid"}
   ```
3. 只能连这个账号自己的直播间。`sendDanmu: true` 时她会用你的账号发一条短弹幕版（前缀「大肥鱼：」，两条至少隔 12 秒，没开播不发）。
4. 这是 B 站网页用的非公开协议，B 站可能改。要更稳、或者商用，请申请 [B 站直播开放平台](https://open-live.bilibili.com)，按上面的事件格式自己写一个插件。

## 游戏适配器

让她「看到」游戏。所有字段都可选：

```js
const game = {
  id: 'mygame', name: '我的游戏',
  talk: {intro: '【在播什么】你在陪大家看 AI 玩《我的游戏》。', how: '', rule: '游戏专属的规矩'}, // 拼进人设
  fixedKeys: ['游戏', '章节表'],            // facts 里不常变的键：放 system，吃前缀缓存
  facts(kind) { return {游戏: '我的游戏', 此刻: '在打第二个首领', 倒下次数: 12}; }, // 每次开口都给她看的公开记录
  status() { return {bossActive: true, fightSecs: 200}; },  // 打得久了会紧张、兴奋
  records() { return {deathCount: 12}; },                    // 倒下了会失落
  topics() { return ['首领名', {name: '竹影', aliases: ['竹子boss']}]; }, // 观察器官的词表
  events: {                                                   // 加自己的事件，fish.say('boss.down', {...})
    'boss.down': {build: ({boss}) => ({kind: 'comment', priority: 9, must: true, text: `打过${boss}了！`})},
  },
  start(fish) { /* 拿到 fish 以后自己订阅游戏、调 fish.say(...)、fish.brain.feel('紧张', 0.8, '血量见底') */ },
  stop() {},
};
```

- **内置示例** `"game": {"type": "file", "file": "game-state.json"}`：你的游戏脚本只要定时把状态写进这个 JSON，格式见 `examples/game-state.json` 和 `src/plugins/game-file.mjs`。`events` 里新出现的条目会让她播报一次（启动时已有的不播）。
- **从外部触发**：`POST /api/say {"event":"comment","data":{"text":"打过首领了！","priority":9}}`。
- **推心情**：`fish.brain.feel(弦, 目标值, 原因, {step, cap, tag})`，比如死了 `feel('失落', 0.75, '死了', {step: 0.5, cap: 0.35})`。
- **记大事**：`fish.brain.onBigEvent('打过了最终首领', {imp: 5})`。

> 原直播间的经验：**别让她靠读游戏内存去「猜」敌人的招式**，解说用的公开记录最好只写观众也看得到的东西，她才不会说出观众看不懂的话。

## 浮层

- 地址 `http://127.0.0.1:8096/overlay.html`。OBS「浏览器」源，1920×1080，勾「通过 OBS 控制音频」。
- 推送 `GET /api/events`（SSE）：
  - `speech`：`{id, kind, to, question, text, url, duration, at}`，说完推 `null`。
  - `mood`：`{top:[{k, v, lvl, tag}], face, all, base, drive}`，每 3 秒一次。
- 换形象：改 `public/overlay.html` 里的 SVG。脚本只做两件事：按 `face`（happy/sad/wide/sleepy）设 `data-face`，按音量设 `data-mouth`（closed/small/open）。换成 PNG 分层、Live2D、PIXI 立绘都行，读这两个状态就够。
- 自己的页面：`publicDir` 指到你的目录。

## 知识库

`"knowledgeDir": "knowledge"`，放 `.md` / `.txt`，按 `#` 标题分段写。观众提问时按 BM25 查 3 块给她，解说时查 1 块。含 key/token/password/密钥 的行会被跳过。

## 向量（可选）

有了向量，她能「按意思」想起记忆（不只字面对上），还会自动合并意思重复的记忆。

```json
"embed": {"type": "openai", "baseUrl": "https://api.siliconflow.cn/v1", "model": "BAAI/bge-m3", "apiKeyEnv": "EMBED_API_KEY"}
```

或者自己起个小服务（比如 sentence-transformers 跑 `BAAI/bge-small-zh-v1.5`），POST `/embed` `{texts}` → `{vectors}`：

```json
"embed": {"type": "http", "url": "http://127.0.0.1:9891", "model": "bge-small-zh-v1.5", "tokenEnv": "EMBED_TOKEN"}
```

服务挂了她照常说话，只是退回按字面找。换模型时向量缓存会整份重算。

## 梗表和接话表

`data/slang.json`、`data/expressions.json`，手写或者自己写个定时任务从聊天记录里让大模型挑：

```json
{"items": [{"词": "绷不住了", "意思": "忍不住笑了", "怎么用": "看到好笑的事"}]}
{"items": [{"场合": "有人说累了", "说法": "先接一句辛苦，再打个岔", "例子": "辛苦啦，来摸会儿鱼"}]}
```

## 其他配置

| 键 | 默认 | 说明 |
|---|---|---|
| `ownerIds` | `[]` | 主播本人的 uid，她会认得（插嘴让路、纠错可以改记忆） |
| `persona` | 大肥鱼 | `{name, names, identity, how, rules}` 或 `{file: "persona.md"}` |
| `replyToDanmu` | `true` | 关掉就只听不回（还会记、心情还会动） |
| `maxSilenceSeconds` | `120` | 安静多久试一次闲聊 |
| `thanks` | `true` | 谢礼物、谢关注 |
| `sensitiveWordsFile` | 无 | 敏感词表，一行一个 |
| `privateWords` | 见代码 | 主播本人说到这些词的话不记 |
| `dropPatterns` | `[]` | 正则，命中的句子说出口前去掉 |
| `replaceWords` | `{}` | 说出口前替换，比如 `{"内部代号": "AI"}` |
| `cooldownTopics` | 见示例 | `{k, name, re, minutes}`，说过一次多少分钟内暖场别再提 |
| `ctxChars` / `ctxBudgetTokens` | 1800 / 7000 | 两层上下文预算 |
| `bgBudget` | 见架构 | 后台器官每小时最多调几次大模型 |
| `tzOffsetHours` | `8` | 按哪个时区算「今天」「深夜」 |
| `web` | `{host:"127.0.0.1", port:8096}` | `false` 关掉网页 |
