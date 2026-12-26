# Petakeu

![TypeScript](https://img.shields.io/badge/typescript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white) ![Node.js](https://img.shields.io/badge/node.js-6DA55F?style=for-the-badge&logo=node.js&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/postgresql-4169e1?style=for-the-badge&logo=postgresql&logoColor=white) ![Redis](https://img.shields.io/badge/redis-%23DD0031.svg?style=for-the-badge&logo=redis&logoColor=white) ![Turborepo](https://img.shields.io/badge/Turborepo-%23EF4444.svg?style=for-the-badge&logo=turborepo&logoColor=white)

Petakeu memantau pendapatan daerah di Indonesia: impor berkas Excel yang diperiksa, persetujuan sebelum terbit, peta dan analisis, serta laporan PDF dan Excel.

[![Halaman peta terbuka: kartu mendarat, total menghitung naik, pin tiba, lalu penunjuk menjelajahi peta dan legenda](docs/screenshots/motion-preview.webp)](docs/screenshots/motion.mp4)

Klik gambar untuk [video lengkapnya](docs/screenshots/motion.mp4) (30 detik, 60 fps): kartu mendarat, total menghitung sambil tabungnya terisi, cahaya melintas, dan pin tiba. Setelah itu gerak hanya menjawab Anda. Bila perangkat Anda meminta gerak dikurangi, semuanya langsung di tempatnya.

---

## Tampilan

Semua angka di gambar dan video ini adalah data contoh, bukan penerimaan yang sebenarnya. Peta dasar OpenStreetMap tidak ikut tergambar.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/map-dark.webp">
  <img src="docs/screenshots/map-light.webp" alt="Halaman peta: total realisasi bruto Rp 5,9 T, 497 dari 514 wilayah melapor, dan peta kabupaten/kota menurut kelas realisasi">
</picture>

| | |
| --- | --- |
| ![Peta kabupaten/kota di Jawa Tengah dengan legenda dan rincian Kabupaten Sukoharjo](docs/screenshots/map-province.webp) | ![Setoran kumulatif terhadap target, dan target serta realisasi per wilayah](docs/screenshots/analytics.webp) |
| **Dari Indonesia ke satu provinsi**, sampai rincian satu kabupaten/kota | **Analisis**: capaian terhadap target, tren, peringkat, dan laporan yang belum masuk |
| ![Baris dengan nama wilayah salah ketik, "Kota Semarng", ditandai sebagai tidak ditemukan](docs/screenshots/import-check.webp) | ![Penyusun templat laporan dengan pratinjau ringkasan, peta, dan peringkat](docs/screenshots/report-builder.webp) |
| **Impor yang diperiksa**: salah ketik ditemukan sebelum ada yang tersimpan | **Laporan** PDF dan Excel dengan templat sendiri |

![Tiga layar ponsel: total, peta dengan legenda, dan tema gelap](docs/screenshots/phone.webp)

---

## Mencoba dengan Docker

Butuh Docker dengan Compose saja:

```bash
docker compose -f docker-compose.dev.yml up --build
```

```bash
docker compose -f docker-compose.dev.yml exec api pnpm --filter @petakeu/server demo-data
```

Perintah kedua mengisi angka contoh; itu opsional dan hanya berjalan di basis data kosong. Aplikasi ada di <http://localhost:5173>, API di
<http://localhost:4000>. Semua orang menjadi admin di sini (`AUTH_DISABLED=true`); karena itu alamat tersebut hanya terbuka di komputer Anda sendiri.
Perubahan pada kode langsung terlihat; setelah dependensi berubah, tambahkan `-V` pada perintah pertama.

Untuk memasangnya di server, ikuti [panduan pemasangan](docs/deployment-guide.md).

---

## Pengembangan lokal

Butuh Node.js 24 atau 26 (CI memakai keduanya), pnpm 12 (`npm install --global pnpm@12`), dan Docker untuk basis data, Redis, dan penyimpanan.

1. **Jalankan layanan pendukung**:
   ```bash
   docker compose -f docker-compose.dev.yml up -d postgres redis minio
   ```
2. **Pasang dependensi**:
   ```bash
   pnpm install
   ```
3. **Salin berkas pengaturan**:
   ```bash
   cp apps/server/.env.example apps/server/.env
   ```
   ```bash
   cp apps/web/.env.example apps/web/.env
   ```
4. **Jalankan aplikasi**. Server menyiapkan tabel dan data wilayah sendiri; web ada di <http://localhost:5173>:
   ```bash
   pnpm dev
   ```
5. **Isi angka contoh** (opsional, setengah menit, hanya di basis data kosong):
   ```bash
   pnpm --filter @petakeu/server demo-data
   ```

Tanpa server, web dapat berjalan dengan [data tiruan](docs/MSW-DEVELOPMENT.md).

---

## Perintah

| Perintah | Kegunaan |
| --- | --- |
| `pnpm dev`, `pnpm dev:web`, `pnpm dev:server` | Menjalankan semuanya, web saja, atau server saja |
| `pnpm lint`, `pnpm typecheck`, `pnpm test` | Pemeriksaan sebelum setiap commit |
| `pnpm build` | Membangun untuk produksi |
| `pnpm test:integration` | Uji server dengan PostgreSQL, Redis, dan penyimpanan asli (Docker) |
| `pnpm test:e2e`, `pnpm test:fullstack` | Uji di browser, dengan data tiruan dan dengan server asli |

Uji lainnya, juga untuk cadangan, pemasangan, dan kecepatan, ada di [Testing](docs/testing-strategy.md).

---

## Struktur

| Direktori | Isi |
| --- | --- |
| `apps/web` | Aplikasi web (React, Vite, Leaflet) |
| `apps/server` | API dan pekerja latar belakang (Express, BullMQ), migrasi basis data |
| `docker`, `scripts`, `monitoring` | Image, pemasangan, cadangan, dan pemantauan |
| `docs` | Dokumentasi, dalam bahasa Inggris. Panduan pengguna ada di aplikasi, halaman "Bantuan" |

Cara kerjanya dijelaskan di [Architecture](docs/ARCHITECTURE.md), termasuk daftar alamat API. Sistem lain membaca angka yang sudah terbit melalui [Integration API](docs/integration-api.md).

---

## Masuk dan peran

Pengunjung tanpa akun hanya melihat peta angka yang sudah terbit, tanpa nilai rupiah. Selain itu perlu masuk; perannya `viewer` → `operator` →
`admin`. Admin pertama dibuat dengan perintah:

```bash
pnpm --filter @petakeu/server create-admin --email nama@instansi.go.id --name "Nama Lengkap"
```

Tambahkan `--reset-two-factor` bila admin kehilangan aplikasi autentikator dan kode pemulihannya. Selanjutnya, undang pengguna lain di
`/admin/users`. Lihat [Security](docs/security.md).

---

## Dokumentasi

- [PRD](docs/PRD.md): kebutuhan yang mendasari Petakeu
- [Architecture](docs/ARCHITECTURE.md), [Database schema](docs/database-schema.md), [Data model](docs/data-model.md), dan [ADRs](docs/adr/README.md)
- [Environment variables](docs/environment-variables.md): semua pengaturan
- [Deployment guide](docs/deployment-guide.md), [Upgrading](docs/upgrading.md), dan [Runbooks](docs/runbooks/README.md): menjalankannya
- [Security](docs/security.md), [Single sign-on](docs/single-sign-on.md), dan [Performance](docs/performance.md)
- [Upload template](docs/upload-template.md): berkas Excel dan CSV yang dapat dibaca
- [Design](docs/DESIGN.md) dan [UI design system](docs/UI-DESIGN-SYSTEM.md)
- [Changelog](docs/CHANGELOG.md) dan [Roadmap](docs/ROADMAP.md)

---

## Berkontribusi

- **Basis data**: setiap perubahan skema adalah berkas baru di `apps/server/migrations/`, dengan nomor berikutnya. Berkas yang sudah terbit tidak
  pernah diubah. Server menjalankannya sendiri saat mulai dan mencatatnya di tabel `_migrations`.
- **Pemeriksaan**: `pnpm lint`, `pnpm typecheck`, dan `pnpm test` sebelum setiap commit; [Testing](docs/testing-strategy.md) menjelaskan tempat uji baru.
- **Commit**: Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`) dengan subjek singkat.
- **Nominal**: `NULL` berarti belum lapor dan `0` berarti nol yang dilaporkan, di mana pun. Jumlah dihitung di SQL, bukan dengan bilangan pecahan JavaScript.
