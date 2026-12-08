#!/bin/sh
UA="TugasBesar-TST/1.0 (kelompok-aiko)"
CJ="https://mandabita.stei.site/api"
JT="https://jejaktumbuh.stei.fun/api"
t() {
  printf '== %s\n' "$1"
  curl -s -m 15 -A "$UA" -o /tmp/out.txt -w 'HTTP %{http_code}  %{time_total}s\n' "$2"
  head -c "${3:-300}" /tmp/out.txt; echo; echo
}
t "CekJajan health"                  "$CJ/health"
t "CekJajan teh manis (ml)"          "$CJ/assessments/quick?takaran_saji=250&satuan_takaran=ml&gula_g=20&natrium_mg=20&lemak_g=0" 200
t "CekJajan air mineral (gula 0)"    "$CJ/assessments/quick?takaran_saji=250&satuan_takaran=ml&gula_g=0&natrium_mg=5&lemak_g=0" 200
t "CekJajan susu cokelat (ml)"       "$CJ/assessments/quick?takaran_saji=200&satuan_takaran=ml&gula_g=15&natrium_mg=90&lemak_g=3" 200
t "CekJajan cadangan (satuan g)"     "$CJ/assessments/quick?takaran_saji=250&satuan_takaran=g&gula_g=20&natrium_mg=20&lemak_g=0" 200
t "JejakTumbuh articles"             "$JT/articles" 800
t "JejakTumbuh facilities"           "$JT/facilities" 300
