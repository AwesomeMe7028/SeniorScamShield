const express = require('express'), cors = require('cors'), path = require('path');
const db = require('./db'), { analyze, verdictFor, runTests } = require('./detector');
const app = express();
app.use(cors()); app.use(express.json({ limit: '8mb' })); app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_q, r) => r.json({ ok: true, engine: 'local' }));
app.post('/api/check', (req, res, next) => {
  try {
    const { type, input = '' } = req.body || {};
    if (!['message', 'url', 'phone'].includes(type)) return res.status(400).json({ error: 'Choose a message, link, or phone number to check.' });
    if (typeof input !== 'string' || !input.trim() || input.length > 5000) return res.status(400).json({ error: 'Please enter something to check (up to 5000 characters).' });
    const result = analyze(type, input), engine = 'local';
    if (type !== 'phone') result.verdict = verdictFor(result.score);
    const id = db.saveCheck({ type, input: input.slice(0, 500), engine, ...result });
    res.json({ id, engine, ...result });
  } catch (e) { next(e); }
});
app.get('/api/history', (_q, r) => r.json(db.history(10)));
app.get('/api/stats', (_q, r) => r.json(db.stats()));
app.post('/api/test', (_q, r) => { const m = runTests(); db.saveMetrics(m); r.json(m); });
app.use('/api', (_q, r) => r.status(404).json({ error: 'Not found' }));
app.use((err, _q, res, _n) => { console.error(err); res.status(500).json({ error: 'Something went wrong on our side. Please try again.' }); });
app.listen(process.env.PORT || 3000, () => console.log(`Senior Scam Shield running on http://localhost:${process.env.PORT || 3000} (local analysis only)`));
