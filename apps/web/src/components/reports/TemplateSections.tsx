import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type Announcements, type DragEndEvent, type DragOverEvent, type DragStartEvent, type UniqueIdentifier } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowUp, GripVertical, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { inputClass } from "../ui/form";

import type { ReportSection, ReportSectionType } from "../../types/report-template";

export const SECTION_CHOICES: Array<{ type: ReportSectionType; label: string; about: string }> = [
  { type: "executive-summary", label: "Ringkasan", about: "Enam angka utama" },
  { type: "heatmap-snapshot", label: "Peta Penerimaan", about: "Hanya pada PDF" },
  { type: "regions", label: "Rincian Wilayah", about: "Tabel setiap kabupaten/kota" },
  { type: "top-10-rank", label: "Peringkat", about: "Sepuluh teratas menurut kriteria laporan" },
  { type: "monthly", label: "Rincian Bulanan", about: "Grafik dan tabel per bulan" },
  { type: "fiscal-gap-analysis", label: "Capaian Target", about: "Realisasi terhadap target" },
  { type: "missing", label: "Belum Lapor", about: "Wilayah dan bulan tanpa laporan" },
  { type: "custom-text", label: "Teks Bebas", about: "Pengantar, catatan, atau dasar hukum" }
];
export const sectionChoice = (type: ReportSectionType) => SECTION_CHOICES.find((choice) => choice.type === type)!;
export const MAX_SECTIONS = 40;
const MAX_TEXT = 4_000;

const newId = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
export const newSection = (type: ReportSectionType): ReportSection => ({ id: newId(), type, title: sectionChoice(type).label, ...(type === "custom-text" ? { text: "" } : {}) });

interface TemplateSectionsProps {
  sections: ReportSection[];
  onChange: (sections: ReportSection[]) => void;
}

/** Announced here instead, in the right moment. */
const nothing = () => undefined;
const SILENT: Announcements = { onDragStart: nothing, onDragOver: nothing, onDragEnd: nothing, onDragCancel: nothing };

/** The parts of a report in their order: dragged with mouse, finger or keyboard, or moved with buttons. */
export function TemplateSections({ sections, onChange }: TemplateSectionsProps) {
  const sensors = useSensors(
    // A few pixels first, so that a tap stays a tap.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const place = useRef<UniqueIdentifier | null>(null);
  const titleOf = (id: unknown) => sections.find((section) => section.id === id)?.title ?? "Bagian";
  const placeOf = (id: unknown) => `posisi ${sections.findIndex((section) => section.id === id) + 1} dari ${sections.length}`;
  const [message, setMessage] = useState("");
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  /** The library listens for the arrow keys only a moment after a section is lifted, by a timer of its own. So this waits for one more. */
  const sayOnceKeysWork = (text: string) => {
    timer.current = window.setTimeout(() => {
      timer.current = window.setTimeout(() => setMessage(text));
    });
  };
  const say = (text: string) => {
    window.clearTimeout(timer.current);
    setMessage(text);
  };
  const move = (from: number, to: number) => onChange(arrayMove(sections, from, to));
  const onDragStart = ({ active }: DragStartEvent) => {
    place.current = active.id;
    sayOnceKeysWork(`${titleOf(active.id)} diangkat dari ${placeOf(active.id)}.`);
  };
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || over.id === place.current) return;
    place.current = over.id;
    say(`${titleOf(active.id)} sekarang di ${placeOf(over.id)}.`);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    say(`${titleOf(active.id)} diletakkan${over ? ` di ${placeOf(over.id)}` : ""}.`);
    const [from, to] = [active.id, over?.id].map((id) => sections.findIndex((section) => section.id === id));
    if (to >= 0 && from !== to) move(from, to);
  };
  const change = (id: string, patch: Partial<ReportSection>) => onChange(sections.map((section) => (section.id === id ? { ...section, ...patch } : section)));

  if (sections.length === 0) return <p className="rounded-xl border-2 border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-600 dark:border-slate-700 dark:text-slate-400">Laporan masih kosong. Tambahkan bagian di bawah.</p>;
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={({ active }) => say(`Batal memindahkan ${titleOf(active.id)}.`)}
      accessibility={{ announcements: SILENT, screenReaderInstructions: { draggable: "Tekan spasi untuk mengangkat, panah atas atau bawah untuk memindahkan, spasi lagi untuk meletakkan, Escape untuk batal." } }}
    >
      <p role="status" aria-live="assertive" className="sr-only">{message}</p>
      <SortableContext items={sections} strategy={verticalListSortingStrategy}>
        <ol className="space-y-2">
          {sections.map((section, index) => (
            <SectionItem
              key={section.id}
              section={section}
              onChange={(patch) => change(section.id, patch)}
              onRemove={() => onChange(sections.filter((item) => item.id !== section.id))}
              onUp={index > 0 ? () => move(index, index - 1) : undefined}
              onDown={index < sections.length - 1 ? () => move(index, index + 1) : undefined}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

const iconButton =
  "shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 sm:p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100";

interface SectionItemProps {
  section: ReportSection;
  onChange: (patch: Partial<ReportSection>) => void;
  onRemove: () => void;
  onUp?: () => void;
  onDown?: () => void;
}

function SectionItem({ section, onChange, onRemove, onUp, onDown }: SectionItemProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: section.id });
  const { label, about } = sectionChoice(section.type);
  return (
    <li
      ref={setNodeRef}
      data-testid="template-section"
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`rounded-xl border bg-white p-2 dark:bg-slate-800 ${isDragging ? "relative z-10 border-emerald-500 shadow-lg" : "border-slate-200 dark:border-slate-700"}`}
    >
      <div className="flex items-center gap-1">
        <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} aria-label={`Pindahkan ${section.title}`} aria-roledescription="dapat diurutkan" className={`${iconButton} cursor-grab touch-none`}>
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1">
          <input
            aria-label={`Judul bagian ${label}`}
            value={section.title}
            maxLength={120}
            onChange={(event) => onChange({ title: event.target.value })}
            className="w-full rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm font-semibold text-slate-900 outline-none hover:border-slate-300 focus:border-emerald-500 dark:text-slate-100 dark:hover:border-slate-600"
          />
          <p className="px-1.5 text-xs text-slate-500 dark:text-slate-400">{section.title === label ? about : `${label}: ${about}`}</p>
        </div>
        <button type="button" onClick={onUp} disabled={!onUp} aria-label={`Naikkan ${section.title}`} className={iconButton}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
        <button type="button" onClick={onDown} disabled={!onDown} aria-label={`Turunkan ${section.title}`} className={iconButton}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
        <button type="button" onClick={onRemove} aria-label={`Hapus bagian ${section.title}`} className={iconButton}><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
      </div>
      {section.type === "custom-text" && (
        <textarea
          aria-label={`Isi ${section.title}`}
          value={section.text ?? ""}
          maxLength={MAX_TEXT}
          rows={4}
          onChange={(event) => onChange({ text: event.target.value })}
          placeholder="Tulis teksnya di sini…"
          className={`${inputClass} mt-2 h-auto py-2`}
        />
      )}
    </li>
  );
}
