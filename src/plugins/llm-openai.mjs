// 大模型插件：任何 OpenAI 兼容的 /chat/completions 接口（DeepSeek、通义、Kimi、本地 vLLM / Ollama 的兼容口……）。
// 密钥只从环境变量读（apiKeyEnv，默认 DEEPSEEK_API_KEY），不写进配置文件。
// 插件接口（换别家时照这个写）：
//   chat({messages, temperature, maxTokens, deep, fast}) → {content, model}，失败抛错
//   json(prompt, {max}) → 解析好的对象或 null（后台活用，温度 0.3、不深想）
import {firstJSON} from '../mind.mjs';

export function createOpenAILLM({baseUrl = 'https://api.deepseek.com', apiKeyEnv = 'DEEPSEEK_API_KEY', models = ['deepseek-chat'], timeoutMs = 15000, fastTimeoutMs = 7000, deepParams = null, noThinkParams = null, log = () => {}} = {}) {
  const key = () => process.env[apiKeyEnv] || '';
  const url = `${String(baseUrl).replace(/\/$/, '')}/chat/completions`;
  // 截断时把 emoji 劈成半个（孤立代理），有的接口会回 400，发出去前换掉
  const wf = (k, v) => typeof v === 'string' ? (v.toWellFormed ? v.toWellFormed() : v) : v;
  async function post(model, body, ms) {
    if (!key()) throw Object.assign(new Error(`没有找到密钥：请设置环境变量 ${apiKeyEnv}`), {status: 401});
    const r = await fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: `Bearer ${key()}`}, signal: AbortSignal.timeout(ms), body: JSON.stringify({model, ...body}, wf)});
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), {status: r.status});
    const j = await r.json(); const m = j.choices?.[0]?.message || {};
    return {content: String(m.content || '').trim(), model, usage: j.usage};
  }
  async function chat({messages, temperature = 0.9, maxTokens = 1400, deep = false, fast = false}) {
    const list = models.slice(0, fast ? 1 : models.length); let last = null;
    for (const model of list) {
      try {
        const extra = deep && deepParams ? deepParams : !deep && noThinkParams ? noThinkParams : {};
        const r = await post(model, {messages, temperature, max_tokens: maxTokens, ...extra}, fast ? fastTimeoutMs : timeoutMs);
        if (!r.content) { last = new Error(`模型 ${model} 返回为空`); continue; }
        return r;
      } catch (e) { last = e; log('大模型', model, e.message); if (e.status === 401 || e.status === 402) break; }
    }
    throw last || new Error('没有可用的模型');
  }
  return {
    name: 'openai-compatible', chat,
    async json(prompt, {max = 3000} = {}) {
      try { const r = await chat({messages: [{role: 'user', content: prompt}], temperature: 0.3, maxTokens: max, deep: false}); return firstJSON(r.content); }
      catch { return null; }
    },
    ready: () => !!key(),
  };
}
