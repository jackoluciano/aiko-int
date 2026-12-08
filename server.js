const express = require('express');
const app = express();

// tunnel hanya meneruskan path /api/*, jadi buang prefix /api
app.use((req, res, next) => { if (req.url.startsWith('/api/')) req.url = req.url.slice(4); next(); });

const CORE = process.env.CORE_URL || 'https://aiko.stei.site/api';
const CJ = process.env.CEKJAJAN_URL || 'https://mandabita.stei.site/api';
const JT = process.env.JEJAKTUMBUH_URL || 'https://jejaktumbuh.stei.fun/api';
const MOCK = process.env.MOCK === 'true';
const TTL = Number(process.env.CACHE_TTL_MS || 60000);
const UA = 'TugasBesar-TST/1.0 (kelompok-aiko)';
const cache = new Map();

const log = (partner, source, status, ms) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), partner, source, status, ms }));

// Panggil API mitra: cache 60 detik, timeout 5 detik, pakai cache lama kalau mitra mati
async function getPartner(partner, url, mockData) {
  if (MOCK && mockData !== undefined) { log(partner, 'mock', 200, 0); return { data: mockData, source: 'mock' }; }
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL) { log(partner, 'cache', 200, 0); return { data: hit.data, source: 'cache' }; }
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    cache.set(url, { data, at: Date.now() });
    log(partner, 'live', r.status, Date.now() - t0);
    return { data, source: 'live' };
  } catch (e) {
    log(partner, 'error:' + e.message, 0, Date.now() - t0);
    if (hit) return { data: hit.data, source: 'stale-cache' };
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
    if (!r.ok) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Token tidak valid.' } });
    next();
  } catch { res.status(503).json({ error: { code: 'CORE_DOWN', message: 'Layanan inti tidak tersedia.' } }); }
}

app.get('/int/health', (_, res) => res.json({ status: 'ok', mock: MOCK }));

// ---------- Kartu pangan: produk dari kita, penilaian dari CekJajan ----------
// Nilai gizi di bawah adalah data contoh per sajian; ganti dengan angka dari label kemasan nyata jika ada.
const PRODUK = [
  { name: 'Teh kemasan manis', takaran: 250, gula: 20, natrium: 20, lemak: 0 },
  { name: 'Air mineral',       takaran: 250, gula: 0,  natrium: 5,  lemak: 0 },
  { name: 'Susu cokelat',      takaran: 200, gula: 15, natrium: 90, lemak: 3 },
];

const mockCJ = (p) => ({
  ggl_per_sajian: { gula_g: p.gula, garam_g: +(p.natrium * 2.5 / 1000).toFixed(3), lemak_g: p.lemak },
  nutri_level: p.gula >= 15 ? 'D' : p.gula > 0 ? 'C' : 'A',
  penanda: { label: p.gula >= 15 ? 'Batasi' : 'Aman' },
});

app.get('/int/quiz-cards', auth, async (req, res) => {
  const results = await Promise.all(PRODUK.map(async (p) => {
    const qs = new URLSearchParams({
      takaran_saji: p.takaran, satuan_takaran: 'ml',
      gula_g: p.gula, natrium_mg: p.natrium, lemak_g: p.lemak,
    });
    const r = await getPartner('cekjajan', `${CJ}/assessments/quick?${qs}`, mockCJ(p));
    const a = r.data && r.data.ggl_per_sajian ? r.data : null;
    return { name: p.name, a, source: r.source };
  }));
  const ok = results.filter((x) => x.a);
  if (ok.length < 2) {
    return res.json({ partial: true, cards: [], message: 'Layanan penilai jajanan sedang tidak tersedia.' });
  }
  const items = ok.map((x) => ({
    name: x.name,
    nutri_level: x.a.nutri_level,
    label: x.a.penanda && x.a.penanda.label,
    gula_g: x.a.ggl_per_sajian.gula_g,
    sendok_teh_gula: +(x.a.ggl_per_sajian.gula_g / 4).toFixed(1), // perkiraan: 1 sdt ≈ 4 g
    source: x.source,
  }));
  const best = [...items].sort((a, b) => a.gula_g - b.gula_g)[0];
  res.json({
    partial: ok.length < results.length,
    credit: 'Data gizi dinilai oleh CekJajan',
    cards: [{
      question: 'Minuman mana yang gulanya paling sedikit?',
      options: items.map((i) => i.name).sort(() => Math.random() - 0.5),
      answer: best.name,
      explanation: `${best.name} hanya mengandung sekitar ${best.sendok_teh_gula} sendok teh gula per sajian (Nutri-Level ${best.nutri_level}).`,
      items,
    }],
  });
});

// ---------- Bacaan pendamping orang tua dari JejakTumbuh ----------
const MOCK_ARTICLES = [{ title: 'Contoh artikel (mock)', summary: 'Ringkasan artikel contoh.', source: 'JejakTumbuh' }];
const pick = (o, ...keys) => { for (const k of keys) if (o && o[k]) return o[k]; return null; };

app.get('/int/reading', auth, async (req, res) => {
  const topic = String(req.query.topic || '').toLowerCase();
  const limit = Math.min(Number(req.query.limit) || 3, 10);
  const r = await getPartner('jejaktumbuh', `${JT}/articles`, MOCK_ARTICLES);
  const raw = r.data;
  const list = Array.isArray(raw) ? raw : (raw && (raw.data || raw.items || raw.articles)) || [];
  const all = list.map((a) => ({
    title: pick(a, 'title', 'judul'),
    summary: pick(a, 'summary', 'ringkasan', 'excerpt', 'description'),
    category: pick(a, 'category', 'kategori', 'topic', 'topik'),
    url: pick(a, 'url', 'link', 'source_url', 'sumber_url'),
    source: pick(a, 'source', 'sumber') || 'JejakTumbuh',
  })).filter((a) => a.title);
  const matched = topic
    ? all.filter((a) => `${a.title} ${a.summary || ''} ${a.category || ''}`.toLowerCase().includes(topic))
    : all;
  const articles = (matched.length ? matched : all).slice(0, limit);
  res.json({
    partial: !all.length,
    source: r.source,
    matched: matched.length > 0,
    credit: 'Artikel dari JejakTumbuh',
    articles,
  });
});

app.listen(3000, () => console.log('aiko-int on :3000'));
