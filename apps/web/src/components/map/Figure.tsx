import { useLayoutEffect, useRef, type RefObject } from "react";

import { motionAllowed } from "../../lib/motion";

const COUNT_MS = 800;
/** Slow, fast, slow; the tube beside the figure moves on the same curve. */
const COUNT_CURVE = "cubic-bezier(.65,0,.35,1)";
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
/** The card that holds the figure has landed by then. */
const LANDED_MS = 480;

const PARTS = /^(\D*?)(\d[\d.,]*)(.*)$/;

interface FigureProps {
  /** As it is formatted for reading: "Rp 266,1 jt", or words when there is no figure. */
  text: string;
  /** Filled while the figure counts. */
  tube?: RefObject<HTMLElement | null>;
  /** The first time the card lands first. */
  intro?: boolean;
  /** The first count is over. */
  onSettled?: () => void;
}

/**
 * The one large figure of the page. The number stands out, currency and unit
 * stay small. When it changes it counts from the figure before to the new one;
 * the text that arrives is always the one that was given.
 */
export function Figure({ text, tube, intro = false, onSettled }: FigureProps) {
  const number = useRef<HTMLSpanElement>(null);
  /** What stands there now, also halfway. */
  const shown = useRef<{ value: number; unit: string } | null>(null);
  const mounted = useRef(performance.now());
  const settled = useRef(onSettled);
  useLayoutEffect(() => {
    settled.current = onSettled;
  });
  const [, before = "", digits = "", after = ""] = PARTS.exec(text) ?? [];

  useLayoutEffect(() => {
    const element = number.current;
    if (!element || !digits) return;
    const [whole, fraction = ""] = digits.split(",");
    const target = { value: Number(`${whole.replace(/\./g, "")}.${fraction || 0}`), unit: before + after };
    const known = shown.current?.unit === target.unit ? shown.current.value : null;
    if (known === target.value || (shown.current === null && !intro) || !motionAllowed()) {
      element.textContent = digits;
      shown.current = target;
      return;
    }

    const from = known ?? 0;
    const wait = Math.max(0, LANDED_MS - (performance.now() - mounted.current));
    const format = new Intl.NumberFormat("id-ID", { minimumFractionDigits: fraction.length, maximumFractionDigits: fraction.length });
    let frame = 0;
    let start: number | null = null;
    const show = (progress: number) => {
      const value = from + (target.value - from) * ease(progress);
      shown.current = { value, unit: target.unit };
      element.textContent = progress === 1 ? digits : format.format(value);
    };
    const step = (now: number) => {
      start ??= now + wait;
      const progress = Math.min(1, Math.max(0, (now - start) / COUNT_MS));
      show(progress);
      if (progress < 1) frame = requestAnimationFrame(step);
      else settled.current?.();
    };
    show(0);
    frame = requestAnimationFrame(step);
    const filling = from === 0 ? tube?.current?.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: COUNT_MS, delay: wait, easing: COUNT_CURVE, fill: "backwards" }) : undefined;
    return () => {
      cancelAnimationFrame(frame);
      filling?.cancel();
    };
  }, [digits, before, after, tube, intro]);

  if (!digits) return <>{text}</>;
  return (
    <>
      <span className="figure-unit">{before}</span>
      <span ref={number} className="figure-number">{digits}</span>
      <span className="figure-unit">{after}</span>
    </>
  );
}
