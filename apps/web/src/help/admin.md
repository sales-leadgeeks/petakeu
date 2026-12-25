## Memulai

1. Aktifkan `Autentikasi dua langkah` untuk akun Anda di [Profil & keamanan](/profile), dan simpan kode pemulihannya.
2. Periksa [Aturan Bagi Hasil](/admin/fiscal-rules). Tarif nasional bawaan adalah 15%.
3. Undang rekan di [Pengguna](/admin/users) dan tentukan peran serta wilayah kerjanya.
4. Isi [Target Pendapatan](/admin/targets), atau sertakan kolom `target` dalam berkas unggahan.

## Pengguna

Pilih `Undang pengguna`, lalu perannya. **Pengamat** melihat semua angka. **Operator** juga mengunggah dan mengoreksi data. **Admin** mengatur semuanya.

Lewat `Kelola` Anda mengubah peran, membatasi wilayah kerja, mengatur ulang autentikasi dua langkah, atau menonaktifkan akun. Akun yang dinonaktifkan langsung keluar dari semua perangkat.

## Persetujuan dan publikasi

Di [Persetujuan](/admin/approvals) setiap unggahan melewati tiga tahap: diajukan, disetujui, dan diterbitkan. Pilih `Tinjau` untuk menyetujui dan `Publikasikan` untuk menampilkannya kepada umum. Koreksi yang belum diterbitkan tidak mengubah angka yang dilihat umum. Berkas yang Anda unggah atau simpan sendiri disetujui oleh admin lain, bila ada.

`Kunci periode` menutup satu bulan untuk unggahan dan perubahan target. Laporan tentang bulan itu tetap dapat dibuat.

## Bagi hasil

Aturan yang paling khusus menang: kabupaten/kota sebelum provinsi, provinsi sebelum nasional. `Lihat dampak` menunjukkan selisihnya sebelum disimpan. Aturan baru berlaku untuk bulan-bulan dalam masa berlakunya, dan aturan lama tidak dihapus tetapi diakhiri.

## Templat laporan

Di [Penyusun Laporan](/admin/report-builder) Anda menentukan bagian, urutan, kop surat, logo, dan tanda tangan. Pratinjaunya memakai angka bulan terakhir. Operator dan admin memilih templat saat membuat laporan atau jadwal.

## Sistem lain

Di [Integrasi](/admin/integrations) Anda membuat **kunci API** untuk sistem yang membaca angka Petakeu, misalnya dasbor instansi lain. Kunci hanya membuka angka yang sudah dipublikasikan, untuk wilayah yang Anda pilih, sampai masa berlakunya habis. Kunci hanya tampil sekali. Dua minggu sebelum berakhir, admin mendapat pemberitahuan.

**Webhook** memanggil alamat sistem lain begitu angka baru dipublikasikan. Tekan `Uji` untuk memastikan alamatnya menjawab. Panggilan yang gagal diulang selama sekitar satu hari, lalu muncul di [Pekerjaan Gagal](/admin/failed-work).

## Nama wilayah

[Alias Wilayah](/admin/region-aliases) memuat penulisan nama yang diingat saat impor, misalnya "Kodya Bandung". Alias yang salah dapat diubah atau dinonaktifkan.

## Bila ada yang tidak beres

- [Pekerjaan Gagal](/admin/failed-work) mendaftar unggahan, laporan, surel, dan webhook yang gagal karena sistem, beserta sebabnya. Perbaiki sebabnya, lalu pilih `Coba lagi`.
- [Jejak Audit](/admin/audit) menjawab siapa melakukan apa dan kapan. Isinya tidak dapat diubah atau dihapus.
- **Kesehatan sistem** di bilah samping menunjukkan apakah basis data, antrean, dan penyimpanan tersambung.
