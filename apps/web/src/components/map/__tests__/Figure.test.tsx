import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Figure } from "../Figure";

/** Runs the frames of the animation by hand. */
function motion(reduce: boolean) {
  let queue: FrameRequestCallback[] = [];
  let now = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: reduce }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => queue.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => { queue = []; });
  Element.prototype.animate = vi.fn(() => ({ cancel: vi.fn() })) as unknown as typeof Element.prototype.animate;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  return (ms: number) => { now += ms; const due = queue; queue = []; due.forEach((callback) => callback(now)); };
}
const Shown = (props: Parameters<typeof Figure>[0]) => <p data-testid="figure"><Figure {...props} /></p>;
const text = () => screen.getByTestId("figure").textContent;

describe("Figure", () => {
  const animate = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
  beforeEach(() => vi.useRealTimers());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (animate) Object.defineProperty(Element.prototype, "animate", animate);
    else delete (Element.prototype as { animate?: unknown }).animate;
  });

  it("counts up in the unit of the figure, ends on exactly what was given, and says so", () => {
    const frame = motion(false);
    const onSettled = vi.fn();
    render(<Shown text="Rp 266,1 jt" intro onSettled={onSettled} />);
    expect(text()).toBe("Rp 0,0 jt");
    frame(0);
    frame(880);
    expect(text()).toBe("Rp 133,1 jt");
    expect(onSettled).not.toHaveBeenCalled();
    frame(1000);
    expect(text()).toBe("Rp 266,1 jt");
    expect(onSettled).toHaveBeenCalledOnce();
  });

  it("goes on from the figure before when another month is chosen", () => {
    const frame = motion(false);
    const { rerender } = render(<Shown text="Rp 313 jt" />);
    expect(text()).toBe("Rp 313 jt");
    rerender(<Shown text="Rp 305 jt" />);
    expect(text()).toBe("Rp 313 jt");
    frame(1000);
    frame(1000);
    frame(1000);
    expect(text()).toBe("Rp 305 jt");
  });

  it("shows the figure at once to whoever wants calm, and words as they are", () => {
    motion(true);
    const { rerender } = render(<Shown text="Rp 1.234 M" intro />);
    expect(text()).toBe("Rp 1.234 M");
    for (const words of ["—", "Data terbatas", "Belum ada data", "Rp 0"]) {
      rerender(<Shown text={words} intro />);
      expect(text()).toBe(words);
    }
  });
});
