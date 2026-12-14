// 语音插件。config.tts 是一个列表，按顺序试，第一个成功的用上；全失败就只上字幕（90 秒后再试）。
// 插件接口（自己接别家 TTS 时照这个写）：
//   {name, synthesize(text, {instruct, mood}) → {data: Buffer, ext: 'wav'|'mp3', duration?: 秒}}，失败抛错
// instruct 是按心情生成的一句语气指令（「用开心、轻快的语气说」），支持的 TTS（比如 CosyVoice 的 instruct 模式）可以用，不支持就忽略。
import {spawn} from 'node:child_process';
import {readFile, rm, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

/** wav 文件头里算时长（秒），算不出返回 null。 */
export function wavSeconds(buf) {
  try {
    if (buf.toString('ascii', 0, 4) !== 'RIFF') return null;
    let off = 12, rate = 0, ch = 0, bits = 0;
    while (off + 8 <= buf.length) {
      const id = buf.toString('ascii', off, off + 4), size = buf.readUInt32LE(off + 4);
      if (id === 'fmt ') { ch = buf.readUInt16LE(off + 10); rate = buf.readUInt32LE(off + 12); bits = buf.readUInt16LE(off + 22); }
      if (id === 'data') return rate && ch && bits ? Math.min(size, buf.length - off - 8) / (rate * ch * bits / 8) : null;
      off += 8 + size + (size % 2);
    }
  } catch {}
  return null;
}

/** 通用 HTTP 语音服务：POST url {text, instruct?} → 音频字节。适合自己部署的 CosyVoice / GPT-SoVITS 包装服务。
 *  口令只从环境变量读（tokenEnv），放在请求头 headerName 里。 */
export function createHttpTTS({name = 'http', url, tokenEnv = null, headerName = 'X-Token', sendInstruct = true, ext = 'wav', timeoutMs = 20000, body = null}) {
  return {
    name,
    async synthesize(text, {instruct} = {}) {
      const headers = {'Content-Type': 'application/json'}; if (tokenEnv && process.env[tokenEnv]) headers[headerName] = process.env[tokenEnv];
      const payload = body ? JSON.parse(JSON.stringify(body).replaceAll('{{text}}', JSON.stringify(text).slice(1, -1))) : {text, ...(sendInstruct && instruct ? {instruct} : {})};
      const r = await fetch(url, {method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs)});
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = Buffer.from(await r.arrayBuffer()); if (data.length < 100) throw new Error('音频太短');
      return {data, ext, duration: ext === 'wav' ? wavSeconds(data) : null};
    },
  };
}

/** edge-tts：调本机装好的 edge-tts 命令（pip install edge-tts），用微软 Edge 的在线朗读。不用 key，要联网。 */
export function createEdgeTTS({name = 'edge-tts', command = 'edge-tts', voice = 'zh-CN-XiaoxiaoNeural', rate = '+0%', pitch = '+0Hz', timeoutMs = 20000}) {
  return {
    name,
    async synthesize(text) {
      const dir = await mkdtemp(join(tmpdir(), 'dafeiyu-')); const out = join(dir, 'a.mp3');
      try {
        await new Promise((res, rej) => {
          const p = spawn(command, ['--voice', voice, `--rate=${rate}`, `--pitch=${pitch}`, '--text', text, '--write-media', out], {windowsHide: true});
          const t = setTimeout(() => { p.kill(); rej(new Error('超时')); }, timeoutMs);
          p.on('error', e => { clearTimeout(t); rej(e); }); p.on('exit', c => { clearTimeout(t); c === 0 ? res() : rej(new Error(`edge-tts 退出码 ${c}`)); });
        });
        return {data: await readFile(out), ext: 'mp3', duration: null};
      } finally { await rm(dir, {recursive: true, force: true}).catch(() => {}); }
    },
  };
}

export function buildTTS(list = [], log = () => {}) {
  const out = [];
  for (const c of list) {
    if (c.type === 'http') out.push(createHttpTTS(c));
    else if (c.type === 'edge-tts') out.push(createEdgeTTS(c));
    else if (c.type) log('不认识的语音插件', c.type);
  }
  return out;
}
