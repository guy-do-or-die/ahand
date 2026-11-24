/**
 * iOS brings a field closer when it takes the focus if its letters are smaller than 16px, and
 * does not go back: the page is left zoomed in, wider than the screen, and moving under the
 * hand. Some of the app's fields are set smaller on purpose (a whole address stands on one line),
 * so on iOS the page asks not to be brought closer on its own. A person's own pinch still zooms
 * there: iOS does not let a page forbid it. Other systems do not zoom on focus, and some would
 * lose the pinch, so they are left as they are.
 */
export function viewportFor(content: string, device: { userAgent: string; platform: string; touchPoints: number }): string {
  const ios = /iPad|iPhone|iPod/.test(device.userAgent) || (device.platform === "MacIntel" && device.touchPoints > 1);
  if (!ios || /maximum-scale/.test(content)) return content;
  return `${content}, maximum-scale=1`;
}

/** Applies `viewportFor` to the page's own viewport line; run once, before the first draw. */
export function keepFocusFromZooming(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const next = viewportFor(meta.content, { userAgent: navigator.userAgent, platform: navigator.platform, touchPoints: navigator.maxTouchPoints });
  if (next !== meta.content) meta.content = next;
}
