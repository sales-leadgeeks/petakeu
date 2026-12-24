# Format berkas unggahan

Templat Excel tersedia di halaman **Unggah Data** (`GET /api/uploads/template`). Berisi sheet data kosong, petunjuk tiap
kolom, dan daftar kode 514 kabupaten/kota. Contoh isi dalam bentuk CSV ada di [`template.csv`](template.csv).

## Berkas yang diterima

- **Excel `.xlsx`** dan **CSV** (pemisah koma, titik koma, atau tab), maksimal 10 MB. Jenis berkas ditentukan dari isinya.
- **`.xls` lama ditolak** dengan petunjuk untuk menyimpannya ulang sebagai `.xlsx`.
- Tabel boleh didahului judul dan logo. Baris total, subtotal, nomor kolom, judul yang berulang, dan catatan kaki dilewati.
- Baris "Provinsi …" berlaku sebagai provinsi untuk baris-baris di bawahnya.
- **Semua lembar yang terlihat** dan memuat tabel dibaca, misalnya satu lembar per jenis. Lembar tersembunyi dilewati. Pada
  hasil ekspor Petakeu hanya lembar "Data Impor" yang dibaca.
- **Satuan** seperti "dalam jutaan rupiah" pada judul atau kolom membuat nominal dikalikan, disertai peringatan.

## Kolom

| Kolom | Wajib | Isi |
| --- | --- | --- |
| `kode_bps` | salah satu | Kode BPS (`3319`). Kode Kemendagri ditulis dengan titik (`33.19`). Kode lama Papua sebelum 2022 tetap dikenali. |
| `nama_wilayah` | salah satu | Nama kabupaten/kota, dengan atau tanpa "Kab."/"Kota". Alias dikenali. |
| `periode` | ya | `2026-01`, `01/2026`, `Januari 2026`, `Jan-26`, atau sel tanggal |
| `nominal` | ya | Setoran bruto. `1.500.000,50`, `Rp 1.500.000,-`, dan sel angka dikenali. |
| `jenis` | tidak | Setoran (bawaan), PBB-P2, BPHTB, PKB, BBNKB |
| `bagi_hasil`, `netto` | tidak | Dihitung dari aturan bagi hasil yang berlaku bila kosong |
| `target` | tidak | Target bruto wilayah untuk bulan dan jenis tersebut |
| `sumber` | ya, bila kolomnya ada | Asal data. Tanpa kolom ini, sumbernya "Setoran". |

Bentuk lebar juga diterima: satu baris per wilayah dan satu kolom per bulan. Tahunnya harus ada pada judul kolom
(`Jan 2026`) atau di atas tabel (`Tahun 2026`). Kolom target, bagi hasil, dan netto diabaikan pada bentuk ini. Satu kolom
untuk setiap jenis (`PKB`, `BPHTB`, …) juga diterima bila ada kolom periode dan tidak ada kolom nominal lain.

Berkas ditolak bila judulnya dapat dibaca dengan dua cara: bulan yang sama muncul dua kali (misalnya target di samping
realisasi), tahun tidak pasti (`2025/26`, Oktober sampai Maret tanpa tahun), atau satuan yang saling bertentangan.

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
| Jenis diambil dari judul atau nama lembar | Peringatan |
| Sudah ada data dari sumber lain | Peringatan; nilainya dijumlahkan |
| Periode di masa depan | Peringatan |

Baris yang sama persis dengan data tersimpan tidak ditulis ulang, sehingga hasil ekspor Petakeu dapat diunggah kembali
tanpa mengubah apa pun. Saat konfirmasi, seluruh berkas diperiksa lagi terhadap data terbaru.
