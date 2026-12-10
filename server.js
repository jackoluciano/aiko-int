const express = require('express');
const app = express();

// tunnel hanya meneruskan path /api/*, jadi buang prefix /api
app.use((req, res, next) => { if (req.url.startsWith('/api/')) req.url = req.url.slice(4); next(); });

const CORE = process.env.CORE_URL || 'https://aiko.stei.site/api';
const CJ = process.env.CEKJAJAN_URL || 'https://mandabita.stei.site/api';
const JT = process.env.JEJAKTUMBUH_URL || 'https://jejaktumbuh.stei.fun/api';
const MOCK_CJ = process.env.MOCK_CEKJAJAN === 'true';
const MOCK_JT = process.env.MOCK_JEJAKTUMBUH === 'true';
const TTL = Number(process.env.CACHE_TTL_MS || 60000);
const UA = 'TugasBesar-TST/1.0 (kelompok-aiko)';
const cache = new Map();

const log = (partner, source, status, ms) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), partner, source, status, ms }));

// Panggil API mitra: cache 60 detik, timeout 5 detik, pakai cache lama kalau mitra mati
async function getPartner(partner, url, useMock, mockData) {
  if (useMock) { log(partner, 'mock', 200, 0); return { data: mockData, source: 'mock' }; }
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

app.get('/int/health', (_, res) =>
  res.json({ status: 'ok', mock: { cekjajan: MOCK_CJ, jejaktumbuh: MOCK_JT } }));

// ---------- Kartu pangan: produk dari kita, penilaian dari CekJajan ----------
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
    const r = await getPartner('cekjajan', `${CJ}/assessments/quick?${qs}`, MOCK_CJ, mockCJ(p));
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

// ---------- Pilihan makanan untuk Jeru: produk dari kita, penilaian dari CekJajan ----------
// Nilai gizi per sajian adalah perkiraan dari label kemasan umum.
// Bergizi atau tidak ditentukan dari Nutri-Level CekJajan (A/B = bergizi, C/D = batasi).
const MAKANAN = [
  { id: 'air', name: 'Air mineral', takaran: 600, satuan: 'ml', gula: 0, natrium: 0, lemak: 0 },
  { id: 'brokoli', name: 'Brokoli kukus', takaran: 100, satuan: 'g', gula: 1.7, natrium: 30, lemak: 0.4 },
  { id: 'yoghurt', name: 'Yoghurt plain', takaran: 100, satuan: 'g', gula: 4, natrium: 50, lemak: 3 },
  { id: 'kentang', name: 'Kentang rebus', takaran: 150, satuan: 'g', gula: 1.2, natrium: 8, lemak: 0.2 },
  { id: 'sayur', name: 'Sayur bening', takaran: 150, satuan: 'g', gula: 2, natrium: 300, lemak: 1 },
  { id: 'nasi', name: 'Nasi putih', takaran: 100, satuan: 'g', gula: 0.1, natrium: 1, lemak: 0.3 },
  { id: 'ikan', name: 'Ikan kukus', takaran: 100, satuan: 'g', gula: 0, natrium: 60, lemak: 1.2 },
  { id: 'jagung', name: 'Jagung rebus', takaran: 100, satuan: 'g', gula: 3.2, natrium: 15, lemak: 1.2 },
  { id: 'soda', name: 'Minuman soda', takaran: 330, satuan: 'ml', gula: 35, natrium: 15, lemak: 0 },
  { id: 'keripik', name: 'Keripik kentang', takaran: 30, satuan: 'g', gula: 0.5, natrium: 170, lemak: 10 },
  { id: 'biskuit', name: 'Biskuit cokelat', takaran: 30, satuan: 'g', gula: 10, natrium: 90, lemak: 7 },
  { id: 'permen', name: 'Permen', takaran: 20, satuan: 'g', gula: 15, natrium: 0, lemak: 0 },
  { id: 'mi', name: 'Mi instan goreng', takaran: 85, satuan: 'g', gula: 7, natrium: 1000, lemak: 17 },
  { id: 'donat', name: 'Donat gula', takaran: 60, satuan: 'g', gula: 12, natrium: 180, lemak: 12 },
  { id: 'eskrim', name: 'Es krim cokelat', takaran: 60, satuan: 'g', gula: 14, natrium: 40, lemak: 6 },
  { id: 'sosis', name: 'Sosis goreng', takaran: 50, satuan: 'g', gula: 1, natrium: 500, lemak: 12 },
];

// Perkiraan kasar untuk mode mock saja (per 100 g/ml); data asli selalu dari CekJajan.
const mockLevel = (m) => {
  const k = 100 / m.takaran;
  const g = m.gula * k, n = m.natrium * k, l = m.lemak * k;
  if (g > 10 || l > 8 || n > 600) return 'D';
  if (g > 5 || l > 3 || n > 300) return 'C';
  if (g > 1 || l > 1.5 || n > 120) return 'B';
  return 'A';
};
const mockFood = (m) => {
  const lv = mockLevel(m);
  return {
    ggl_per_sajian: { gula_g: m.gula, garam_g: +(m.natrium * 2.5 / 1000).toFixed(3), lemak_g: m.lemak },
    nutri_level: lv,
    penanda: { label: lv === 'D' ? 'Batasi' : lv === 'C' ? 'Hati-hati' : 'Aman' },
  };
};

app.get('/int/food-choices', auth, async (req, res) => {
  const results = await Promise.all(MAKANAN.map(async (m) => {
    const qs = new URLSearchParams({
      takaran_saji: m.takaran, satuan_takaran: m.satuan,
      gula_g: m.gula, natrium_mg: m.natrium, lemak_g: m.lemak,
    });
    const r = await getPartner('cekjajan', `${CJ}/assessments/quick?${qs}`, MOCK_CJ, mockFood(m));
    const a = r.data && r.data.nutri_level ? r.data : null;
    return { m, a, source: r.source };
  }));
  const items = results.filter((x) => x.a).map(({ m, a, source }) => ({
    id: m.id,
    name: m.name,
    nutri_level: a.nutri_level,
    label: (a.penanda && a.penanda.label) || null,
    healthy: a.nutri_level === 'A' || a.nutri_level === 'B',
    gula_g: a.ggl_per_sajian ? a.ggl_per_sajian.gula_g : m.gula,
    garam_g: a.ggl_per_sajian ? a.ggl_per_sajian.garam_g : null,
    lemak_g: a.ggl_per_sajian ? a.ggl_per_sajian.lemak_g : m.lemak,
    source,
  }));
  if (items.length < 3) {
    return res.json({ partial: true, items: [], message: 'Layanan penilai jajanan sedang tidak tersedia.' });
  }
  res.json({ partial: items.length < MAKANAN.length, credit: 'Nilai gizi dinilai oleh CekJajan', items });
});

// ---------- Bacaan pendamping orang tua dari JejakTumbuh ----------
const MOCK_ARTICLES = { items: [{
  id: 'mock1', title: 'Contoh artikel (mock)', summary: 'Ringkasan contoh.',
  content: 'Isi lengkap artikel contoh untuk pengujian.', category: 'gizi',
  source: 'Contoh sumber, https://example.org',
}] };
const LABEL = { gizi: 'Gizi', gigi: 'Kesehatan Gigi', tumbuh_kembang: 'Tumbuh Kembang' };
const pick = (o, ...keys) => { for (const k of keys) if (o && o[k]) return o[k]; return null; };
const clean = (s) => (s ? String(s).trim() : null);
const firstUrl = (s) => { const m = String(s || '').match(/https?:\/\/[^\s;,)]+/); return m ? m[0] : null; };
// "WHO, Judul (2015), https://...; Permenkes ..., https://..." -> [{text, url}, ...]
const parseRefs = (s) => String(s || '').split(';').map((x) => x.trim()).filter(Boolean)
  .map((x) => ({ text: x.replace(/,?\s*https?:\/\/\S+/, '').trim() || x, url: firstUrl(x) }));

app.get('/int/reading', auth, async (req, res) => {
  const topic = String(req.query.topic || '').toLowerCase().trim();
  const limit = Math.min(Number(req.query.limit) || 3, 10);
  const r = await getPartner('jejaktumbuh', `${JT}/articles`, MOCK_JT, MOCK_ARTICLES);
  const raw = r.data;
  const list = Array.isArray(raw) ? raw : (raw && (raw.items || raw.data || raw.articles)) || [];
  const all = list.map((a) => {
    const cat = pick(a, 'category', 'kategori', 'topic');
    const refs = parseRefs(pick(a, 'source', 'sumber'));
    const content = clean(pick(a, 'content', 'isi', 'description'));
    return {
      id: pick(a, 'id'),
      title: clean(pick(a, 'title', 'judul', 'name')),
      summary: clean(pick(a, 'summary', 'ringkasan', 'excerpt')) || (content ? content.slice(0, 200) + '…' : null),
      content,
      category: cat,
      category_label: LABEL[cat] || cat,
      references: refs,
      url: pick(a, 'url', 'link', 'source_url') || (refs[0] && refs[0].url) || null,
      updated: pick(a, 'updated', 'created'),
      source: 'JejakTumbuh',
    };
  }).filter((a) => a.title);
  const byCat = topic ? all.filter((a) => String(a.category || '').toLowerCase() === topic) : all;
  const byText = topic
    ? all.filter((a) => `${a.title} ${a.summary || ''} ${a.content || ''}`.toLowerCase().includes(topic))
    : all;
  const matched = byCat.length ? byCat : byText;
  const articles = (matched.length ? matched : all).slice(0, limit);
  res.json({
    partial: !all.length,
    source: r.source,
    matched: matched.length > 0,
    categories: [...new Set(all.map((a) => a.category).filter(Boolean))],
    credit: 'Artikel dari JejakTumbuh',
    articles,
  });
});

app.listen(Number(process.env.PORT) || 3000, () => console.log('aiko-int up'));
