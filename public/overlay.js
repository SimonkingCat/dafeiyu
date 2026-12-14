// 浮层：收 /api/events 推来的 speech（字幕 + 语音）和 mood（心情条 + 表情）。
// 嘴型按音量动：<audio> 上挂 AnalyserNode 取 RMS，<0.085 闭嘴、>0.64 大张、中间小张；没有语音时按 130ms 随机换嘴。
const $ = id => document.getElementById(id);
const fish = $('fish'), say = $('say'), voice = $('voice');
const COLORS = {开心: '#ff6fa3', 兴奋: '#ff8a5c', 紧张: '#f0b43c', 失落: '#8b96ff', 好奇: '#45c3d8', 得意: '#c08bff', 困: '#9fb0c4'};
let talking = false, typing = null, actx = null, analyser = null, buf = null;

function ensureAnalyser() {
  if (analyser) return;
  try { actx = new AudioContext(); const src = actx.createMediaElementSource(voice); analyser = actx.createAnalyser(); analyser.fftSize = 512; src.connect(analyser); analyser.connect(actx.destination); buf = new Float32Array(analyser.fftSize); } catch {}
}
function amp() { if (!analyser || voice.paused) return null; analyser.getFloatTimeDomainData(buf); let s = 0; for (const x of buf) s += x * x; return Math.min(1, Math.sqrt(s / buf.length) * 4); }
setInterval(() => {
  if (!talking) { fish.dataset.mouth = 'closed'; return; }
  const a = amp();
  fish.dataset.mouth = a == null ? ['small', 'open', 'closed'][Math.floor(Math.random() * 3)] : a < 0.085 ? 'closed' : a > 0.64 ? 'open' : 'small';
}, 130);
(function blink() { fish.classList.add('blink'); setTimeout(() => fish.classList.remove('blink'), 140); setTimeout(blink, 2500 + Math.random() * 3500); })();

function speak(sp) {
  clearInterval(typing);
  if (!sp) { setTimeout(() => { if (!talking) say.classList.remove('on'); }, 1500); talking = false; fish.classList.remove('talking'); return; }
  $('to').textContent = sp.to ? `回复 ${sp.to}` : ''; const chars = [...sp.text]; let i = 0; $('text').textContent = '';
  say.classList.add('on'); talking = true; fish.classList.add('talking');
  typing = setInterval(() => { i++; $('text').textContent = chars.slice(0, i).join(''); if (i >= chars.length) clearInterval(typing); }, Math.max(30, Math.min(120, (sp.duration * 1000) / chars.length)));
  if (sp.url && Date.now() - Date.parse(sp.at) < 30000) {
    ensureAnalyser(); actx?.resume?.(); voice.src = sp.url;
    voice.play().catch(() => { $('unmute').hidden = false; });
  }
}
$('unmute').onclick = () => { ensureAnalyser(); actx?.resume?.(); voice.play().catch(() => {}); $('unmute').hidden = true; };

let faceUntil = 0;
function mood(m) {
  if (!m?.all) return;
  const top = m.top?.[0];
  const rows = Object.entries(m.all).map(([k, v]) => `<div class="bar"><span>${k}</span><div class="track"><div class="fill" style="width:${v * 100}%;background:${COLORS[k] || '#fff'}"></div><div class="base" style="left:${(m.base?.[k] || 0) * 100}%"></div></div></div>`).join('');
  $('mood').innerHTML = `<div id="moodline">${top ? `${top.lvl}${top.k}${top.tag ? ` · ${top.tag}` : ''}` : '平平常常'}</div>${rows}`;
  if (Date.now() > faceUntil) { fish.dataset.face = m.face || ''; faceUntil = Date.now() + 20000; }
}

const es = new EventSource('/api/events');
es.addEventListener('speech', e => speak(JSON.parse(e.data)));
es.addEventListener('mood', e => mood(JSON.parse(e.data)));
