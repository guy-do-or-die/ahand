// The map page's script: one section at a time by the address's #name, pictures fitted to the
// window, a box's press opening its code and docs. Without it every section stands in order.
(() => {
  const root = document.documentElement;
  root.classList.add("js");
  const pages = new Map([...document.querySelectorAll("[data-page]")].map((el) => [el.dataset.page, el]));
  const toc = document.querySelector(".toc");
  const contents = toc.querySelector("details");
  const pop = document.querySelector(".pop");
  const narrow = matchMedia("(max-width: 900px)");
  const phone = matchMedia("(max-width: 700px)");
  const { title } = document;
  // A picture is never shrunk below this: it scrolls sideways instead, and its text stays readable.
  const LEAST = 0.8;
  let current = "home";
  // A section the browser's own search has found: it scrolls there by itself.
  let found = false;
  // The button of the box whose card was opened last.
  let opener;
  // What Back can put the keyboard on, in an order that stays: the card's own links stand last.
  const stops = () => [...document.querySelectorAll("a[href], .open")];

  // A wide picture opens where the most boxes stand whole, the nearest such place to its middle.
  const opening = (stage, scale, width) => {
    const boxes = [...stage.querySelectorAll(".box")].map((el) => [el.offsetLeft * scale, (el.offsetLeft + el.offsetWidth) * scale]);
    const whole = (at) => boxes.filter(([from, to]) => from >= at && to <= at + width).length;
    const middle = (stage.dataset.w * scale - width) / 2;
    const places = [middle, ...boxes.flatMap(([from, to]) => [from - 8, to + 8 - width])].map((at) => Math.max(0, Math.min(at, middle * 2)));
    return places.sort((a, b) => whole(b) - whole(a) || Math.abs(a - middle) - Math.abs(b - middle))[0];
  };

  const fit = () => {
    for (const room of pages.get(current).querySelectorAll(".room")) {
      if (!room.clientWidth) continue;
      const stage = room.querySelector(".stage");
      let scale = 1;
      if (stage) {
        const { w, h } = stage.dataset;
        scale = Math.max(LEAST, Math.min(1, room.clientWidth / w));
        stage.style.transform = scale === 1 ? "" : `scale(${scale})`;
        stage.parentElement.style.width = `${Math.floor(w * scale)}px`;
        stage.parentElement.style.height = `${Math.ceil(h * scale)}px`;
      }
      const wide = room.scrollWidth > room.clientWidth + 1;
      room.closest("figure").classList.toggle("wide", wide);
      // What scrolls is scrolled from the keyboard too.
      if (wide) room.tabIndex = 0;
      else room.removeAttribute("tabindex");
      // Once for each width: a phone's browser says "resize" when its own bar hides, and a picture
      // stays where it was swiped to.
      if (!stage || !wide || Number(room.dataset.for) === room.clientWidth) continue;
      room.dataset.for = room.clientWidth;
      room.scrollLeft = opening(stage, scale, room.clientWidth);
    }
  };

  // On a narrow screen the contents are shut until asked for; on a wide one they always stand open.
  const fold = () => {
    contents.open = !narrow.matches;
  };
  // A phone shows a part of a picture at a time, so its arrows stand below in words.
  const unfold = () => {
    for (const arrows of document.querySelectorAll(".arrows")) arrows.open = phone.matches;
  };
  // The contents keep the section's own line in sight, with a line or two round it. Only they are
  // scrolled: scrollIntoView takes the page along, and its heading goes under the line on top.
  const show = () => {
    const line = toc.querySelector(`[data-link="${current}"]`);
    if (narrow.matches || !line) return;
    const [box, at] = [toc, line].map((el) => el.getBoundingClientRect());
    const above = at.top - 40 - box.top;
    const below = at.bottom + 40 - box.bottom;
    if (above < 0) toc.scrollTop += above;
    else if (below > 0) toc.scrollTop += below;
  };

  const route = () => {
    const name = decodeURIComponent(location.hash.slice(1));
    current = pages.has(name) ? name : "home";
    for (const [id, el] of pages) {
      el.classList.toggle("on", id === current);
      if (id === current) el.removeAttribute("hidden");
      else el.setAttribute("hidden", "until-found");
    }
    document.title = current === "home" ? title : `${pages.get(current).querySelector("h1").textContent} · ${title}`;
    const { entry } = pages.get(current).dataset;
    document.querySelector(".layout").classList.toggle("bare", current === "home");
    for (const a of document.querySelectorAll("[aria-current]")) a.removeAttribute("aria-current");
    document.querySelector(`[data-tab="${entry}"]`)?.setAttribute("aria-current", "page");
    // An entry in two languages has one place among the tabs.
    for (const tab of document.querySelectorAll("[data-of]")) {
      tab.hidden = entry !== tab.dataset.tab;
      document.querySelector(`[data-tab="${tab.dataset.of}"]`).hidden = !tab.hidden;
    }
    for (const list of document.querySelectorAll("[data-toc]")) list.hidden = list.dataset.toc !== entry;
    for (const skip of document.querySelectorAll(".skip")) skip.hidden = skip.lang !== pages.get(current).lang;
    document.querySelector(`[data-link="${current}"]`)?.setAttribute("aria-current", "page");
    fold();
    show();
    if (pop.matches(":popover-open")) pop.hidePopover();
    for (const room of pages.get(current).querySelectorAll("[data-for]")) delete room.dataset.for;
    fit();
  };

  // Back returns to the line and the link a section was left at, and to contents left open: a press on
  // a link writes them into its entry of the history, since Safari in a frame puts back a wrong line.
  // A link in a box's card is gone with the card, so the box itself is written down for it.
  // An entry with nothing written is a link just followed: it opens at its top and takes the keyboard
  // there. One left some other way, not by a link, holds no line, and the browser puts back its own.
  const turn = () => {
    const left = history.state;
    route();
    if (!left) history.replaceState({}, "");
    if (found) {
      found = false;
      return;
    }
    if (left?.open) contents.open = true;
    const line = left ? left.at : 0;
    if (line !== undefined) scrollTo(0, line);
    (left ? stops()[left.stop] : pages.get(current).querySelector("h1"))?.focus({ preventScroll: true });
  };
  for (const [id, el] of pages) {
    el.addEventListener("beforematch", () => {
      found = true;
      location.hash = id;
    });
  }
  addEventListener("popstate", turn);
  addEventListener("resize", fit);
  // A tablet turned, a window made wider.
  narrow.addEventListener("change", () => {
    fold();
    show();
  });
  phone.addEventListener("change", unfold);
  document.fonts?.ready.then(() => {
    fit();
    show();
  });
  unfold();
  route();
  if (!history.state) history.replaceState({}, "");

  document.addEventListener("click", (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (link?.matches(".skip")) {
      event.preventDefault();
      // With the small line over the heading, where there is one.
      pages.get(current).querySelector(".crumb, h1").scrollIntoView();
      pages.get(current).querySelector("h1").focus({ preventScroll: true });
    } else if (link) {
      history.replaceState({ at: scrollY, stop: stops().indexOf(link.closest(".pop") ? opener : link), open: contents.open }, "");
    }
    const open = event.target.closest(".open");
    if (!open) return;
    opener = open;
    const box = open.closest(".box");
    const row = box.closest(".page").querySelector(`[data-row="${CSS.escape(box.dataset.el)}"]`);
    pop.innerHTML = row.innerHTML;
    pop.showPopover();
    const at = box.getBoundingClientRect();
    const beside = at.right + 10 + pop.offsetWidth < innerWidth ? at.right + 10 : at.left - 10 - pop.offsetWidth;
    pop.style.left = `${beside > 8 ? beside : (innerWidth - pop.offsetWidth) / 2}px`;
    pop.style.top = `${Math.max(12, Math.min(at.top, innerHeight - pop.offsetHeight - 12))}px`;
    pop.focus({ preventScroll: true });
  });

  for (const field of document.querySelectorAll(".filter")) {
    field.addEventListener("input", () => {
      const wanted = field.value.trim().toLowerCase();
      const page = field.closest(".page");
      for (const block of page.querySelectorAll("[data-filtered]")) {
        const rows = [...block.querySelectorAll("[data-filter]")];
        for (const row of rows) row.hidden = !row.dataset.filter.includes(wanted);
        block.hidden = rows.every((row) => row.hidden);
      }
      page.querySelector(".none").hidden = [...page.querySelectorAll("[data-filtered]")].some((block) => !block.hidden);
    });
  }

  // The device's theme until the button is pressed; a host that sets data-theme keeps its own.
  const KEY = "ahand-map-theme";
  try {
    if (!root.dataset.theme && localStorage.getItem(KEY)) root.dataset.theme = localStorage.getItem(KEY);
  } catch {
    // No storage: the device's theme.
  }
  document.querySelector(".theme").addEventListener("click", () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try {
      localStorage.setItem(KEY, root.dataset.theme);
    } catch {
      // The choice lasts until the page is closed.
    }
  });
})();
