import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { motionAllowed } from "../../lib/motion";

/** Around the main button of a page: one ring leaves it when it is pressed, by pointer or by key. */
export function PressRing({ children }: { children: ReactNode }) {
  const ring = useRef<HTMLSpanElement>(null);
  const send = () => {
    if (!motionAllowed()) return;
    ring.current?.animate([{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.22, 1.7)" }], { duration: 520, easing: "cubic-bezier(.22,1,.36,1)" });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.key === "Enter" || event.key === " ") && !event.repeat) send();
  };
  return (
    <span className="press" onPointerDown={send} onKeyDown={onKeyDown}>
      <span ref={ring} className="press-ring" aria-hidden="true" />
      {children}
    </span>
  );
}
