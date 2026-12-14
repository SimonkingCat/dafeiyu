// 小知识库：一个文件夹里的 .md 文件，按标题切块（200～400 字），BM25 打分（K1=1.2，B=0.75，标题命中 ×1.5），
// 低于第一名 45% 的丢掉。每 60 秒看一次文件有没有改，有改才重建索引。含 key/token/password 的行跳过，免得误把密钥念出来。
// 观众提问、解说时按话题查几块交给她。没配知识库文件夹就什么都不做。
import {readdirSync, readFileSync, statSync, existsSync} from 'node:fs';
import {join, extname, basename} from 'node:path';
import {toks} from './mind.mjs';

const K1 = 1.2, B = 0.75;
function chunkMd(name, text) {
  const out = []; let head = [name], buf = [];
  const flush = () => {
    const body = buf.join('\n').trim(); buf = []; if (!body) return;
    for (let i = 0; i < body.length; i += 380) out.push({head: head.filter(Boolean).join(' › '), text: body.slice(i, i + 400)});
  };
  for (const line of String(text).replace(/^﻿/, '').split(/\r?\n/)) {
    if (/key|token|password|secret|密钥|口令/i.test(line)) continue;
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { flush(); const lv = h[1].length; head = head.slice(0, lv); head[lv] = h[2].trim(); continue; }
    buf.push(line);
  }
  flush(); return out;
}

export function createRag({dir = null, log = () => {}} = {}) {
  let chunks = [], df = new Map(), avg = 1, sig = '', tm = null;
  function files() { if (!dir || !existsSync(dir)) return []; return readdirSync(dir).filter(f => ['.md', '.txt'].includes(extname(f).toLowerCase())).map(f => join(dir, f)); }
  function rebuild() {
    const fs = files(); const s = fs.map(f => `${f}:${statSync(f).mtimeMs}`).join('|'); if (s === sig) return; sig = s;
    const all = [];
    for (const f of fs) { try { all.push(...chunkMd(basename(f, extname(f)), readFileSync(f, 'utf8'))); } catch {} }
    for (const c of all) { c.tk = toks(c.text); c.hk = new Set(toks(c.head)); c.tf = new Map(); for (const t of c.tk) c.tf.set(t, (c.tf.get(t) || 0) + 1); }
    df = new Map(); for (const c of all) for (const t of new Set(c.tk)) df.set(t, (df.get(t) || 0) + 1);
    avg = all.reduce((n, c) => n + c.tk.length, 0) / Math.max(1, all.length); chunks = all;
    log('知识库', `${fs.length} 个文件，${all.length} 块`);
  }
  function search(q, {k = 3, max = 600, min = 1} = {}) {
    if (!chunks.length) return [];
    const terms = [...new Set(toks(q))]; if (!terms.length) return [];
    const N = chunks.length;
    const scored = chunks.map(c => {
      let s = 0;
      for (const t of terms) {
        const f = c.tf.get(t) || 0; if (!f) continue;
        const idf = Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
        s += idf * (f * (K1 + 1)) / (f + K1 * (1 - B + B * c.tk.length / avg)) * (c.hk.has(t) ? 1.5 : 1);
      }
      return {c, s};
    }).filter(x => x.s >= min).sort((a, b) => b.s - a.s);
    if (!scored.length) return [];
    const top = scored[0].s, out = []; let len = 0;
    for (const {c, s} of scored) { if (out.length >= k || s < top * 0.45) break; if (len + c.text.length > max) continue; out.push({head: c.head, text: c.text, score: Math.round(s * 100) / 100}); len += c.text.length; }
    return out;
  }
  return {
    start() { rebuild(); tm = setInterval(() => { try { rebuild(); } catch {} }, 60000); tm.unref?.(); },
    stop() { clearInterval(tm); },
    search, chunks: () => chunks,
    text(q, o) { const r = search(q, o); return r.length ? `知识库查到的（照这个说，没写的别编）：\n${r.map(x => `【${x.head}】${x.text}`).join('\n')}` : ''; },
  };
}
