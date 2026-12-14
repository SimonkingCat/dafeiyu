# 大肥鱼 dafeiyu

一个**器官化**的 AI 直播主播大脑。她会回弹幕、记住熟人、心情会变、冷场了自己找话说、说话有声音、浮层上有字幕和表情。

她原本是 B 站一个 AI 自己打游戏、自己直播的直播间里的解说「大肥鱼」。这个仓库把她单独拆出来，换个直播间、换个游戏、换个大模型都能用。

> English: *Dafeiyu* is an organ-based brain for an AI live-stream host (VTuber). Twelve small "organs" (memory with half-life forgetting, a 7-string mood, drives, initiative gate, correction, fact superseding, quotes, affinity, self-card …) talk only through a signal bus. Plug in any OpenAI-compatible LLM, any TTS, any chat source (console, HTTP, Bilibili) and any game adapter. Docs are in Chinese. MIT.

## 她有什么

- **十二个器官**，各管一件事，只通过一条信号线互相影响（[架构](docs/architecture.md)）：
  记忆（越重要忘得越慢）、心情（七根弦）、欲望（想分享、想问、想倾诉……）、主动（开不开口，本地掷骰子不花钱）、观察（大家在聊什么）、判断（观众派的活接不接）、说法（梗和接话方式）、自我（自己写的「我现在怎么看」）、纠错（被纠正了改记忆）、新旧顶替（新事实顶掉旧的）、金句（攒观众喜欢的句子）、好感（你和 TA 之间发生过什么）。
- **说话主机**：排队、几条弹幕并成一句回、不重复自己、话题冷却、敏感词筛、语音合成、等这句播完再说下一句。
- **插件**（[怎么接](docs/plugins.md)）：大模型（任何 OpenAI 兼容接口，默认 DeepSeek）、语音（edge-tts、自己部署的 CosyVoice / GPT-SoVITS）、弹幕（控制台、HTTP、B 站）、游戏适配器、向量服务、知识库。
- **浮层**：OBS 浏览器源直接用，字幕 + 心情条 + 按音量动嘴的鲸鱼。

## 五分钟跑起来

要 Node.js 20 以上。

```bash
git clone https://github.com/SimonkingCat/dafeiyu.git
cd dafeiyu
npm install            # 只装 B 站弹幕要用的 ws，不用 B 站可以跳过
cp config.example.json config.json
export DEEPSEEK_API_KEY=你的key   # Windows PowerShell：$env:DEEPSEEK_API_KEY="你的key"
pip install edge-tts   # 想听声音的话
npm start
```

然后：

1. 浏览器打开 http://127.0.0.1:8096/overlay.html （OBS 里加「浏览器」源，同一个地址，1920×1080）。
2. 在终端里打字就是发弹幕；`!` 开头算主播本人说的；`/gift 名字`、`/follow 名字` 模拟互动。
3. 想接 B 站直播间：看 [docs/plugins.md](docs/plugins.md#b-站弹幕)。

没有 key 也能启动，她只会说兜底的固定台词；没装 edge-tts 就只上字幕。

## 跑测试

```bash
npm test      # 不联网，假的大模型
```

## 目录

```
src/
  index.mjs        对外入口 createFish(config, plugins)
  brain.mjs        鱼脑：装器官、把弹幕/互动/游戏变成信号
  bus.mjs          信号线
  assemble.mjs     拼上下文（各器官交一段，超预算按优先级剪）
  organs/          十二个器官，一个文件一个
  host.mjs         说话主机（嘴）
  events.mjs       事件表：她为什么开口
  persona.mjs      人设
  filter.mjs       说出口前的筛
  mind.mjs         纯函数：分词、记忆挑选、心情描述、预算
  room.mjs         本场对话、观众最近聊过的
  rag.mjs          小知识库（BM25）
  embed.mjs        向量缓存（可选）
  server.mjs       浮层和接口
  plugins/         大模型、语音、弹幕、游戏、向量插件
public/            浮层页面
examples/          示例知识库、示例游戏状态
docs/              架构、插件、配置说明
```

## 隐私和安全

- 密钥只从**环境变量**读，配置文件里不写 key。B 站登录信息放 `bili.local.json`，已在 `.gitignore` 里。
- 她记下的东西（记忆、观众最近聊过的、金句、语音缓存）全在 `data/`，也在 `.gitignore` 里。删掉 `data/` 就全忘了。
- 记的只有渠道给的 uid、显示名和原话。主播本人说到钱、家里、学校这类私事不记（`config.privateWords` 可以加词）。
- 浮层服务默认只听 `127.0.0.1`。要开给别的机器，设 `web.host`，并设环境变量 `DAFEIYU_TOKEN` 保护写接口。
- 敏感词表要你自己准备（`sensitiveWordsFile`，一行一个词），本仓库不带词表。直播平台的内容规范请自己遵守。

## 引用

用到的开源库、接口和借过的思路，都列在 [CREDITS.md](CREDITS.md)。

## 许可

MIT，见 [LICENSE](LICENSE)。
