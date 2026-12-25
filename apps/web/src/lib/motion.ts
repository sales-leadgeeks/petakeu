/** Whether something may move by itself: the person has not asked for calm, and the browser can do it. */
export function motionAllowed(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches && typeof Element.prototype.animate === "function";
}
