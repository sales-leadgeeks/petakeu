/** Words that need an explanation: beside the figures (`Term`) and on the help page. */
export const GLOSSARY = {
  bruto: ["Setoran bruto", "Seluruh setoran yang dilaporkan kabupaten/kota, sebelum bagian provinsi dikurangkan."],
  "bagi-hasil": ["Bagian provinsi", "Bagian dari setoran bruto yang menjadi hak provinsi. Tarifnya mengikuti aturan bagi hasil yang berlaku pada bulan itu, menurut jenis penerimaan dan wilayah."],
  netto: ["Setoran bersih (netto)", "Setoran bruto dikurangi bagian provinsi."],
  target: ["Target", "Setoran bruto yang direncanakan untuk satu wilayah, bulan, dan jenis penerimaan."],
  capaian: ["Capaian target", "Setoran bruto dibagi target. Hanya bulan dan jenis yang memiliki target yang dihitung, jadi setoran tanpa target tidak menaikkannya."],
  "belum-lapor": ["Belum lapor", "Belum ada laporan untuk bulan itu. Berbeda dari Rp 0, yaitu laporan bahwa memang tidak ada setoran. Yang belum lapor tidak dihitung sebagai nol dan tidak diperingkat."],
  publikasi: ["Dipublikasikan", "Data sudah disetujui dan boleh dilihat umum. Sebelum itu data hanya tampil bagi pengguna yang masuk, dengan tanda \"Belum dipublikasikan\"."],
  kelengkapan: ["Kelengkapan laporan", "Bagian dari laporan yang diharapkan yang sudah masuk. Diharapkan satu laporan untuk setiap kabupaten/kota setiap bulan."],
  yoy: ["YoY, MoM, QoQ", "Perubahan terhadap bulan yang sama tahun lalu (YoY), bulan sebelumnya (MoM), atau bagian yang sama dari kuartal sebelumnya (QoQ). Persentase hanya tampil bila wilayah dan bulan yang melapor sama di kedua sisi."],
  anomali: ["Nilai tidak biasa", "Setoran yang jauh dari kebiasaan wilayah itu dalam 12 bulan sebelumnya. Ini alasan untuk memeriksa, bukan bukti kesalahan. Wilayah dengan riwayat kurang dari enam bulan tidak dinilai."],
  proyeksi: ["Proyeksi akhir tahun", "Perkiraan setoran setahun: setoran sampai sekarang dibagi dengan bagian setahun yang biasanya sudah masuk pada bulan ini. Kisaran dan rata-rata melesetnya berasal dari tahun-tahun sebelumnya."],
  irf: ["Indeks Risiko Fiskal (IRF)", "Angka 0 sampai 80 tentang bulan ini. Melaporkan Rp 0 menambah 60; turun lebih dari separuh dari rata-rata enam bulan sebelumnya 40; turun lebih dari seperlima 20; riwayat kurang dari dua bulan 20. Mulai 50 berstatus Merah, mulai 25 Oranye."],
  liga: ["RankFin Liga", "Peringkat menurut setoran bruto tiga bulan terakhir. Wilayah terbesar mendapat skor 1.000, yang lain sebanding dengannya. Sepersepuluh teratas Emas, dua persepuluh berikutnya Perak."],
  kuantil: ["Kuantil dan Jenks", "Dua cara membagi wilayah ke dalam lima warna. Kuantil: setiap warna berisi jumlah wilayah yang sama. Jenks: batasnya jatuh di celah terbesar antara angka, sehingga wilayah dengan angka berdekatan sewarna."],
  "kunci-periode": ["Kunci periode", "Bulan yang terkunci menolak unggahan dan perubahan target, supaya angka yang sudah dipakai resmi tidak berubah."],
  jenis: ["Jenis penerimaan", "Setoran (umum), PBB-P2 (pajak bumi dan bangunan), BPHTB (bea perolehan hak atas tanah dan bangunan), PKB (pajak kendaraan bermotor), dan BBNKB (bea balik nama kendaraan bermotor)."],
  opsen: ["Opsen", "Pungutan tambahan kabupaten/kota atas pajak provinsi, misalnya opsen PKB dan opsen BBNKB. Dalam berkas unggahan, opsen dicatat pada jenis PKB atau BBNKB."]
} as const satisfies Record<string, readonly [term: string, text: string]>;

export type GlossaryId = keyof typeof GLOSSARY;
