#!/bin/bash
# Uji menyeluruh aiko-int. Jalankan di VM: bash uji-mitra.sh dulu bila perlu, lalu bash uji-semua.sh
INT=https://aiko-int.stei.fun/api
CORE=https://aiko.stei.site/api
UA="TugasBesar-TST/1.0 (kelompok-aiko)"
P=0; F=0
ok()   { echo "PASS  $1"; P=$((P+1)); }
bad()  { echo "FAIL  $1  -> $2"; F=$((F+1)); }
has()  { echo "$1" | grep -q "$2"; }

echo "== A. Layanan inti (STB)"
r=$(curl -s -m 10 $CORE/health)
has "$r" '"status":"ok"\|aiko-core' && ok "core /health" || bad "core /health" "$r"
code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' $CORE/open/topics)
[ "$code" = "401" ] && ok "core /open/topics tanpa key = 401" || bad "core /open/topics tanpa key" "dapat $code, harusnya 401"

echo "== B. aiko-int dasar"
r=$(curl -s -m 10 localhost:3000/int/health)
has "$r" '"status":"ok"' && ok "lokal :3000/int/health" || bad "lokal :3000" "$r"
r=$(curl -s -m 10 localhost:80/api/int/health)
has "$r" '"status":"ok"' && ok "lokal :80/api/int/health" || bad "lokal :80" "$r"
r=$(curl -s -m 15 $INT/int/health)
has "$r" '"status":"ok"' && ok "publik $INT/int/health" || bad "publik health" "$r"
echo "   mock aktif: $r"

echo "== C. Keamanan"
code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' $INT/int/quiz-cards)
[ "$code" = "401" ] && ok "quiz-cards tanpa token = 401" || bad "quiz-cards tanpa token" "dapat $code"
code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer salah" $INT/int/reading)
[ "$code" = "401" ] && ok "reading token salah = 401" || bad "reading token salah" "dapat $code"

echo "== D. Fitur dengan token login"
TOKEN=$(curl -s -m 15 -X POST $CORE/auth/login -H "Content-Type: application/json" \
  -d '{"email":"demo.parent@aiko.test","password":"Demo12345!"}' | sed 's/.*"token":"\([^"]*\)".*/\1/')
[ ${#TOKEN} -gt 40 ] && ok "login demo dapat token" || bad "login demo" "token kosong"

q=$(curl -s -m 20 -H "Authorization: Bearer $TOKEN" $INT/int/quiz-cards)
has "$q" '"partial":false' && ok "quiz-cards partial:false" || bad "quiz-cards partial" "$q"
has "$q" '"source":"mock"' && bad "quiz-cards masih mock" "set MOCK_CEKJAJAN=false" || ok "quiz-cards bukan mock"
has "$q" '"source":"live"\|"source":"cache"' && ok "quiz-cards sumber live/cache" || bad "quiz-cards sumber" "$q"
has "$q" '"answer":"Air mineral"' && ok "jawaban benar = Air mineral" || bad "jawaban kuis" "$q"

r=$(curl -s -m 20 -H "Authorization: Bearer $TOKEN" "$INT/int/reading?topic=gizi&limit=3")
has "$r" '"partial":false' && ok "reading partial:false" || bad "reading partial" "$r"
has "$r" '"title"' && ok "reading ada artikel" || bad "reading artikel" "$r"
n=$(echo "$r" | grep -o '"title"' | wc -l)
[ "$n" -le 3 ] && ok "limit=3 dipatuhi ($n artikel)" || bad "limit" "$n artikel"

echo "== E. Log bukti integrasi"
l=$(docker compose logs --tail=60 aiko-int 2>/dev/null)
has "$l" '"partner":"cekjajan","source":"live"' && ok "log cekjajan live" || bad "log cekjajan live" "belum ada baris live (cek mock / cache)"
has "$l" '"partner":"jejaktumbuh","source":"live"' && ok "log jejaktumbuh live" || echo "INFO  log jejaktumbuh live belum ada di 60 baris terakhir (mungkin sedang cache)"

echo "== F. Repo bersih"
[ -f .env ] && git check-ignore -q .env && ok ".env di-ignore git" || bad ".env" "tidak di-ignore"
git ls-files | grep -q '^\.env$' && bad ".env ter-track" "git rm --cached .env" || ok ".env tidak ter-track"
git log -p 2>/dev/null | grep -iE "TUNNEL_TOKEN=[A-Za-z0-9]|eyJ[A-Za-z0-9]{20}" >/dev/null && bad "rahasia di riwayat git" "periksa git log -p" || ok "tidak ada token di riwayat git"
git remote -v | grep -q github && ok "remote GitHub ada" || bad "remote" "belum ada origin"
[ -z "$(git status --porcelain)" ] && ok "tidak ada perubahan belum di-commit" || bad "git status" "$(git status --porcelain | tr '\n' ' ')"
[ -z "$(git log origin/main..HEAD 2>/dev/null)" ] && ok "semua commit sudah di-push" || bad "push" "ada commit belum di-push"

echo; echo "HASIL: $P lulus, $F gagal"
