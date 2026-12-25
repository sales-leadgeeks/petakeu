import { useEffect } from "react";
import { useLocation } from "react-router-dom";

import { Guide, headingsOf } from "../components/help/Guide";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";
import { hasMinimumRouteRole } from "../config/routes";
import admin from "../help/admin.md?raw";
import operator from "../help/operator.md?raw";
import viewer from "../help/pengamat.md?raw";
import { useAuth } from "../lib/auth";
import { GLOSSARY } from "../lib/glossary";
import { useUrlFilters, type UrlFilterSpec } from "../lib/url-filters";

const GUIDES = [
  { id: "pengamat", label: "Membaca data", role: "viewer", markdown: viewer },
  { id: "operator", label: "Mengunggah data", role: "operator", markdown: operator },
  { id: "admin", label: "Mengelola", role: "admin", markdown: admin }
] as const;
type GuideId = (typeof GUIDES)[number]["id"];

const SPEC: UrlFilterSpec<{ panduan: GuideId }> = { panduan: { default: "pengamat", parse: (raw) => GUIDES.find((guide) => guide.id === raw)?.id ?? null } };
const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7 dark:border-slate-800 dark:bg-slate-900";
const linkClass = "text-sm font-semibold text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-400";

/** Guides for what each role does, and the words the app uses. */
export function HelpPage() {
  const { role } = useAuth();
  const { hash } = useLocation();
  const [{ panduan }, setUrl] = useUrlFilters(SPEC);
  // Everybody can read how data is looked at; the rest only where they can do it.
  const guides = GUIDES.filter((guide) => guide.role === "viewer" || hasMinimumRouteRole(role, guide.role));
  const current = guides.some((guide) => guide.id === panduan) ? panduan : "pengamat";

  // The browser looks for the target before this page is there.
  useEffect(() => {
    if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }, [hash]);

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-12">
      <header>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Bantuan</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Panduan memakai Petakeu dan <a href="#istilah" className={linkClass}>arti istilahnya</a>.
        </p>
      </header>
      <Tabs value={current} onValueChange={(value) => setUrl({ panduan: value as GuideId })}>
        {guides.length > 1 && (
          <TabsList aria-label="Panduan">
            {guides.map((guide) => <TabsTrigger key={guide.id} value={guide.id}>{guide.label}</TabsTrigger>)}
          </TabsList>
        )}
        {guides.map((guide) => (
          <TabsContent key={guide.id} value={guide.id} className={card}>
            <nav aria-label="Isi panduan">
              <ul className="flex flex-wrap gap-x-4 gap-y-1">
                {headingsOf(guide.markdown).map(({ id, text }) => <li key={id}><a href={`#${id}`} className={linkClass}>{text}</a></li>)}
              </ul>
            </nav>
            <Guide markdown={guide.markdown} />
          </TabsContent>
        ))}
      </Tabs>
      <section aria-labelledby="istilah" className={card}>
        <h2 id="istilah" className="scroll-mt-24 text-lg font-bold text-slate-900 dark:text-slate-100">Istilah</h2>
        <dl className="mt-3 divide-y divide-slate-100 text-sm leading-7 dark:divide-slate-800">
          {Object.entries(GLOSSARY).map(([id, [term, text]]) => (
            <div key={id} className="grid gap-x-6 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <dt className="font-bold text-slate-900 dark:text-slate-100">{term}</dt>
              <dd className="text-slate-700 dark:text-slate-200">{text}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
