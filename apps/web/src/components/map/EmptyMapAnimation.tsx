import { useEffect, useRef } from "react";

import { motionAllowed } from "../../lib/motion";

import type { AnimationItem } from "lottie-web";

/**
 * A pin that looks for data on a folded map, once and for four seconds. The
 * player and the drawing are fetched only when a map is empty. Whoever wants
 * calm sees the last frame. The place for it is kept by `className`.
 */
export function EmptyMapAnimation({ className }: { className?: string }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let animation: AnimationItem | undefined;
    let gone = false;
    Promise.all([import("lottie-web/build/player/lottie_light"), import("../../assets/empty-map.json")])
      .then(([{ default: lottie }, { default: drawing }]) => {
        if (gone || !frame.current) return;
        const moving = motionAllowed();
        animation = lottie.loadAnimation({ container: frame.current, renderer: "svg", loop: false, autoplay: moving, animationData: drawing });
        if (!moving) animation.addEventListener("DOMLoaded", () => animation?.goToAndStop(drawing.op - 1, true));
      })
      // Decoration: without it the text still says everything.
      .catch(() => undefined);
    return () => {
      gone = true;
      animation?.destroy();
    };
  }, []);
  return <div ref={frame} className={className} aria-hidden="true" data-testid="empty-map-animation" />;
}
