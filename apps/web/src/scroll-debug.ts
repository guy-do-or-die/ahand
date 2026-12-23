/**
 * A log of what the page does when the strip is pressed, drawn over the page's foot, for a phone
 * whose browser cannot be watched from a computer. On only with `?scrolldebug` in the address;
 * it keeps nothing and sends nothing. A preview's tool: it is not meant for the public site.
 */
const lines: string[] = [];
/** Every line since the page began, for Copy log; the box shows the last 40. */
const all: string[] = [];
let box: HTMLPreElement | undefined;
let started = 0;
/** Milliseconds since the page began, for the log's own spacing: no time of day, no chain time. */
const since = () => Number(document.timeline?.currentTime ?? 0);

export const scrollDebugOn = typeof location !== "undefined" && new URLSearchParams(location.search).has("scrolldebug");

function state(): string {
  const root = document.documentElement;
  const classes = ["ah-moving", "ah-unsnapped", "ah-settling", "ah-typing"].filter((name) => root.classList.contains(name)).map((name) => name.slice(3)).join(",");
  const snap = getComputedStyle(root).scrollSnapType;
  const active = document.activeElement;
  const focus = active && active !== document.body ? active.id || active.tagName.toLowerCase() : "-";
  return `y${Math.round(window.scrollY)} snap:${snap} [${classes}] f:${focus}`;
}

export function scrollLog(what: string): void {
  if (!scrollDebugOn || !box) return;
  const at = ((since() - started) / 1000).toFixed(2);
  lines.push(`${at} ${what} ${state()}`);
  all.push(lines[lines.length - 1]!);
  if (lines.length > 40) lines.shift();
  box.textContent = lines.join("\n");
  box.scrollTop = box.scrollHeight;
}

export function startScrollDebug(): void {
  if (!scrollDebugOn || box) return;
  started = since();
  box = document.createElement("pre");
  box.setAttribute("style", "position:fixed;left:0;right:0;bottom:0;height:38vh;overflow:auto;margin:0;padding:6px;font:10px/1.3 ui-monospace,monospace;background:black;color:lime;z-index:2147483647;pointer-events:auto;white-space:pre-wrap");
  document.body.appendChild(box);
  // The whole log onto the clipboard, to paste into a chat: a screenshot shows only its foot.
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = "Copy log";
  copy.setAttribute("style", "position:fixed;right:6px;bottom:calc(38vh + 6px);z-index:2147483647;font:12px ui-monospace,monospace;padding:6px 10px;background:black;color:lime;border:1px solid lime;border-radius:6px");
  copy.addEventListener("click", () => {
    const text = all.join("\n");
    void navigator.clipboard?.writeText(text).then(
      () => (copy.textContent = "Copied"),
      () => (copy.textContent = "Copy refused"),
    );
  });
  document.body.appendChild(copy);
  let last = -1;
  let frame = 0;
  window.addEventListener("scroll", () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const y = Math.round(window.scrollY);
      if (y !== last) scrollLog("scroll");
      last = y;
    });
  }, { passive: true });
  for (const name of ["touchstart", "touchend", "pointerdown", "click", "focusin"] as const) {
    window.addEventListener(name, (event) => {
      const target = event.target instanceof Element ? event.target.closest("[data-section],[id]") : null;
      scrollLog(`${name}${target ? ` @${target.getAttribute("data-section") ?? target.id}` : ""}`);
    }, { capture: true, passive: true });
  }
  scrollLog(`start ${navigator.userAgent.replace(/.*(iPhone OS [\d_]+|Android [\d.]+).*?(Version\/[\d.]+|Chrome\/[\d.]+|CriOS\/[\d.]+|FxiOS\/[\d.]+)?.*/, "$1 $2")}`);
}
