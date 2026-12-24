import { Cpu, Database, Globe2, ShieldCheck, Layers, Sparkles, CheckCircle2 } from "lucide-react";

export function AboutPage() {
  const techStack = [
    { title: "Antarmuka Web", detail: "React 19 + Vite + Leaflet GeoJSON + Recharts", icon: Globe2 },
    { title: "Basis Data Geospasial", detail: "PostgreSQL / PostGIS (indeks spasial, ST_AsGeoJSON)", icon: Database },
    { title: "Lapisan API", detail: "Node.js + Express + validasi skema Zod", icon: Cpu },
    { title: "Tembolok Data", detail: "Tembolok Redis & agregasi materialized view", icon: Layers }
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      {/* Hero Presentation Card */}
      <section className="rounded-[24px] border border-slate-100 bg-white p-7 shadow-xs transition hover:shadow-md">
        <div className="flex items-center gap-3.5 mb-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-xs">
            <Sparkles className="h-6 w-6" />
          </div>
          <div>
            <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-700 font-['Outfit']">Platform Internal</span>
            <h2 className="text-2xl font-bold text-slate-900 font-['Outfit']">Petakeu — Intelijen Pendapatan Daerah</h2>
          </div>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Petakeu adalah platform internal tingkat eksekutif untuk memantau, memvisualisasikan, dan menganalisis realisasi
          pendapatan daerah seluruh Indonesia melalui peta interaktif choropleth, validasi berkas Excel otomatis, dan
          perhitungan bagian provinsi dari data unggahan terkonfirmasi.
        </p>

        {/* Architecture Grid */}
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {techStack.map((tech) => {
            const Icon = tech.icon;
            return (
              <div
                key={tech.title}
                className="flex items-start gap-4 rounded-2xl border border-slate-200/80 bg-slate-50/60 p-5 transition hover:border-emerald-300 hover:bg-slate-50"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <Icon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-800 font-['Outfit']">{tech.title}</h3>
                  <p className="mt-1 text-sm font-bold text-slate-900">{tech.detail}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Value Pillars */}
      <div className="grid gap-5 md:grid-cols-2">
        <div className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs transition hover:shadow-md">
          <div className="flex items-center gap-2.5 mb-3">
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            <h3 className="text-base font-bold text-slate-900 font-['Outfit']">Transparansi Basis Data Spasial</h3>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Data spasial PostGIS terintegrasi dengan materialized view untuk agregasi anggaran yang konsisten
            antara pusat dan daerah.
          </p>
        </div>

        <div className="rounded-[24px] border border-slate-100 bg-white p-6 shadow-xs transition hover:shadow-md">
          <div className="flex items-center gap-2.5 mb-3">
            <CheckCircle2 className="h-5 w-5 text-cyan-600" />
            <h3 className="text-base font-bold text-slate-900 font-['Outfit']">Otomasi Validasi & Bagi Hasil</h3>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Setiap berkas Excel diperiksa baris demi baris sebelum disimpan. Bagian provinsi dan setoran bersih dihitung menurut
            aturan bagi hasil yang berlaku untuk wilayah, jenis penerimaan, dan bulannya.
          </p>
        </div>
      </div>

      <section className="rounded-[24px] border border-slate-100 bg-white p-6 text-sm leading-relaxed text-slate-600 shadow-xs" aria-labelledby="sumber-data-title">
        <h2 id="sumber-data-title" className="text-base font-bold text-slate-900 font-['Outfit']">Sumber batas wilayah</h2>
        <p className="mt-2">
          Batas 514 kabupaten/kota berasal dari{" "}
          <a className="font-semibold text-emerald-700 underline" href="https://data.humdata.org/dataset/cod-ab-idn">
            Indonesia – Subnational Administrative Boundaries (COD-AB)
          </a>
          , BPS dan OCHA, berlaku sejak 1 April 2020, dengan lisensi{" "}
          <a className="font-semibold text-emerald-700 underline" href="https://creativecommons.org/licenses/by/3.0/igo/">CC BY 3.0 IGO</a>.
          Batas telah disederhanakan dan disesuaikan dengan 38 provinsi. Batas pada peta bersifat ilustratif dan bukan
          rujukan hukum.
        </p>
      </section>
    </div>
  );
}

