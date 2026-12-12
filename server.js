// ===============================================================
//  server.js ― 基地サーバー（管制ドロイド K-7）
//  ・ブラウザ（管制室UI）とは Socket.io で通信
//  ・自転車ドロイド（ESP32など）とは HTTP で通信
//      POST /api/droid/telemetry  … 機体の状態を送る → 返り値で命令を受け取る
// ===============================================================
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const webpush = require('web-push');
const { Brain, INTENTS } = require('./brain');
const store = require('./store');

const PORT = process.env.PORT || 3000;
const DROID_KEY = process.env.DROID_KEY || 'change-me';       // 機体の合言葉（Renderの環境変数で変更する）
const LAT = parseFloat(process.env.LAT || '35.68');            // 天気を取る場所（初期値：東京）
const LON = parseFloat(process.env.LON || '139.76');
const TZ = process.env.TZ_NAME || 'Asia/Tokyo';

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.json({ limit: '100kb' }));

const brain = new Brain({ tz: TZ, store });

// ---------------- 基地の状態 ----------------
const state = {
  droid: { online: false, lastSeen: 0, source: null, battery: null, dynamoW: null, speed: 0, lat: null, lon: null },
  guard: false,
  mission: null,
};
let commandQueue = [];      // 機体に送る命令
let weather = null;
let lastAlarm = 0;
let lowBatteryWarned = false;

function publicState() {
  const m = state.mission;
  return {
    droid: state.droid,
    guard: state.guard,
    mission: m ? { startedAt: m.startedAt, distanceKm: m.distanceKm, rearAlerts: m.rearAlerts, maxSpeed: m.maxSpeed, energyWh: m.energyWh } : null,
    weather,
  };
}
const broadcastState = () => io.emit('state', publicState());

function say(text, extra = {}) {
  io.emit('chat', Object.assign({ from: 'k7', text, t: Date.now() }, extra));
}

// ---------------- プッシュ通知 ----------------
let pushSubs = [];          // 通知を受け取る端末の登録情報
let vapidPublic = null;

async function initPush() {
  let keys = process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY
    ? { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY }
    : await store.get('vapid');
  if (!keys) { keys = webpush.generateVAPIDKeys(); await store.set('vapid', keys); } // 初回だけ鍵を作って保存
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:k7-base@example.com', keys.publicKey, keys.privateKey);
  vapidPublic = keys.publicKey;
  pushSubs = (await store.get('pushSubs')) || [];
}

async function sendPush(title, body, opts = {}) {
  if (!pushSubs.length) return 0;
  const payload = JSON.stringify({ title, body, tag: opts.tag || 'k7', urgent: !!opts.urgent });
  let removed = false, sent = 0;
  await Promise.all(pushSubs.map(async (sub) => {
    try { await webpush.sendNotification(sub, payload, { TTL: 600, urgency: opts.urgent ? 'high' : 'normal' }); sent++; }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { sub._dead = true; removed = true; } // 解除済みの端末
      else console.error('push error:', e.statusCode || e.message);
    }
  }));
  if (removed) { pushSubs = pushSubs.filter((x) => !x._dead); store.set('pushSubs', pushSubs); }
  return sent;
}

// ---------------- 機体への命令・ミッション管理 ----------------
const actions = {
  sendCommand(type) {
    commandQueue.push({ type, t: Date.now() });
    commandQueue = commandQueue.slice(-10);
    io.emit('sim:commands', [{ type }]); // シミュレーター用
  },
  setGuard(on) { state.guard = on; actions.sendCommand(on ? 'guard_on' : 'guard_off'); broadcastState(); },
  startMission() {
    state.mission = { startedAt: Date.now(), distanceKm: 0, rearAlerts: 0, maxSpeed: 0, energyWh: 0, lastT: Date.now(), lastLat: null, lastLon: null };
    if (state.guard) actions.setGuard(false);
    broadcastState();
  },
  peekMission() { return toRecord(state.mission); },
  endMission() { const r = toRecord(state.mission); state.mission = null; broadcastState(); return r; },
};

function toRecord(m) {
  const start = new Date(m.startedAt);
  return {
    date: start.toLocaleDateString('ja-JP', { timeZone: TZ }),
    startTime: start.toLocaleTimeString('ja-JP', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }),
    durationMin: (Date.now() - m.startedAt) / 60000,
    distanceKm: m.distanceKm, rearAlerts: m.rearAlerts, maxSpeed: m.maxSpeed, energyWh: m.energyWh,
  };
}

function haversineKm(a1, o1, a2, o2) {
  const R = 6371, r = Math.PI / 180;
  const dA = (a2 - a1) * r, dO = (o2 - o1) * r;
  const h = Math.sin(dA / 2) ** 2 + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin(dO / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ---------------- 機体からのテレメトリ処理 ----------------
// data = { battery, dynamoW, speed(km/h), lat, lon, events:['rear_alert','motion'] }
function handleTelemetry(data, source) {
  const d = state.droid, now = Date.now();
  const wasOnline = d.online;
  d.online = true; d.lastSeen = now; d.source = source;
  for (const k of ['battery', 'dynamoW', 'speed', 'lat', 'lon']) {
    if (typeof data[k] === 'number' && isFinite(data[k])) d[k] = data[k];
  }
  if (!wasOnline) say(`機体とのリンクを確立しました（${source === 'sim' ? 'シミュレーター' : '実機'}）。`, { kind: 'sys' });

  const m = state.mission;
  if (m) {
    const dt = Math.min((now - m.lastT) / 1000, 30); // 秒（通信が途切れた分は数えすぎない）
    m.lastT = now;
    if (typeof data.lat === 'number' && typeof data.lon === 'number') {
      if (m.lastLat != null) {
        const km = haversineKm(m.lastLat, m.lastLon, data.lat, data.lon);
        if (km < 0.5) m.distanceKm += km; // GPSの飛びを除外
      }
      m.lastLat = data.lat; m.lastLon = data.lon;
    } else if (typeof data.speed === 'number') {
      m.distanceKm += (data.speed * dt) / 3600;
    }
    if (typeof data.speed === 'number') m.maxSpeed = Math.max(m.maxSpeed, data.speed);
    if (typeof data.dynamoW === 'number') m.energyWh += (data.dynamoW * dt) / 3600;
  }

  const events = Array.isArray(data.events) ? data.events : [];
  if (events.includes('rear_alert')) {
    if (m) m.rearAlerts++;
    io.emit('alert', { type: 'rear', t: now });
  }
  if (events.includes('motion') && state.guard && now - lastAlarm > 10000) {
    lastAlarm = now;
    io.emit('alarm', { t: now });
    say('【警報】駐輪中の機体に振動・移動を検知！ 直ちに確認してください。', { kind: 'alarm' });
    sendPush('【警報】K-7', '駐輪中の機体に振動・移動を検知！ 直ちに確認してください。', { tag: 'alarm', urgent: true });
  }
  if (typeof data.battery === 'number') {
    if (data.battery < 20 && !lowBatteryWarned) { lowBatteryWarned = true;
      say(`注意：機体の電池残量が${Math.round(data.battery)}%に低下しました。`, { kind: 'warn' });
      sendPush('K-7', `機体の電池残量が${Math.round(data.battery)}%に低下しました。`, { tag: 'battery' });
    }
    if (data.battery > 30) lowBatteryWarned = false;
  }
  broadcastState();
}

// 一定時間交信がなければ「リンク途絶」
setInterval(() => {
  const d = state.droid;
  if (d.online && Date.now() - d.lastSeen > 20000) {
    d.online = false;
    say(state.guard ? '【警告】見張り中の機体とのリンクが途絶しました！' : '機体とのリンクが途絶しました。', { kind: state.guard ? 'alarm' : 'sys' });
    if (state.guard) { io.emit('alarm', { t: Date.now() }); sendPush('【警告】K-7', '見張り中の機体とのリンクが途絶しました！', { tag: 'alarm', urgent: true }); }
    broadcastState();
  }
}, 5000);

// ---------------- 天気（Open-Meteo：無料・キー不要） ----------------
async function updateWeather() {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
      `&current=temperature_2m,weather_code&hourly=precipitation_probability` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset` +
      `&timezone=${encodeURIComponent(TZ)}&forecast_days=3`;
    const j = await (await fetch(url)).json();
    const off = j.utc_offset_seconds * 1000;
    const abs = (s) => Date.parse(s + 'Z') - off;            // 現地時刻の文字列 → 実際の時刻
    let i0 = j.hourly.time.findIndex((t) => abs(t) >= Date.now() - 3600e3);
    if (i0 < 0) i0 = 0;
    const probs = j.hourly.precipitation_probability.slice(i0, i0 + 6);
    const days = j.daily.time.map((date, i) => ({
      date, code: j.daily.weather_code[i], max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i],
      rain: j.daily.precipitation_probability_max[i] ?? 0, sunset: new Date(abs(j.daily.sunset[i])).toISOString(),
    }));
    weather = { temp: j.current.temperature_2m, code: j.current.weather_code, rainProb: Math.max(0, ...probs.filter((x) => x != null)), sunset: days[0].sunset, days, at: Date.now() };
    broadcastState();
  } catch (e) {
    console.error('weather error:', e.message);
  }
}
updateWeather();
setInterval(updateWeather, 15 * 60 * 1000);

// ---------------- HTTP ----------------
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/health', (req, res) => res.send('ok'));
// PWA用ファイル（server.js などのソースは公開しないよう、1つずつ指定）
for (const f of ['sw.js', 'manifest.json', 'icon-192.png', 'icon-512.png']) {
  app.get('/' + f, (req, res) => res.sendFile(path.join(__dirname, f)));
}

// プッシュ通知の登録
app.get('/api/push/key', (req, res) => res.json({ key: vapidPublic }));
app.post('/api/push/subscribe', (req, res) => {
  const sub = req.body;
  if (!sub || !sub.endpoint || !sub.keys) return res.status(400).json({ error: 'bad subscription' });
  pushSubs = pushSubs.filter((x) => x.endpoint !== sub.endpoint);
  pushSubs.push(sub); pushSubs = pushSubs.slice(-20);
  store.set('pushSubs', pushSubs);
  res.json({ ok: true });
});
app.post('/api/push/unsubscribe', (req, res) => {
  pushSubs = pushSubs.filter((x) => x.endpoint !== (req.body && req.body.endpoint));
  store.set('pushSubs', pushSubs);
  res.json({ ok: true });
});
app.post('/api/push/test', async (req, res) => {
  const n = await sendPush('K-7 通信テスト', 'こちら管制ドロイドK-7。通知回線は正常です。', { tag: 'test' });
  res.json({ ok: true, sent: n });
});

// 自転車ドロイド用API
app.post('/api/droid/telemetry', (req, res) => {
  if (req.get('x-droid-key') !== DROID_KEY && req.body.key !== DROID_KEY) return res.status(401).json({ error: 'bad key' });
  handleTelemetry(req.body || {}, 'device');
  const cmds = commandQueue; commandQueue = [];
  res.json({ ok: true, guard: state.guard, mission: !!state.mission, commands: cmds });
});

// ---------------- Socket.io（管制室UI） ----------------
const ctx = () => ({ state, weather, actions });

io.on('connection', (socket) => {
  socket.emit('state', publicState());
  socket.emit('intents', Object.fromEntries(Object.entries(INTENTS).map(([k, v]) => [k, v.name])));
  socket.emit('chat', { from: 'k7', kind: 'sys', text: 'こちら管制ドロイドK-7。基地との通信を確立しました。', t: Date.now() });

  socket.on('chat', (msg) => {
    const text = String((msg && msg.text) || '').slice(0, 200);
    if (!text) return;
    io.emit('chat', { from: 'user', text, t: Date.now() });
    const r = brain.reply(text, ctx());
    setTimeout(() => say(r.text, { unsure: r.unsure, candidates: r.candidates, original: r.original, intent: r.intent, conf: r.conf }), 350);
  });

  // ボタン操作（意図を直接指定）
  socket.on('action', (msg) => {
    const intent = msg && msg.intent;
    if (!INTENTS[intent]) return;
    const r = brain.respond(intent, ctx());
    say(r.text, { intent });
  });

  // 学習：「これのこと？」で選ばれた
  socket.on('teach', (msg) => {
    if (!msg || !brain.teach(msg.text, msg.label)) return;
    say(`学習完了。「${String(msg.text).slice(0, 30)}」を【${INTENTS[msg.label].name}】として記憶しました。`, { kind: 'sys' });
    const r = brain.respond(msg.label, ctx());
    setTimeout(() => say(r.text, { intent: msg.label }), 400);
  });

  // シミュレーター（実機がない間の動作確認用）
  socket.on('sim:telemetry', (data) => {
    if (state.droid.online && state.droid.source === 'device') return; // 実機優先
    handleTelemetry(data || {}, 'sim');
  });
});

(async () => {
  await brain.init();
  await initPush();
  server.listen(PORT, () => console.log(`K-7 base online on :${PORT}（保存先：${store.kind}）`));
})();
