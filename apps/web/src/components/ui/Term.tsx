import * as Popover from "@radix-ui/react-popover";
import { CircleHelp } from "lucide-react";
import { Link } from "react-router-dom";

import { GLOSSARY, type GlossaryId } from "../../lib/glossary";

/** A small button that explains the word beside it. A finger may miss it by a little; the line does not get taller. */
export function Term({ id, className = "" }: { id: GlossaryId; className?: string }) {
  const [term, text] = GLOSSARY[id];
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={`Penjelasan: ${term}`} className={`-m-2.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full align-middle opacity-80 hover:opacity-100 ${className}`}>
        <CircleHelp className="h-3.5 w-3.5" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content sideOffset={4} collisionPadding={12} aria-label={term} className="z-[1100] w-[min(20rem,calc(100vw-1.5rem))] ls-card p-5 text-sm leading-6 text-(--ink)/85 [--r:24px]">
          <p className="font-heading text-lg font-bold leading-tight text-(--ink)">{term}</p>
          <p className="mt-1">{text}</p>
          <Link to="/bantuan#istilah" className="mt-2 inline-block font-semibold text-emerald-700 underline underline-offset-2 dark:text-emerald-400">Semua istilah</Link>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
