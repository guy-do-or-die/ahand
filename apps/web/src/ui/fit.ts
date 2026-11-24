import { useLayoutEffect, type RefObject } from "react";

/**
 * Sizes exact data to its box: sets `--fit-fs` on the box to the font size at which `letters`
 * letters of the face of `sample` fill one line of it. The style sheet caps that at the face's
 * own size, so a wide box changes nothing and a narrow one keeps the whole value on one line.
 *
 * The line is measured as the browser draws it, not computed from the face's numbers: some
 * engines round each letter to a whole pixel, so a size that fits on paper can still break.
 * It is measured again when the box changes or a face arrives.
 */
export function useFitLine(box: RefObject<HTMLElement | null>, sample: RefObject<HTMLElement | null>, letters: number): void {
  useLayoutEffect(() => {
    const el = box.current;
    const from = sample.current;
    if (!el || !from || typeof ResizeObserver === "undefined") return;

    // The same letters in the same face, off the page: fixed, so it never widens what scrolls.
    const probe = document.createElement("span");
    probe.setAttribute("aria-hidden", "true");
    probe.textContent = "0".repeat(letters);
    probe.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;white-space:nowrap";
    document.body.append(probe);
    const drawn = (size: number) => {
      probe.style.fontSize = `${size}px`;
      return probe.getBoundingClientRect().width;
    };

    const fit = () => {
      const style = getComputedStyle(from);
      probe.style.fontFamily = style.fontFamily;
      probe.style.fontWeight = style.fontWeight;
      probe.style.fontStyle = style.fontStyle;
      probe.style.letterSpacing = style.letterSpacing;
      const width = el.getBoundingClientRect().width;
      const perPixel = drawn(100) / 100;
      if (perPixel <= 0 || width <= 0) return;
      let size = Math.floor((width / perPixel) * 100) / 100;
      // Down until the line as drawn is inside the box. Each step lands on or under the target.
      for (let turn = 0; turn < 6; turn += 1) {
        const line = drawn(size);
        if (line <= width) break;
        size = Math.floor(size * (width / line) * 100) / 100;
      }
      el.style.setProperty("--fit-fs", `${size}px`);
    };

    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    const fonts = document.fonts;
    fonts?.addEventListener?.("loadingdone", fit);
    return () => {
      watch.disconnect();
      fonts?.removeEventListener?.("loadingdone", fit);
      probe.remove();
    };
  }, [box, sample, letters]);
}
