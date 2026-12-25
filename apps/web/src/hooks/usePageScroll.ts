import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

/** How long a page may take to grow back to where someone was in it. */
const RESTORE_MS = 1_500;

/**
 * A new page starts at its top, and going back returns to where it was left.
 * The browser does this for the window only; here `main` is what scrolls.
 */
export function usePageScroll(): void {
  const { pathname, key } = useLocation();
  const arrived = useNavigationType();
  const positions = useRef(new Map<string, number>());
  const visit = useRef({ key, arrived });
  useLayoutEffect(() => {
    visit.current = { key, arrived };
  });

  useLayoutEffect(() => {
    const main = document.getElementById("main-content");
    if (!main) return;
    const wanted = (visit.current.arrived === "POP" && positions.current.get(visit.current.key)) || 0;
    const until = performance.now() + RESTORE_MS;
    let frame = 0;
    const restore = () => {
      main.scrollTop = wanted;
      if (main.scrollTop < wanted - 1 && performance.now() < until) frame = requestAnimationFrame(restore);
    };
    const stop = () => cancelAnimationFrame(frame);
    // A changed filter is a new entry of the same page.
    const note = () => positions.current.set(visit.current.key, main.scrollTop);
    restore();
    main.addEventListener("scroll", note, { passive: true });
    for (const event of ["wheel", "touchstart", "keydown"]) main.addEventListener(event, stop, { passive: true });
    return () => {
      stop();
      main.removeEventListener("scroll", note);
      for (const event of ["wheel", "touchstart", "keydown"]) main.removeEventListener(event, stop);
    };
  }, [pathname]);
}
