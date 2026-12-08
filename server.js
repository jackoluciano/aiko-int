const express = require('express');
const app = express();
// tunnel hanya meneruskan path /api/*, jadi buang prefix /api
app.use((req, res, next) => { if (req.url.startsWith('/api/')) req.url = req.url.slice(4); next(); });
const CORE = process.env.CORE_URL || 'https://aiko.stei.site/api';
const MOCK = process.env.MOCK === 'true';
const cache = new Map();

const log = (partner, source, status, ms) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), partner, source, status, ms }));

async function callPartner(partner, key, url, opts = {}, mock = null) {
  if (MOCK && mock) { log(partner, 'mock', 200, 0); return { data: mock, source: 'mock' }; }
  const t0 = Date.now();
  try {
    const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    cache.set(key, data);
    log(partner, 'live', r.status, Date.now() - t0);
    return { data, source: 'live' };
  } catch (e) {
    log(partner, 'error:' + e.message, 0, Date.now() - t0);
    if (cache.has(key)) return { data: cache.get(key), source: 'cache' };
    return { data: null, source: 'unavailable' };
  }
}

// Hanya pengguna LiterasiGizi yang login boleh memakai layanan ini
async function auth(req, res, next) {
  try {
    const r = await fetch(`${CORE}/auth/me`, {
      headers: { Authorization: req.headers.authorization || '' },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
    next();
  } catch { res.status(503).json({ error: { code: 'CORE_DOWN' } }); }
}

app.get('/int/health', (_, res) => res.json({ status: 'ok', mock: MOCK }));

// Kartu pangan: produk kita, penilaian dari CekJajan
const PRODUK = [
  { name: 'Teh kemasan manis', sugar_g: 24, sodium_mg: 20, fat_g: 0, serving_g: 250 },
  { name: 'Air mineral',       sugar_g: 0,  sodium_mg: 5,  fat_g: 0, serving_g: 250 },
  { name: 'Susu cokelat',      sugar_g: 15, sodium_mg: 90, fat_g: 3, serving_g: 200 },
];

app.get('/int/quiz-cards', auth, async (req, res) => {
  const results = await Promise.all(PRODUK.map(async (p) => {
    const r = await callPartner('cekjajan', 'cj:' + p.name,
      `${process.env.CEKJAJAN_URL}/assessments`,                 // SESUAIKAN path
      { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Key': process.env.CEKJAJAN_KEY },
        body: JSON.stringify(p) },                                // SESUAIKAN body
      { nutri_level: 'B', sugar_teaspoons: +(p.sugar_g / 4).toFixed(1) });
    return { name: p.name, assessment: r.data, source: r.source };
  }));
  const ok = results.filter(x => x.assessment);
  if (ok.length < 2) return res.json({ partial: true, cards: [], message: 'Layanan penilai jajanan sedang tidak tersedia' });
  const best = [...ok].sort((a, b) => a.assessment.sugar_teaspoons - b.assessment.sugar_teaspoons)[0]; // SESUAIKAN field
  res.json({ partial: ok.length < results.length, cards: [{
    question: 'Minuman mana yang gulanya paling sedikit?',
    options: ok.map(x => x.name),
    answer: best.name,
    explanation: `${best.name} hanya mengandung ${best.assessment.sugar_teaspoons} sendok teh gula per sajian.`,
    sources: ok.map(x => x.source),
  }]});
});

// Bacaan pendamping untuk orang tua dari JejakTumbuh
app.get('/int/reading', auth, async (req, res) => {
  const { topic = 'gizi', age = 8 } = req.query;
  const r = await callPartner('jejaktumbuh', `jt:${topic}:${age}`,
    `${process.env.JEJAKTUMBUH_URL}/articles?topic=${encodeURIComponent(topic)}&age=${age}`, // SESUAIKAN
    { headers: { 'X-API-Key': process.env.JEJAKTUMBUH_KEY } },
    [{ title: 'Contoh artikel (mock)', summary: 'Ringkasan artikel.', source: 'JejakTumbuh' }]);
  const list = Array.isArray(r.data) ? r.data : (r.data && r.data.items) || [];
  res.json({ partial: !list.length, source: r.source,
    articles: list.map(a => ({ title: a.title, summary: a.summary, source: a.source || 'JejakTumbuh', url: a.url })) });
});

app.listen(3000, () => console.log('aiko-int on :3000'));
