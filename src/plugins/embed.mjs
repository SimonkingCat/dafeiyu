// 向量插件（可选，用来「按意思想起来」和合并重复记忆）。接口：{model, embed(texts) → number[][]}
//   openai：任何 OpenAI 兼容的 /embeddings（硅基流动、通义、本地 Ollama 等），密钥从环境变量读
//   http：自己部署的小服务，POST {texts} → {vectors}（比如用 sentence-transformers 跑 BAAI/bge-small-zh-v1.5）
export function createOpenAIEmbed({baseUrl, model, apiKeyEnv = 'EMBED_API_KEY'}) {
  return {
    model,
    async embed(texts) {
      const r = await fetch(`${String(baseUrl).replace(/\/$/, '')}/embeddings`, {method: 'POST', headers: {'Content-Type': 'application/json', ...(process.env[apiKeyEnv] ? {Authorization: `Bearer ${process.env[apiKeyEnv]}`} : {})}, body: JSON.stringify({model, input: texts})});
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json(); return (j.data || []).sort((a, b) => a.index - b.index).map(x => x.embedding);
    },
  };
}
export function createHttpEmbed({url, model = 'http-embed', tokenEnv = null, headerName = 'X-Token'}) {
  return {
    model,
    async embed(texts) {
      const headers = {'Content-Type': 'application/json'}; if (tokenEnv && process.env[tokenEnv]) headers[headerName] = process.env[tokenEnv];
      const r = await fetch(`${String(url).replace(/\/$/, '')}/embed`, {method: 'POST', headers, body: JSON.stringify({texts})});
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()).vectors;
    },
  };
}
export function buildEmbed(c) { if (!c?.type) return null; if (c.type === 'openai') return createOpenAIEmbed(c); if (c.type === 'http') return createHttpEmbed(c); return null; }
