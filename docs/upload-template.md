# Format berkas unggahan

Templat Excel tersedia di halaman **Unggah Data** (`GET /api/uploads/template`). Berisi sheet data kosong, petunjuk tiap
kolom, dan daftar kode 514 kabupaten/kota. Contoh isi dalam bentuk CSV ada di [`template.csv`](template.csv).

## Berkas yang diterima

- **Excel `.xlsx`** dan **CSV** (pemisah koma, titik koma, atau tab), maksimal 10 MB. Jenis berkas ditentukan dari isinya.
- **`.xls` lama ditolak** dengan petunjuk untuk menyimpannya ulang sebagai `.xlsx`. Berkas berkata sandi juga ditolak.
- Batas isi: 35.000 angka per berkas (setahun untuk 514 kabupaten/kota dengan lima jenis adalah 30.840), 40.000 baris dan 400 kolom per lembar, 650.000 sel per berkas, dan 150 MB setelah dibuka dari kompresinya. Pisahkan berkas yang lebih besar, misalnya per tahun.
- Tabel boleh didahului judul dan logo. Baris total, subtotal, nomor kolom, judul yang berulang, catatan kaki, dan kolom tanda
  tangan dilewati.
- Baris "Provinsi …" berlaku sebagai provinsi untuk baris-baris di bawahnya, dan baris berisi nama jenis ("A. PKB") sebagai
  jenisnya, juga bila halaman berikutnya mengulang judul kolom. Angka di baris itu dianggap jumlah dan dicocokkan. Jenis di
  bawah setiap wilayah ("Kudus", lalu "PKB", lalu "BBNKB") ditolak; tulis wilayahnya pada setiap baris.
- Kop surat, dasar hukum, "Catatan: …", "Sumber: …", dan "Halaman …" tidak menentukan jenis, periode, atau target.
- **Semua lembar yang terlihat** dan memuat tabel dibaca, misalnya satu lembar per jenis. Satu lembar boleh memuat beberapa
  tabel; judul tepat di atas setiap tabel yang berlaku untuknya. Lembar, baris, dan kolom tersembunyi dilewati, dan disebutkan
  bila berisi nominal. Pada hasil ekspor Petakeu, lembar "Data Impor" yang dibaca beserta lembar yang Anda tambahkan sendiri.
- **Satuan** seperti "dalam jutaan rupiah", "(Rp.000)", atau "(Rp M)" membuat nominal dikalikan, disertai peringatan. Satuan di
  judul kolom hanya berlaku untuk kolom itu.
- **Lembar rekap** yang setiap angkanya sama dengan lembar lain atau jumlahnya, misalnya "REKAP" di samping satu lembar per
  jenis, diabaikan dengan satu peringatan. Lembar lain dengan angka yang sama tidak: dua tahap setoran bisa sama besar. Barisnya masih dapat diikutkan lagi.
- **Akun dengan cakupan wilayah**: baris tentang wilayah lain diabaikan dengan satu peringatan. Berkas se-provinsi dapat dipakai
  apa adanya oleh setiap kabupaten/kota.
- **Setiap angka diimpor atau disebutkan.** Kolom, baris, atau lembar berisi angka yang tidak dikenali muncul dalam peringatan.
  Yang dilewati tanpa peringatan hanya nomor urut, persentase, selisih, kenaikan, jumlah, rata-rata, dan angka "bulan lalu" atau "s.d. bulan ini" di
  samping kolom bulan ini.
- **Baris jumlah dan subtotal di berkas dicocokkan** dengan baris yang dibaca. Bila berbeda, ada peringatan berisi kedua angka.

## Kolom

| Kolom | Wajib | Isi |
| --- | --- | --- |
| `kode_bps` | salah satu | Kode BPS (`3319`). Kode Kemendagri ditulis dengan titik (`33.19`). Kode lama Papua sebelum 2022 tetap dikenali. |
| `nama_wilayah` | salah satu | Nama kabupaten/kota, dengan atau tanpa "Kab."/"Kota". Alias dikenali. |
| `periode` | ya, kecuali disebut di judul | `2026-01`, `01/2026`, `Januari 2026`, `Jan-26`, atau sel tanggal. Boleh dipisah menjadi kolom `Bulan` dan `Tahun`. |
| `nominal` | ya | Setoran bruto. `1.500.000,50`, `Rp 1.500.000,-`, dan sel angka dikenali. |
| `jenis` | tidak | Setoran (bawaan), PBB-P2, BPHTB, PKB, BBNKB |
| `bagi_hasil`, `netto` | tidak | Dihitung dari aturan bagi hasil yang berlaku bila kosong |
| `target` | tidak | Target bruto wilayah untuk bulan dan jenis tersebut |
| `sumber` | tidak | Asal data. Bila kosong, sumbernya "Setoran". Huruf besar dan kecil dianggap sama. |

## Bentuk lain

- **Satu kolom per bulan.** Tahunnya diambil dari judul kolom (`Jan 2026`), kolom `Tahun`, atau judul di atas tabel
  (`Tahun 2026`). Tahun pada nomor peraturan dan tanggal cetak tidak dihitung.
- **Judul sampai tiga baris**, misalnya "Tahun 2026" di atas "Februari" di atas "Target" dan "Realisasi". Baris "(Rp) (Rp) (%)"
  dan nomor kolom di bawahnya dikenali.
- **Dua tahun berdampingan** ("Realisasi 2025", "Realisasi 2026"): masing-masing disimpan pada tahunnya.
- **Satu kolom per jenis** (`PKB`, `BPHTB`, …), bila tidak ada kolom nominal lain.
- **Satu berkas atau lembar per bulan** tanpa kolom periode, bila judulnya menyebut satu bulan ("Bulan Januari 2026").
- **Tabel target**: bila judul atau nama lembar menyebut target atau "rencana penerimaan" tanpa realisasi, angkanya disimpan
  sebagai target, disertai peringatan. Target dan realisasi boleh berada di lembar atau tabel terpisah dalam satu berkas.
- **Target setahun** tidak diimpor, karena target disimpan per bulan: kolom target di samping kolom per bulan atau "s.d. bulan
  ini", "Target 2026" di samping "Realisasi", serta "Anggaran", "APBD", dan "Pagu". Ada peringatan yang menyebutkannya.

Berkas ditolak bila maknanya tidak pasti: bulan yang sama muncul dua kali, kolom angka tanpa judul, tahun tidak jelas
(`2025/26`, Oktober sampai Maret tanpa tahun), satuan yang bertentangan, judul "target dan realisasi" tanpa keterangan per
kolom, dua kolom realisasi yang sama-sama terisi, pajak provinsi di samping opsennya, atau angka yang hanya ada secara kumulatif atau per triwulan.

**Kosong dan nol berbeda.** Sel kosong atau "-" berarti belum lapor. `0` dan "nihil" berarti sudah lapor dengan nilai nol.

## Pemeriksaan

| Temuan | Akibat |
| --- | --- |
| Provinsi, wilayah, jenis, atau periode tidak dikenali; kode dan nama menunjuk wilayah berbeda; wilayah di luar provinsinya | Harus diperbaiki |
| Nominal bukan angka, negatif, atau bagian provinsi melebihi bruto | Harus diperbaiki |
| Baris ganda dalam satu berkas (wilayah, bulan, jenis, dan sumber sama) | Perbaiki atau abaikan salah satunya |
| Nominal di sel gabungan yang mencakup beberapa wilayah atau bulan, rumus tanpa hasil, atau baris CSV yang terpotong oleh koma | Harus diisi atau diperbaiki |
| Target berbeda untuk wilayah, bulan, dan jenis yang sama dalam satu berkas | Samakan atau kosongkan salah satunya |
| Periode terkunci | Tidak dapat disimpan |
| Nominal kosong | Peringatan; tidak disimpan |
| Bagian provinsi atau netto berbeda dari perhitungan (toleransi 0,01%, minimal Rp 1) | Peringatan; nilai dari berkas dipakai bila disetujui |
| Data yang sama sudah ada dengan nilai lain | Peringatan; ditimpa bila disetujui. Publik melihat angka lama sampai perubahannya dipublikasikan |
| Target tersimpan berbeda | Peringatan; diganti bila disetujui |
| Hanya ada kode, tanpa nama wilayah | Peringatan; kode BPS dan Kemendagri yang sama dapat berarti wilayah berbeda |
| Nominal seperti `1,234` dalam berkas bersatuan jutaan atau miliaran, yang dapat dibaca dengan dua cara | Harus ditulis lengkap |
| Baris tanpa jenis di samping baris per jenis untuk wilayah dan bulan yang sama | Harus diberi jenis atau diabaikan, karena tampak sebagai jumlahnya |
| Data tanpa jenis tersimpan bersama data per jenis | Peringatan; nilainya dijumlahkan |
| Bulan hanya disebut oleh nama lembar, judul dan nama lembar menyebut bulan, tahun, atau jenis yang berbeda, atau judul menyebut tunggakan atau denda | Peringatan |
| Judul menyebut pajak yang belum menjadi jenis tersendiri (misalnya PBB-KB atau Pajak Rokok) | Peringatan; disimpan sebagai Setoran bila disetujui |
| Jumlah di berkas berbeda dari baris yang dibaca | Peringatan dengan kedua angka |
| Judul menyebut "s.d. …" tanpa bulan awal, atau angka semua wilayah tidak pernah turun dari bulan ke bulan | Peringatan; pastikan bukan angka kumulatif |
| Semua nominal, atau semua target, di bawah Rp 1 juta | Peringatan; mungkin satuannya belum disebut |
| Sudah ada data dari sumber lain | Peringatan; nilainya dijumlahkan |
| Periode di masa depan | Peringatan |

Baris yang sama persis dengan data tersimpan tidak ditulis ulang, sehingga hasil ekspor Petakeu dapat diunggah kembali
tanpa mengubah apa pun. Saat konfirmasi, seluruh berkas diperiksa lagi terhadap data terbaru.
