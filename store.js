// ===============================================================
//  store.js ― データの保存先
//  ・Renderの環境変数 UPSTASH_REDIS_REST_URL と UPSTASH_REDIS_REST_TOKEN があれば Upstash に保存
//  ・なければ data/ フォルダのファイルに保存（ローカルで動かすとき用）
// ===============================================================
const fs = require('fs');
const path = require('path');

const URL = process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const DIR = path.join(__dirname, 'data');
const PREFIX = 'k7:';

async function redis(cmd) {
  const r = await fetch(URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

const fileOf = (key) => path.join(DIR, key.replace(/[^a-z0-9_-]/gi, '_') + '.json');

const store = {
  kind: URL && TOKEN ? 'upstash' : 'file',

  async get(key) {
    try {
      if (this.kind === 'upstash') {
        const v = await redis(['GET', PREFIX + key]);
        return v == null ? null : JSON.parse(v);
      }
      return JSON.parse(fs.readFileSync(fileOf(key), 'utf8'));
    } catch (e) {
      if (this.kind === 'upstash') console.error(`store.get(${key}) failed:`, e.message);
      return null;
    }
  },

  async set(key, value) {
    try {
      if (this.kind === 'upstash') return await redis(['SET', PREFIX + key, JSON.stringify(value)]);
      fs.mkdirSync(DIR, { recursive: true });
      fs.writeFileSync(fileOf(key), JSON.stringify(value, null, 2));
    } catch (e) {
      console.error(`store.set(${key}) failed:`, e.message);
    }
  },
};

module.exports = store;
