import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";

/**
 * A person's words drawn with their links (ui/Linked.tsx), in a message of a conversation: what a
 * link to another site carries, what a link to this site is, and that nothing else became a link.
 * Which addresses are links at all is ui/links.test.ts.
 */

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const SITE = new URL((JSON.parse(example) as { site: string }).site).origin;
let Linked: typeof import("./Linked").Linked;
let Chat: typeof import("./Chat").Chat;

beforeAll(async () => {
  GlobalRegistrator.register({ url: `${SITE}/` });
  ({ Linked } = await import("./Linked"));
  ({ Chat } = await import("./Chat"));
});
afterAll(async () => {
  await GlobalRegistrator.unregister();
});

function drawn(markup: string): HTMLElement {
  const box = document.createElement("div");
  box.innerHTML = markup;
  return box;
}

describe("a person's words with their links", () => {
  test("a link to another site opens a new tab, sends no referrer, gives no handle on this page and vouches for nothing", () => {
    const box = drawn(renderToStaticMarkup(<Linked text="Try https://gigbot.example/start, then tell me." />));
    const links = box.querySelectorAll("a");
    expect(links.length).toBe(1);
    const link = links[0]!;
    expect(link.textContent).toBe("https://gigbot.example/start");
    expect(link.getAttribute("href")).toBe("https://gigbot.example/start");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer nofollow ugc");
    expect(box.textContent).toBe("Try https://gigbot.example/start, then tell me.");
  });

  test("a link to this site is ordinary navigation: the path alone, no new tab", () => {
    const link = drawn(renderToStaticMarkup(<Linked text={`${SITE}/hands`} />)).querySelector("a")!;
    expect(link.getAttribute("href")).toBe("/hands");
    expect(link.hasAttribute("target")).toBe(false);
    expect(link.hasAttribute("rel")).toBe(false);
    expect(link.textContent).toBe(`${SITE}/hands`);
  });

  test("words that only look like a link stay words, whole", () => {
    for (const text of ["javascript:alert(1)", `${SITE.replace("://", "://ahand.in@")}/claim`, "see www.example.com", "<a href='https://x.example'>ahand.in</a>"]) {
      const box = drawn(renderToStaticMarkup(<Linked text={text} />));
      // The last one holds a real address inside its quotes: that address is the link's whole text, and the tag around it is text.
      for (const link of box.querySelectorAll("a")) expect(link.textContent).toBe(link.getAttribute("href")!.replace(/\/$/, ""));
      expect(box.textContent).toBe(text);
    }
    expect(drawn(renderToStaticMarkup(<Linked text="javascript:alert(1)" />)).querySelector("a")).toBeNull();
  });

  test("a message of a conversation carries its links, and one that is not a person's carries none", () => {
    const lines = [{ id: "1", mine: false, text: "Here: https://gigbot.example/x" }];
    expect(drawn(renderToStaticMarkup(<Chat lines={lines} label="Conversation" their="The helper" peer="giver" />)).querySelectorAll("a").length).toBe(1);
    expect(drawn(renderToStaticMarkup(<Chat links={false} lines={lines} label="Conversation" their="Handy" peer="handy" />)).querySelectorAll("a").length).toBe(0);
  });
});
