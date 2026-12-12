// ===============================================================
//  brain.js  ― 管制ドロイド K-7 の自作AI
//  外部AIは使わない。仕組みは3段構え：
//   1) ルール層   … 名前を覚える等、決まった言い回しを正規表現で処理
//   2) 意図分類   … 文字n-gram + TF-IDF + 最近傍(kNN)で「何を言いたいか」を推定
//   3) 応答生成   … 意図ごとのテンプレート + 機体データ/天気/記録から文章を組み立て
//  わからない時は候補を出し、選んでもらった文を学習データに追加する（学習機能）
// ===============================================================
const fs = require('fs');
const path = require('path');

// ---------- 意図（インテント）と学習用の例文 ----------
const INTENTS = {
  greet: { name: '挨拶', samples: ['こんにちは', 'おはよう', 'こんばんは', 'やあ', 'ハロー', 'おーい', 'K-7', '起きてる？', 'もしもし', '聞こえる？', 'ただいま'] },
  bye: { name: '終了の挨拶', samples: ['じゃあね', 'おやすみ', 'またね', 'バイバイ', '通信終了', 'さようなら', 'もう寝る', 'また今度'] },
  thanks: { name: 'お礼', samples: ['ありがとう', 'サンキュー', '助かった', 'ありがと', 'どうも', '感謝する', 'さすが'] },
  who: { name: 'K-7について', samples: ['君は誰', 'あなたは誰', '名前は？', '自己紹介して', '何者？', 'お前は何', 'K-7って何', 'どんなドロイド'] },
  help: { name: 'できること', samples: ['何ができる', 'ヘルプ', '使い方', 'できることを教えて', 'コマンド一覧', '機能は？', 'どうすればいい'] },
  status: { name: '機体の状態', samples: ['機体の状態は', '相棒は元気？', 'ドロイドの調子は', 'ステータス', '状況報告', '接続してる？', '自転車ドロイドどう', '機体チェック', 'システムチェック'] },
  battery: { name: '電池・発電', samples: ['電池どれくらい', 'バッテリー残量', '充電は？', '発電してる？', 'ダイナモの発電量', '電池あと何パーセント', '電力は'] },
  briefing: { name: '出発前ブリーフィング', samples: ['ブリーフィング', '出発前のチェック', '今から出かける', 'これから走る', '走りに行こうかな', '出発準備', '今日走れそう？', 'ライド前の確認'] },
  weather: { name: '天気', samples: ['天気は？', '今日の天気', '雨降る？', '気温は', '寒い？', '傘いる？', '降水確率', '外の天気どう', '雨ふる？', '雨大丈夫？', '天気どう', '晴れてる？'] },
  sunset: { name: '日没', samples: ['日没は何時', '暗くなるのは何時', '日の入り', 'いつ暗くなる', 'ライトいつ点ける', '日が沈むのは'] },
  time: { name: '時刻', samples: ['今何時', '時間は？', '時刻を教えて', '何時？', '今日は何日'] },
  mission_start: { name: '出撃（走行開始）', samples: ['出撃', '出発する', '走行開始', 'ミッション開始', '行ってきます', 'スタート', '発進', 'いってくる', '記録開始'] },
  mission_end: { name: '帰還（走行終了）', samples: ['帰還', '帰ってきた', '走行終了', 'ミッション終了', '到着した', 'ゴール', '着いた', '記録終了', 'ストップ'] },
  report: { name: '走行報告', samples: ['報告して', '今日どれくらい走った', '走行距離は', '走行データ', 'リザルト', '今回の記録', '何キロ走った', '結果を教えて'] },
  log: { name: 'ミッションログ', samples: ['ミッションログ', '日誌を書いて', 'ログを作って', '航海日誌', '今日の記録を文章で', 'まとめて', '日誌つけて', 'ログ書いて', '記録を残して'] },
  history: { name: '過去の記録', samples: ['過去の記録', 'これまでの合計', '今までの走行', '累計距離', '履歴', '記録一覧', '前回の記録'] },
  guard_on: { name: '見張りモードON', samples: ['見張りモード', '見張って', '駐輪した', '見張りをオン', '警備モード', '盗難監視', 'ガードオン', '見張りよろしく', '自転車停めた'] },
  guard_off: { name: '見張りモードOFF', samples: ['見張り解除', '見張りオフ', '警備終了', 'ガードオフ', '監視やめて', '見張りおわり', '戻ってきた解除して'] },
  locate: { name: '機体を光らせる', samples: ['どこ？', '自転車どこ', '光らせて', 'アンサーバック', '機体を探して', '見つからない', '居場所を教えて', '合図して', 'ピカッとして'] },
  tired: { name: '疲れた', samples: ['疲れた', 'しんどい', 'もう無理', '足が痛い', 'きつい', 'へとへと', '休憩したい'] },
  praise: { name: 'ほめる', samples: ['えらい', 'すごい', 'かっこいい', 'いい子', '優秀', 'よくやった', '天才'] },
  smalltalk: { name: '雑談', samples: ['元気？', '調子どう', '暇', '何してた', '好きなものは', '眠い？', '退屈？', '話そう'] },
};

// ---------- 文字列の前処理 ----------
function normalize(text) {
  let t = String(text || '').normalize('NFKC').toLowerCase();
  // カタカナ → ひらがな（表記ゆれ対策）
  t = t.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  // 記号・空白を除去
  t = t.replace(/[\s、。！？!?,.・「」『』（）()〜~ー…"'`]/g, '');
  return t;
}

// 文字1〜3グラムを取り出す（日本語は単語分割が難しいので文字単位で見る）
function grams(text) {
  const t = normalize(text);
  const out = [];
  for (let n = 1; n <= 3; n++) {
    for (let i = 0; i + n <= t.length; i++) out.push(n + ':' + t.substr(i, n));
  }
  return out;
}

// ---------- TF-IDF + 最近傍 分類器 ----------
class Classifier {
  constructor() { this.docs = []; this.df = new Map(); }

  setData(examples) { // examples: [{text, label}]
    this.docs = examples.map((e) => ({ label: e.label, text: e.text, g: grams(e.text) }));
    this.df = new Map();
    for (const d of this.docs) for (const g of new Set(d.g)) this.df.set(g, (this.df.get(g) || 0) + 1);
    const N = this.docs.length;
    this.idf = (g) => Math.log((N + 1) / ((this.df.get(g) || 0) + 1)) + 1;
    for (const d of this.docs) d.v = this.vec(d.g);
  }

  vec(gs) {
    const tf = new Map();
    for (const g of gs) {
      const w = g.startsWith('1:') ? 0.4 : g.startsWith('2:') ? 1 : 1.3; // 長いグラムほど重視
      tf.set(g, (tf.get(g) || 0) + w);
    }
    let norm = 0;
    for (const [g, w] of tf) { const x = w * this.idf(g); tf.set(g, x); norm += x * x; }
    norm = Math.sqrt(norm) || 1;
    for (const [g, x] of tf) tf.set(g, x / norm);
    return tf;
  }

  predict(text) {
    const v = this.vec(grams(text));
    const best = {};
    for (const d of this.docs) {
      let s = 0;
      for (const [g, x] of v) { const y = d.v.get(g); if (y) s += x * y; }
      if (!best[d.label] || s > best[d.label]) best[d.label] = s;
    }
    return Object.entries(best).map(([label, score]) => ({ label, score })).sort((a, b) => b.score - a.score);
  }
}

// ---------- 便利関数 ----------
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1);

const WEATHER_JA = {
  0: '快晴', 1: '晴れ', 2: '晴れ時々くもり', 3: 'くもり', 45: '霧', 48: '霧',
  51: '弱い霧雨', 53: '霧雨', 55: '強い霧雨', 61: '小雨', 63: '雨', 65: '強い雨',
  71: '小雪', 73: '雪', 75: '大雪', 80: 'にわか雨', 81: 'にわか雨', 82: '激しいにわか雨',
  95: '雷雨', 96: '雷雨（ひょう）', 99: '雷雨（ひょう）',
};

// ===============================================================
class Brain {
  constructor(opts = {}) {
    this.file = opts.file || path.join(__dirname, 'data', 'brain.json');
    this.tz = opts.tz || 'Asia/Tokyo';
    this.mem = { userName: null, learned: [], missions: [] };
    this.load();
    this.clf = new Classifier();
    this.retrain();
  }

  load() {
    try { this.mem = Object.assign(this.mem, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch (_) { /* 初回 */ }
  }
  save() {
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.mem, null, 2)); } catch (e) { console.error('save failed', e.message); }
  }

  retrain() {
    const ex = [];
    for (const [label, it] of Object.entries(INTENTS)) for (const s of it.samples) ex.push({ text: s, label });
    for (const l of this.mem.learned) if (INTENTS[l.label]) ex.push(l);
    this.clf.setData(ex);
  }

  // 「これのこと？」で選ばれた文を学習
  teach(text, label) {
    if (!INTENTS[label] || !text) return false;
    this.mem.learned.push({ text: String(text).slice(0, 80), label });
    this.save();
    this.retrain();
    return true;
  }

  get call() { return this.mem.userName ? this.mem.userName : 'ライダー'; }

  timeStr(d = new Date(), opt = { hour: '2-digit', minute: '2-digit' }) {
    return d.toLocaleString('ja-JP', Object.assign({ timeZone: this.tz }, opt));
  }

  // ---------------- メイン：入力 → 返答 ----------------
  // ctx = { state, weather, actions } … server.js から渡される
  reply(text, ctx) {
    const raw = String(text || '').trim();
    if (!raw) return { text: '……信号が空です。もう一度どうぞ。' };

    // 1) ルール層
    let m = raw.match(/(?:私|僕|俺|わたし|ぼく|おれ|自分)の名前は(.+?)(?:です|だよ|だ|や)?[。！!]*$/) || raw.match(/^(.+?)(?:って|と)呼んで/);
    if (m) {
      const name = m[1].replace(/[「」『』]/g, '').trim().slice(0, 16);
      this.mem.userName = name; this.save();
      return { text: `了解。以後、あなたを「${name}」と呼称します。データベースに登録しました。`, intent: 'rule_name' };
    }
    if (/(私|僕|俺|わたし|ぼく|おれ)の名前/.test(raw) || /(私|僕|俺)は誰/.test(raw)) {
      return { text: this.mem.userName ? `あなたは「${this.mem.userName}」。登録済みです。` : 'まだ名前が登録されていません。「僕の名前は〇〇」と教えてください。', intent: 'rule_whoami' };
    }

    // 2) 意図分類
    const ranked = this.clf.predict(raw);
    const top = ranked[0], second = ranked[1] || { score: 0 };
    if (!top || top.score < 0.22) {
      return {
        text: pick(['……解析不能。語彙データベースに一致しません。', '受信はしましたが、意味を特定できません。', 'その言い回しはまだ学習していません。']) + ' 近いものがあれば選んでください。学習します。',
        unsure: true, original: raw,
        candidates: ranked.slice(0, 3).map((r) => ({ label: r.label, name: INTENTS[r.label].name })),
      };
    }
    if (top.score < 0.45 && top.score - second.score < 0.06) {
      return {
        text: `確認します。${INTENTS[top.label].name}の件ですか？ それとも${INTENTS[second.label].name}？`,
        unsure: true, original: raw,
        candidates: ranked.slice(0, 3).map((r) => ({ label: r.label, name: INTENTS[r.label].name })),
      };
    }
    return this.respond(top.label, ctx, top.score);
  }

  // ---------------- 3) 応答生成 ----------------
  respond(intent, ctx, conf = 1) {
    const s = ctx.state, d = s.droid, w = ctx.weather;
    const a = ctx.actions;
    const R = (text, extra = {}) => Object.assign({ text, intent, conf: Math.round(conf * 100) / 100 }, extra);
    const link = d.online ? 'リンク確立' : 'リンク途絶';

    switch (intent) {
      case 'greet':
        return R(pick([`こちら管制ドロイドK-7。${this.call}、通信良好です。`, `${this.call}、お待ちしていました。基地は待機状態です。`, `受信確認。こちらK-7、いつでもどうぞ。`]));
      case 'bye':
        return R(pick(['了解。基地は待機モードに移行します。', `通信終了。お疲れさまでした、${this.call}。`, 'K-7、スタンバイに入ります。']));
      case 'thanks':
        return R(pick(['任務ですので。', 'どういたしまして。効率よく処理できました。', `光栄です、${this.call}。`]));
      case 'who':
        return R('こちらはK-7、基地の管制ドロイドです。出撃中の機体（自転車ドロイド）を遠隔で見守り、出発前のブリーフィングと帰還後の報告を担当します。');
      case 'help':
        return R('対応可能な任務：ブリーフィング／天気・日没／出撃と帰還の記録／走行報告とミッションログ／過去の記録／見張りモード／機体を光らせる（アンサーバック）。普通の言葉で話しかけてください。わからない言い回しは学習します。');

      case 'status': {
        if (!d.online) return R(`機体とのリンクが途絶しています。最終交信：${d.lastSeen ? this.timeStr(new Date(d.lastSeen)) : '記録なし'}。`);
        const parts = [`機体ステータス：${link}`];
        if (d.battery != null) parts.push(`電池${Math.round(d.battery)}%`);
        if (d.dynamoW != null) parts.push(`発電${fmt1(d.dynamoW)}W`);
        if (s.mission) parts.push(`出撃中・速度${fmt1(d.speed || 0)}km/h`);
        parts.push(`見張り${s.guard ? 'ON' : 'OFF'}`);
        const warn = d.battery != null && d.battery < 20 ? ' 警告：電池残量が低下しています。' : ' 全システム正常。';
        return R(parts.join('／') + '。' + warn);
      }
      case 'battery': {
        if (d.battery == null) return R('電池データを受信していません。機体の接続を確認してください。');
        let t = `電池残量${Math.round(d.battery)}%。`;
        if (d.dynamoW != null) t += d.dynamoW > 0.3 ? `ダイナモが${fmt1(d.dynamoW)}Wで発電中です。` : 'ダイナモは現在停止しています。';
        if (d.battery < 20) t += ' 残量低下。充電を推奨します。';
        else if (d.battery > 80) t += ' 十分な電力です。';
        return R(t);
      }

      case 'weather':
        if (!w) return R('気象データを取得できていません。少し待ってから再度どうぞ。');
        return R(`現在の外気：${WEATHER_JA[w.code] || '不明'}、${fmt1(w.temp)}℃。今後6時間の最大降水確率は${w.rainProb}%。${w.rainProb >= 50 ? '雨装備を推奨します。' : w.temp < 8 ? '低温です。防寒を推奨。' : '走行に支障なし。'}`);
      case 'sunset':
        if (!w || !w.sunset) return R('日没データがありません。');
        return R(`本日の日没は${this.timeStr(new Date(w.sunset))}。その前にライトの点灯を確認してください。`);
      case 'time':
        return R(`現在時刻、${this.timeStr(new Date(), { month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' })}。`);

      case 'briefing': {
        const lines = [`出発前ブリーフィングを開始します。`];
        if (w) {
          lines.push(`気象：${WEATHER_JA[w.code] || '不明'}、${fmt1(w.temp)}℃、降水確率最大${w.rainProb}%。`);
          if (w.sunset) {
            const left = (new Date(w.sunset) - Date.now()) / 60000;
            lines.push(left > 0 ? `日没まで残り約${Math.floor(left / 60)}時間${Math.round(left % 60)}分。` : '日没済み。夜間走行です。ライト・テールランプを必ず点灯。');
          }
        } else lines.push('気象：データなし。');
        lines.push(d.online ? `機体：リンク確立、電池${d.battery != null ? Math.round(d.battery) + '%' : '不明'}。` : '機体：リンク未確立。電源を確認してください。');
        let go = '発進を許可します。';
        if (w && w.rainProb >= 70) go = '雨の可能性が高い。出撃は慎重に判断してください。';
        else if (d.online && d.battery != null && d.battery < 15) go = '機体の電力不足。充電後の出撃を推奨。';
        lines.push(go + '　出撃時は「出撃」と送信してください。');
        return R(lines.join('\n'));
      }

      case 'mission_start': {
        if (s.mission) return R('すでに出撃中です。帰還したら「帰還」と送信してください。');
        a.startMission();
        return R(pick([`出撃を記録。${this.call}、幸運を。走行中は通信を控えます。`, 'ミッション開始。記録を開始しました。前方と後方に注意して。', '発進確認。K-7は基地から見守ります。']), { event: 'mission_start' });
      }
      case 'mission_end': {
        if (!s.mission) return R('出撃記録がありません。次回は出発時に「出撃」と送信してください。');
        const rec = a.endMission();
        this.mem.missions.push(rec); this.mem.missions = this.mem.missions.slice(-50); this.save();
        return R('帰還を確認。おかえりなさい。\n' + this.reportText(rec) + '\n「ミッションログ」でログを作成できます。', { event: 'mission_end' });
      }
      case 'report': {
        if (s.mission) return R('飛行中…いえ、走行中の暫定報告：\n' + this.reportText(a.peekMission()));
        const last = this.mem.missions[this.mem.missions.length - 1];
        return R(last ? '前回のミッション報告：\n' + this.reportText(last) : 'まだミッションの記録がありません。');
      }
      case 'log': {
        const last = this.mem.missions[this.mem.missions.length - 1];
        return R(last ? this.missionLog(last) : 'ログを作成するミッション記録がありません。');
      }
      case 'history': {
        const ms = this.mem.missions;
        if (!ms.length) return R('記録はまだありません。最初のミッションを待っています。');
        const km = ms.reduce((t, m) => t + m.distanceKm, 0);
        const min = ms.reduce((t, m) => t + m.durationMin, 0);
        const wh = ms.reduce((t, m) => t + (m.energyWh || 0), 0);
        const best = ms.reduce((b, m) => (m.distanceKm > b.distanceKm ? m : b), ms[0]);
        return R(`累計記録：出撃${ms.length}回、総距離${fmt1(km)}km、総走行時間${Math.round(min)}分、総発電量${fmt1(wh)}Wh。最長は${best.date}の${fmt1(best.distanceKm)}kmです。`);
      }

      case 'guard_on':
        if (s.guard) return R('見張りモードはすでに作動中です。');
        a.setGuard(true);
        return R('見張りモード、作動。機体に異常な振動や移動があれば即座に警報を出します。', { event: 'guard_on' });
      case 'guard_off':
        if (!s.guard) return R('見張りモードは作動していません。');
        a.setGuard(false);
        return R('見張りモード解除。おかえりなさい。', { event: 'guard_off' });
      case 'locate':
        a.sendCommand('locate');
        return R(d.online ? '機体にアンサーバック信号を送信。アンテナが点滅し、ドームが回転します。' : '信号を送信キューに入れました。ただし機体はリンク途絶中です。接続後に実行されます。', { event: 'locate' });

      case 'tired':
        return R(s.mission ? '心拍…は測定していませんが、休憩を推奨します。ベンチでの休憩中も機体は見張りを継続できます。' : pick(['お疲れさまです。水分補給を推奨します。', '休息も任務のうちです。']));
      case 'praise':
        return R(pick(['……処理系の温度がわずかに上昇しました。ありがとうございます。', '当然の性能です。…とはいえ、悪くない気分です。', 'その評価、ログに記録しておきます。']));
      case 'smalltalk':
        return R(pick(['基地は静かです。機体からの信号を待っています。', `全回路正常。${this.call}の出撃を待機中です。`, '退屈という概念はありませんが、出撃のときが一番処理が活発になります。']));
    }
    return R('……');
  }

  reportText(r) {
    const avg = r.durationMin > 0 ? r.distanceKm / (r.durationMin / 60) : 0;
    return [
      `・走行距離 ${fmt1(r.distanceKm)} km`,
      `・走行時間 ${Math.round(r.durationMin)} 分（平均 ${fmt1(avg)} km/h／最高 ${fmt1(r.maxSpeed)} km/h）`,
      `・後方接近警告 ${r.rearAlerts} 回`,
      `・ダイナモ発電量 ${fmt1(r.energyWh || 0)} Wh`,
    ].join('\n');
  }

  // 数値から「それっぽい文章」を組み立てる（自作の文章生成）
  missionLog(r) {
    const avg = r.durationMin > 0 ? r.distanceKm / (r.durationMin / 60) : 0;
    const scale = r.distanceKm >= 20 ? '長距離任務' : r.distanceKm >= 5 ? '中距離任務' : '短距離偵察';
    const pace = avg >= 20 ? '高速巡航' : avg >= 12 ? '安定した巡航' : '慎重な低速走行';
    const threat = r.rearAlerts === 0 ? '後方からの脅威は確認されず、静かな航路だった。'
      : r.rearAlerts <= 3 ? `後方接近を${r.rearAlerts}回検知。機体の警戒は正常に機能した。`
      : `後方接近が${r.rearAlerts}回と多く、交通量の多い危険な航路だった。次回は経路の再検討を推奨。`;
    const power = (r.energyWh || 0) > 1 ? `ダイナモは${fmt1(r.energyWh)}Whを発電し、機体の自給に貢献した。` : '';
    const ms = this.mem.missions;
    const rank = [...ms].sort((x, y) => y.distanceKm - x.distanceKm).indexOf(r) + 1;
    const record = ms.length > 1 && rank === 1 ? '本任務は過去最長距離を記録。' : '';
    return `【ミッションログ No.${String(ms.indexOf(r) + 1).padStart(3, '0')}】${r.date}\n` +
      `${r.startTime}発進、${this.call}は${scale}に出撃。${fmt1(r.distanceKm)}kmを${Math.round(r.durationMin)}分で走破し、${pace}を維持した。` +
      `${threat}${power}${record}\n― 記録者：管制ドロイド K-7`;
  }
}

module.exports = { Brain, INTENTS };
