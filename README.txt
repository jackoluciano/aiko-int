AIKO-INT: LAYANAN INTEGRASI LITERASIGIZI (Tugas 3)
====================================================
Kelompok  : aiko (K02) | II3160 TST x II3140 PWAM
Anggota   : Jacko Luciano 18224101, Aisyah Az Zahra 18224121
URL       : https://aiko-int.stei.fun/api

1. FUNGSI
Layanan gabungan di luar STB. Menggabungkan layanan inti LiterasiGizi
(https://aiko.stei.site/api) dengan dua layanan kelompok lain:
  - CekJajan   : penilaian gizi minuman (Nutri-Level) -> kartu pangan di kuis
  - JejakTumbuh: artikel gizi dan tumbuh kembang -> bacaan pendamping orang tua
Dipanggil oleh aplikasi mobile LiterasiGizi (React Native / Expo).

2. ARSITEKTUR
App mobile -> aiko-int (VM, Docker) -> CekJajan, JejakTumbuh (API publik mereka)
                                    -> aiko-core (STB) hanya untuk validasi token
Tunnel Cloudflare (cloudflared, terpasang di VM) -> localhost:80 -> container :3000.
STB hanya menjalankan microservice inti; layanan ini tidak berjalan di STB.

3. ENDPOINT (semua kecuali health butuh header Authorization: Bearer <JWT LiterasiGizi>)
  GET /api/int/health
  GET /api/int/quiz-cards
      -> kartu soal "minuman dengan gula paling sedikit" + Nutri-Level dari CekJajan
  GET /api/int/reading?topic=gizi&limit=3
      -> daftar artikel JejakTumbuh (judul, ringkasan 200 karakter, kategori)
  GET /api/int/food-choices
      -> daftar makanan dengan Nutri-Level dari CekJajan (healthy: true untuk A/B),
         dipakai mini-game "Beri makan Jeru" di aplikasi
Respons selalu HTTP 200 dengan "partial": true bila mitra tidak tersedia.

4. KESEPAKATAN DENGAN MITRA
  CekJajan    GET https://mandabita.stei.site/api/assessments/quick
              tanpa auth, batas 60 permintaan/menit/IP.
  JejakTumbuh GET https://jejaktumbuh.stei.fun/api/articles
              tanpa auth, batas sekitar 10 permintaan/detik/IP.
Kami memberi User-Agent yang jelas dan cache 60 detik agar batas mereka aman.

5. KETAHANAN
  - Timeout 5 detik per panggilan mitra
  - Cache 60 detik; bila mitra mati dipakai cache lama (source: stale-cache)
  - Bila tidak ada data sama sekali: partial:true, aplikasi menampilkan pesan ramah
  - Mock per mitra: MOCK_CEKJAJAN, MOCK_JEJAKTUMBUH
Bukti: lihat folder bukti/ (screenshot log "source":"live" dan uji mitra mati).

6. MENJALANKAN
  cp .env.example .env     (isi CORE_URL, CEKJAJAN_URL, JEJAKTUMBUH_URL, MOCK_*)
  docker compose up -d --build
  curl localhost:3000/int/health
Pengaturan di luar repo (VM):
  - echo "127.0.0.1 gateway" | sudo tee -a /etc/hosts
    (tujuan tunnel di Cloudflare adalah http://gateway:80)
  - docker-compose memetakan port 80 dan 3000 host ke container :3000
  - tunnel dipasang di host dengan: sudo cloudflared service install <token>
Server menghapus prefix /api karena tunnel hanya meneruskan path /api/*.

7. PENGUJIAN
  bash uji-mitra.sh    (menguji API mitra langsung)
  bash uji-semua.sh    (menguji seluruh layanan)
