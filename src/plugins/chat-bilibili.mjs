// 弹幕插件：B 站直播间（网页端弹幕协议）。只连「登录账号自己的直播间」。
// 用法：把你自己账号的 Cookie 字段写进一个本地文件（默认 bili.local.json，已在 .gitignore 里，千万别提交）：
//   {"sessdata":"…","bili_jct":"…","buvid3":"…","dedeuserid":"你的 uid"}
// 收：DANMU_MSG（弹幕）、SEND_GIFT（礼物）、GUARD_BUY（上舰）、SUPER_CHAT_MESSAGE（醒目留言）、INTERACT_WORD（进房、关注，旧 JSON 格式）。
// 发：send(text) 用你的账号发一条弹幕（两条之间至少 12 秒，一条最多 20 字，下播时不发）。
// 说明：这是 B 站网页用的非公开协议，社区里 blivedm 等项目长期在用，B 站随时可能改；正式商用建议换 B 站「直播开放平台」的官方接口
// （同样按本文件的事件格式接进来即可）。数据包格式参考了 xfgryujk/blivedm 的说明。需要 npm 包 ws。
import {readFileSync} from 'node:fs';
import {inflateSync, brotliDecompressSync} from 'node:zlib';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';

export function packet(operation, body = '') {
  const payload = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), header = Buffer.alloc(16);
  header.writeUInt32BE(16 + payload.length); header.writeUInt16BE(16, 4); header.writeUInt16BE(1, 6); header.writeUInt32BE(operation, 8); header.writeUInt32BE(1, 12);
  return Buffer.concat([header, payload]);
}
export function decodePackets(input, depth = 0) {
  if (depth > 4 || input.length > 4 * 1024 * 1024) throw new Error('弹幕数据超过解析上限');
  const out = [];
  for (let off = 0; off + 16 <= input.length;) {
    const size = input.readUInt32BE(off), head = input.readUInt16BE(off + 4), ver = input.readUInt16BE(off + 6), op = input.readUInt32BE(off + 8);
    if (size < head || head < 16 || off + size > input.length) throw new Error('弹幕数据包长度无效');
    const body = input.subarray(off + head, off + size); off += size;
    if (ver === 2 || ver === 3) out.push(...decodePackets((ver === 3 ? brotliDecompressSync : inflateSync)(body, {maxOutputLength: 4 * 1024 * 1024}), depth + 1));
    else if (op === 3 && body.length >= 4) out.push({op, popularity: body.readUInt32BE()});
    else if (op === 5 || op === 8) { try { out.push({op, data: JSON.parse(body.toString())}); } catch {} }
  }
  return out;
}
/** B 站的一条命令 → 统一的互动事件（或 null） */
export function interactionOf(d) {
  const cmd = String(d?.cmd || '').split(':')[0], x = d?.data || {};
  if (cmd === 'SEND_GIFT') return {kind: 'gift', uid: String(x.uid || ''), name: x.uname || '观众', gift: x.giftName || '礼物', num: Number(x.num) || 1, paid: x.coin_type === 'gold', coins: Number(x.total_coin) || 0};
  if (cmd === 'GUARD_BUY') return {kind: 'guard', uid: String(x.uid || ''), name: x.username || '观众', gift: x.gift_name || '舰长', num: Number(x.num) || 1, paid: true};
  if (cmd === 'SUPER_CHAT_MESSAGE') return {kind: 'superchat', uid: String(x.uid || ''), name: x.user_info?.uname || '观众', text: String(x.message || ''), paid: true, coins: (Number(x.price) || 0) * 1000};
  if (cmd === 'INTERACT_WORD' && Number(x.msg_type) === 2) return {kind: 'follow', uid: String(x.uid || ''), name: x.uname || '观众'};
  if (cmd === 'LIKE_INFO_V3_CLICK') return {kind: 'like', uid: String(x.uid || ''), name: x.uname || '观众'};
  return null;
}

export function createBilibiliChat({credentialFile = 'bili.local.json', log = () => {}} = {}) {
  const ev = new EventEmitter();
  const S = {uid: 0, roomId: 0, live: false, connected: false, socket: null, timers: [], seen: new Set(), lastSend: 0, chain: Promise.resolve(), stopped: true, connectedAt: 0};
  const auth = () => { const c = JSON.parse(readFileSync(credentialFile, 'utf8')); if (!c.sessdata || !c.bili_jct) throw new Error('B 站登录信息不完整（需要 sessdata、bili_jct）'); return c; };
  async function api(path, {form = null} = {}) {
    const base = path.startsWith('/x/') ? 'https://api.bilibili.com' : 'https://api.live.bilibili.com';
    const c = auth();
    const headers = {'User-Agent': 'Mozilla/5.0', Referer: 'https://live.bilibili.com/', Cookie: Object.entries({SESSDATA: c.sessdata, bili_jct: c.bili_jct, buvid3: c.buvid3, DedeUserID: c.dedeuserid}).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ')};
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const r = await fetch(base + path, {method: form ? 'POST' : 'GET', headers, body: form ? new URLSearchParams(form) : undefined, signal: AbortSignal.timeout(10000)});
    if (!r.ok) throw new Error(`B 站接口 HTTP ${r.status}`);
    const j = await r.json(); if (j.code !== 0) throw new Error(`B 站 ${j.message || j.msg || j.code}`); return j.data;
  }
  function receive(m) {
    const key = `${m.uid}:${m.text}:${Math.floor(Date.parse(m.at) / 1000)}`; if (S.seen.has(key)) return; S.seen.add(key);
    if (S.seen.size > 3000) S.seen = new Set([...S.seen].slice(-1500));
    ev.emit('message', {...m, owner: String(m.uid) === String(S.uid)});
  }
  async function openSocket() {
    const {default: WebSocket} = await import('ws');
    const nav = await api('/x/web-interface/nav'); const img = nav.wbi_img || {};
    // wbi 签名（B 站网页接口要求）
    const order = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52];
    const key = [img.img_url, img.sub_url].map(u => String(u || '').split('/').at(-1).split('.')[0]).join(''), mixin = order.map(i => key[i] || '').join('').slice(0, 32);
    const query = new URLSearchParams(Object.entries({id: String(S.roomId), type: '0', web_location: '444.8', wts: String(Math.floor(Date.now() / 1000))}).sort(([a], [b]) => a.localeCompare(b))).toString();
    const info = await api(`/xlive/web-room/v1/index/getDanmuInfo?${query}&w_rid=${createHash('md5').update(query + mixin).digest('hex')}`);
    const host = info.host_list?.find(h => h.host && h.wss_port); if (!host || !/(^|\.)bilibili\.com$/.test(host.host)) throw new Error('长连接地址不可用');
    const c = auth();
    const ws = new WebSocket(`wss://${host.host}:${host.wss_port}/sub`, {headers: {Origin: 'https://live.bilibili.com', 'User-Agent': 'Mozilla/5.0', Cookie: `SESSDATA=${c.sessdata}; buvid3=${c.buvid3 || ''}`}, handshakeTimeout: 8000});
    S.socket = ws; let hb = null;
    ws.on('open', () => { ws.send(packet(7, {uid: S.uid, roomid: S.roomId, protover: 3, buvid: c.buvid3 || '', platform: 'web', type: 2, key: info.token})); hb = setInterval(() => { if (ws.readyState === 1) ws.send(packet(2)); }, 30000); });
    ws.on('message', raw => {
      try {
        for (const msg of decodePackets(Buffer.from(raw))) {
          if (msg.op === 8) { S.connected = true; log('B 站弹幕', '长连接已接通'); continue; }
          const d = msg.data; if (!d) continue;
          if (String(d.cmd || '').startsWith('DANMU_MSG')) {
            const i = d.info || [], stamp = Number(i[0]?.[4]), at = stamp > 1e12 ? stamp : Date.now();
            receive({id: `ws-${stamp}-${i[2]?.[0]}`, uid: String(i[2]?.[0] || ''), name: i[2]?.[1] || '观众', text: String(i[1] || ''), at: new Date(at).toISOString(), historical: at < S.connectedAt - 2000});
          }
          const it = interactionOf(d); if (it) ev.emit('interaction', it);
          if (String(d.cmd).startsWith('INTERACT_WORD') && Number(d.data?.msg_type) === 1) ev.emit('enter', {uid: String(d.data.uid || ''), name: d.data.uname || '观众'});
          if (d.cmd === 'LIVE') S.live = true; if (d.cmd === 'PREPARING') S.live = false;
        }
      } catch (e) { log('B 站弹幕 解析', e.message); }
    });
    ws.on('close', () => { clearInterval(hb); S.connected = false; if (!S.stopped) { const t = setTimeout(() => openSocket().catch(e => log('B 站弹幕 重连', e.message)), 30000); S.timers.push(t); } });
    ws.on('error', e => log('B 站弹幕 长连接', e.message));
  }
  ev.start = async () => {
    S.stopped = false;
    const nav = await api('/x/web-interface/nav'); if (!nav.isLogin) throw new Error('B 站登录已过期'); S.uid = Number(nav.mid);
    const li = await api('/xlive/web-ucenter/user/live_info'); S.roomId = Number(li.room_id || li.roomid || li.room_info?.room_id); if (!S.roomId) throw new Error('这个账号没有直播间');
    const room = await api(`/xlive/web-room/v1/index/getInfoByRoom?room_id=${S.roomId}`); S.live = (room.room_info || room).live_status === 1;
    S.connectedAt = Date.now(); await openSocket();
  };
  ev.stop = () => { S.stopped = true; for (const t of S.timers) clearTimeout(t); S.socket?.close(); };
  ev.send = (text, {replyTo = null} = {}) => {
    const run = async () => {
      const wait = S.lastSend + 12500 - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait));
      if (!S.live) throw new Error('没开播，不发弹幕'); const c = auth();
      const t = [...String(text)].slice(0, 20).join('');
      await api('/msg/send', {form: {roomid: String(S.roomId), msg: t, color: '16777215', mode: '1', fontsize: '25', rnd: String(Math.floor(Date.now() / 1000)), csrf: c.bili_jct, csrf_token: c.bili_jct, ...(replyTo && /^\d+$/.test(String(replyTo)) ? {reply_mid: String(replyTo), reply_attr: '0'} : {})}});
      S.lastSend = Date.now();
    };
    const job = S.chain.catch(() => {}).then(run); S.chain = job.catch(e => log('B 站弹幕 发送', e.message)); return job;
  };
  ev.status = () => ({connected: S.connected, live: S.live, roomId: S.roomId});
  return ev;
}
