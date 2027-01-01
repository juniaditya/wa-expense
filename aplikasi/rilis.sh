#!/usr/bin/env bash
# Membuat rilis aplikasi Android: uji buka, bangun, tanda tangani, periksa, lalu simpan di folder versinya.
#   WA_EXPENSE_KUNCI=/folder/kunci ANDROID_HOME=/folder/sdk aplikasi/rilis.sh 1.0.1
set -euo pipefail
akar=$(cd "$(dirname "$0")/.." && pwd)
proyek=$akar/aplikasi/android
versi=${1:-}
[[ $versi =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Tulis versinya, misalnya: aplikasi/rilis.sh 1.0.1"; exit 1; }
[[ -f ${WA_EXPENSE_KUNCI:-}/kunci.properties ]] || { echo "Kunci tidak ada. Isi WA_EXPENSE_KUNCI dengan folder kunci yang lama; kunci baru membuat HP menolak pembaruan."; exit 1; }
tujuan=$akar/dashboard/public/aplikasi/v$versi
berkas=WA-Expense-v$versi.apk
[[ ! -e $tujuan ]] || { echo "v$versi sudah pernah dirilis. Pakai nomor baru."; exit 1; }
grep -q "^## v$versi " "$akar/aplikasi/CATATAN-VERSI.md" || { echo "Tulis dulu bagian \"## v$versi · tanggal\" di aplikasi/CATATAN-VERSI.md."; exit 1; }

lama=$(sed -n 's/^nama=//p' "$proyek/versi.properties")
kode=$(sed -n 's/^kode=//p' "$proyek/versi.properties")
if [[ $versi != "$lama" ]]; then
  [[ $(printf '%s\n%s\n' "$lama" "$versi" | sort -V | tail -1) == "$versi" ]] || { echo "v$versi lebih lama daripada v$lama."; exit 1; }
  kode=$((kode + 1))
  sed -i "s/^nama=.*/nama=$versi/; s/^kode=.*/kode=$kode/" "$proyek/versi.properties"
fi

"${GRADLE:-$proyek/gradlew}" -p "$proyek" --no-daemon -q clean testReleaseUnitTest assembleRelease
hasil=$proyek/app/build/outputs/apk/release/app-release.apk

alat=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
sidik=$("$alat/apksigner" verify --print-certs "$hasil" 2>/dev/null | sed -n 's/.*certificate SHA-256 digest: //p' | head -1)
terdaftar=$(grep -oE '([0-9A-F]{2}:){31}[0-9A-F]{2}' "$akar/dashboard/public/.well-known/assetlinks.json" | tr -d : | tr A-F a-f)
[[ -n $sidik && $sidik == "$terdaftar" ]] || { echo "Tanda tangan tidak cocok dengan website: $sidik"; exit 1; }
isi=$("$alat/aapt2" dump badging "$hasil" 2>/dev/null)
[[ $isi == *"name='id.waexpense.app' versionCode='$kode' versionName='$versi'"* ]] || { echo "Isi versi APK tidak cocok."; exit 1; }

mkdir -p "$tujuan"
cp "$hasil" "$tujuan/$berkas"
(cd "$tujuan" && sha256sum "$berkas" > "$berkas.sha256")
printf '{ "version": "%s", "file": "/aplikasi/v%s/%s", "bytes": %s, "date": "%s" }\n' \
  "$versi" "$versi" "$berkas" "$(stat -c %s "$tujuan/$berkas")" "$(date +%F)" > "$akar/dashboard/lib/app-release.json"
echo "Selesai: dashboard/public/aplikasi/v$versi/$berkas (kode $kode)"
