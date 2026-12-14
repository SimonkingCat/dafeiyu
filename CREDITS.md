# 引用和致谢

大肥鱼本身的代码都是 MIT。下面这些是她用到、接到、或者借过思路的别人的东西。**许可证以各自仓库 / 官网当前写的为准**，这里只是整理，用之前请自己再看一眼。

## 一、运行时会用到的（都不打包进本仓库）

| 名字 | 用在哪 | 许可 / 条款 | 地址 |
|---|---|---|---|
| Node.js | 运行环境（≥20） | MIT | https://nodejs.org |
| ws | B 站弹幕插件的 WebSocket 客户端（可选依赖，`npm install` 时装） | MIT | https://github.com/websockets/ws |
| edge-tts（Python 命令行） | 语音插件 `edge-tts`：调用你自己装的命令，不打包 | LGPL-3.0（其中 srt.py 一个文件是 MIT，以仓库为准） | https://github.com/rany2/edge-tts |
| 微软 Edge 在线朗读服务 | edge-tts 背后的在线服务，不需要 key | 以微软服务条款为准 | — |
| DeepSeek 开放平台 | 默认的大模型接口（OpenAI 兼容格式），用你自己的 key | 以 DeepSeek 开放平台用户协议为准 | https://platform.deepseek.com |
| OpenAI 兼容接口格式 | 大模型、向量插件都按这个格式发请求，可以换任何兼容的服务 | — | https://platform.openai.com/docs/api-reference |
| B 站直播网页弹幕协议 | B 站弹幕插件。非公开协议，社区长期在用，B 站可能随时改 | 使用时遵守 B 站用户协议；正式商用建议改接 B 站直播开放平台 | https://open-live.bilibili.com |
| blivedm（xfgryujk） | 弹幕数据包格式（头 16 字节、zlib/brotli 压缩、op 码）参考了它的说明，代码是自己写的 | MIT（以仓库为准） | https://github.com/xfgryujk/blivedm |

## 二、可选接入、本仓库不带的

| 名字 | 怎么接 | 许可 | 地址 |
|---|---|---|---|
| CosyVoice（FunAudioLLM） | 自己部署成 HTTP 服务后用 `http` 语音插件接；心情语气指令（instruct）就是给它用的 | 以仓库为准（Apache-2.0） | https://github.com/FunAudioLLM/CosyVoice |
| GPT-SoVITS | 同上，用 `http` 语音插件接 | MIT（以仓库为准） | https://github.com/RVC-Boss/GPT-SoVITS |
| BAAI bge-small-zh-v1.5 | 推荐的中文向量模型，自己起个小服务用 `http` 向量插件接 | MIT（以模型卡为准） | https://huggingface.co/BAAI/bge-small-zh-v1.5 |
| OBS Studio | 用「浏览器源」加载浮层 | GPL-2.0 | https://obsproject.com |

## 三、借过思路、没有搬代码的

| 来源 | 借了什么 | 在哪个文件 |
|---|---|---|
| B 站视频《六个插件：给你的大肥鱼DSH装上灵魂》 | 半衰期遗忘的记忆、七根弦的心情、本地掷骰子的主动搭话 | `src/brain.mjs`、`organs/memory.mjs`、`organs/mood.mjs`、`organs/initiative.mjs` |
| SurfCore（B 站 UP 主 玛露Marrow） | 「目的机制」（驱动向量 + 闭环反馈）、「同一件事出现几次才变成想聊」、先用免费规则筛再花 token、上下文预算。它的许可证不允许商用，所以只借思路，代码全部自己写 | `organs/drive.mjs`、`organs/observe.mjs`、`mind.mjs` |
| MaiBot（Mai-with-u） | 记忆反馈纠错、学群友的说法和接话方式 | `organs/correct.mjs`、`organs/slang.mjs`（MaiBot 是 GPL-3.0，只借思路） |
| Zep / Graphiti | 事实带有效期，新的顶掉旧的，旧的留着当历史 | `organs/update.mjs` |
| SillyTavern 世界书 | 「提到才带」：关键词出现了才把那条设定交给模型 | `organs/slang.mjs` |
| Neuro-sama | 人格从精选的直播记录里来（先把观众喜欢的句子攒起来） | `organs/quotes.mjs` |
| Park et al., *Generative Agents: Interactive Simulacra of Human Behavior* (2023) | 反思要写依据：自我卡每一栏都要指出依据是哪几条经历 | `organs/self.mjs` |
| BM25（Robertson 等） | 知识库检索打分 | `src/rag.mjs` |

## 四、素材

- 浮层里的鲸鱼是用 SVG 手画的占位形象，跟本仓库一样是 MIT，随便改。
- 直播里实际用的立绘、音色模型、观众数据都**没有**放进本仓库。
