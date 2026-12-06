const Database = require('better-sqlite3');
const fs = require('fs'), path = require('path');
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
const db = new Database(path.join(__dirname, 'data', 'shield.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS checks(id INTEGER PRIMARY KEY, ts TEXT DEFAULT CURRENT_TIMESTAMP,
  type TEXT, input TEXT, score INTEGER, verdict TEXT, engine TEXT, reasons TEXT);
CREATE TABLE IF NOT EXISTS metrics(id INTEGER PRIMARY KEY, ts TEXT DEFAULT CURRENT_TIMESTAMP, data TEXT);`);
const ins = db.prepare('INSERT INTO checks(type,input,score,verdict,engine,reasons) VALUES(?,?,?,?,?,?)');
module.exports = {
  saveCheck: (c) => ins.run(c.type, c.input, c.score, c.verdict, c.engine, JSON.stringify(c.reasons)).lastInsertRowid,
  history: (n = 10) => db.prepare('SELECT id,ts,type,input,score,verdict,engine FROM checks ORDER BY id DESC LIMIT ?').all(n),
  stats: () => ({
    total: db.prepare('SELECT COUNT(*) c FROM checks').get().c,
    byVerdict: db.prepare('SELECT verdict,COUNT(*) c FROM checks GROUP BY verdict').all(),
    byEngine: db.prepare('SELECT engine,COUNT(*) c FROM checks GROUP BY engine').all(),
    lastTest: (() => { const r = db.prepare('SELECT ts,data FROM metrics ORDER BY id DESC LIMIT 1').get(); return r ? { ts: r.ts, ...JSON.parse(r.data) } : null; })()
  }),
  saveMetrics: (m) => db.prepare('INSERT INTO metrics(data) VALUES(?)').run(JSON.stringify(m))
};
