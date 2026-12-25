import { Link } from "react-router-dom";

import type { ReactNode } from "react";

/** `**tebal**`, `` `Label tombol` `` and `[tautan](/halaman)`. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/).map((part, index) => {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link) return <Link key={index} to={link[2]} className="font-semibold text-emerald-700 underline underline-offset-2 dark:text-emerald-400">{link[1]}</Link>;
    if (part.startsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`")) return <span key={index} className="whitespace-nowrap rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[0.9em] font-semibold dark:border-slate-600 dark:bg-slate-800">{part.slice(1, -1)}</span>;
    return part;
  });
}

const headingId = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Our own guides (`src/help/*.md`), which use headings, paragraphs and lists only. */
export function Guide({ markdown }: { markdown: string }) {
  return (
    <div className="space-y-4 text-sm leading-7 text-slate-700 dark:text-slate-200">
      {markdown.trim().split(/\n{2,}/).map((block, index) => {
        const lines = block.split("\n");
        if (block.startsWith("## ")) return <h2 key={index} id={headingId(block.slice(3))} className="scroll-mt-24 pt-4 text-lg font-bold text-slate-900 dark:text-slate-100">{block.slice(3)}</h2>;
        const marker = /^(- |\d+\. )/;
        if (!marker.test(block)) return <p key={index}>{inline(lines.join(" "))}</p>;
        // A line without a marker belongs to the item above it.
        const items = lines.reduce<string[]>((all, line) => (marker.test(line) ? [...all, line.replace(marker, "")] : [...all.slice(0, -1), `${all.at(-1)} ${line.trim()}`]), []);
        const List = block.startsWith("- ") ? "ul" : "ol";
        return <List key={index} className={`space-y-1.5 pl-5 ${List === "ul" ? "list-disc" : "list-decimal"}`}>{items.map((item, position) => <li key={position}>{inline(item)}</li>)}</List>;
      })}
    </div>
  );
}

/** The headings of a guide, for its table of contents. */
export const headingsOf = (markdown: string) => [...markdown.matchAll(/^## (.+)$/gm)].map(([, text]) => ({ text, id: headingId(text) }));
