// The map page's script: one section at a time by the address's #name, pictures fitted to the
// window, a box's press showing its words. The page reads without it, every section in order.
(() => {
  const root = document.documentElement;
  root.classList.add("js");
  const pages = new Map([...document.querySelectorAll("[data-page]")].map((el) => [el.dataset.page, el]));
  const narrow = matchMedia("(max-width: 700px)");
  // On a phone a picture is not shrunk below this: it swipes instead, and its text stays readable.
  const MIN_SCALE = 0.8;
  let current = "home";

  const fit = (page) => {
    for (const wrap of page.querySelectorAll(".stage-wrap")) {
      const sizer = wrap.firstElementChild;
      const stage = sizer.firstElementChild;
      const width = Number(stage.dataset.w);
      const height = Number(stage.dataset.h);
      const room = wrap.clientWidth;
      if (!room) continue;
      let scale = Math.min(1, room / width);
      if (narrow.matches) scale = Math.max(scale, Math.min(1, MIN_SCALE));
      stage.style.transform = `scale(${scale})`;
      sizer.style.width = `${Math.floor(width * scale)}px`;
      sizer.style.height = `${Math.ceil(height * scale)}px`;
      const wide = width * scale > room + 1;
      wrap.closest("figure")?.classList.toggle("wide", wide);
      // A picture of boxes starts in its middle, a flow at its first participant.
      if (wide && !stage.querySelector(".life")) wrap.scrollLeft = (width * scale - room) / 2;
    }
  };

  const route = () => {
    const name = decodeURIComponent(location.hash.slice(1));
    current = pages.has(name) ? name : "home";
    for (const [id, el] of pages) el.classList.toggle("on", id === current);
    const page = pages.get(current);
    const entry = page.dataset.entry;
    for (const a of document.querySelectorAll("[data-tab]")) a.toggleAttribute("aria-current", false);
    document.querySelector(`[data-tab="${entry}"]`)?.setAttribute("aria-current", "page");
    for (const a of document.querySelectorAll("[data-link]")) a.removeAttribute("aria-current");
    document.querySelector(`.toc [data-link="${current}"]`)?.setAttribute("aria-current", "page");
    for (const group of document.querySelectorAll("[data-toc]")) group.hidden = entry !== "home" && group.dataset.toc !== entry;
    const toc = document.querySelector(".toc-box");
    if (toc && narrow.matches) toc.open = false;
    fit(page);
    scrollTo(0, 0);
  };

  addEventListener("hashchange", route);
  addEventListener("resize", () => fit(pages.get(current)));
  document.fonts?.ready.then(() => fit(pages.get(current)));
  route();

  document.addEventListener("click", (event) => {
    const box = event.target.closest("button[data-el]");
    if (!box) return;
    const card = box.closest("section")?.querySelector(`[data-card="${CSS.escape(box.dataset.el)}"]`);
    if (!card) return;
    card.scrollIntoView({ block: "center", behavior: "smooth" });
    card.classList.add("flash");
    setTimeout(() => card.classList.remove("flash"), 1600);
  });

  const filter = document.getElementById("filter");
  filter?.addEventListener("input", () => {
    const wanted = filter.value.trim().toLowerCase();
    for (const row of document.querySelectorAll("tr[data-filter]")) row.hidden = !row.dataset.filter.includes(wanted);
  });

  // Theme: the device's, then light, then dark.
  const button = document.querySelector(".theme");
  const order = ["auto", "light", "dark"];
  const read = () => {
    try {
      return localStorage.getItem("ahand-map-theme") ?? "auto";
    } catch {
      return "auto";
    }
  };
  const apply = (theme) => {
    if (theme === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
  };
  const host = root.getAttribute("data-theme");
  if (!host) apply(read());
  button?.addEventListener("click", () => {
    const now = root.getAttribute("data-theme") ?? "auto";
    const next = order[(order.indexOf(now) + 1) % order.length];
    apply(next);
    try {
      localStorage.setItem("ahand-map-theme", next);
    } catch {
      // A browser without storage keeps the choice until the page is closed.
    }
  });
  const toc = document.querySelector(".toc-box");
  if (toc && narrow.matches) toc.open = false;
})();
