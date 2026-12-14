import { describe, expect, test } from "bun:test";

import { countFunction, MAX_BODY, memberOf, type CountConfig } from "../src/count.ts";
import { detailsText, ERROR_CLASSES, EVENTS, readDetails, readEvent, SCREENS, type CountEvent, type Details } from "../src/shape.ts";
import { ADD, dayKey, detailsKey, MAX_DETAILS, MAX_EVENTS } from "../src/store.ts";
import { memoryStore } from "./store.ts";

/** The count server: what it takes, what it keeps of it, and what it refuses. */

const BUILD = "0123456789ab";
const SCRIPT = "assets/index-Bw_3x.js";
const DAY = "2026-12-14";
const NOW = Date.parse(`${DAY}T13:57:21.123Z`);
const raised: CountEvent = { name: "raised", screen: "raise", build: BUILD };
const crash: CountEvent = { name: "crash", screen: "hand", build: BUILD, detail: "TypeError", place: `${SCRIPT}:1:2345` };
const details: Details = { error: "TypeError", places: [`${SCRIPT}:1:2345`, `${SCRIPT}:1:99`], build: BUILD, browser: "Chrome 143", words: "I pressed Thank\nand it fell" };

function server(more: Partial<CountConfig> = {}) {
  const store = memoryStore();
  const handle = countFunction({ build: BUILD, scripts: [SCRIPT], store: store.command, now: () => NOW, ...more });
  const post = async (body: unknown, path = "/api/count") => (await handle(new Request(`https://site.example${path}`, { method: "POST", headers: { "user-agent": "Someone/1", "x-forwarded-for": "203.0.113.7" }, body: typeof body === "string" ? body : JSON.stringify(body) }))).status;
  return { ...store, handle, post };
}

describe("an event", () => {
  test("every combination of the lists passes, and nothing of it is lost", () => {
    for (const [name, list] of Object.entries(EVENTS)) {
      for (const screen of SCREENS) {
        for (const detail of list.length > 0 ? list : [undefined]) {
          const event = { name, screen, build: BUILD, ...(detail ? { detail } : {}) } as CountEvent;
          expect(readEvent(event)).toEqual(event);
        }
      }
    }
    expect(readEvent(crash)).toEqual(crash);
  });

  test("anything else is refused: an unknown word, a missing or an extra field, words in a place", () => {
    const bad: unknown[] = [
      undefined,
      null,
      "raised",
      [raised],
      {},
      { ...raised, name: "raised2" },
      { ...raised, name: "constructor" },
      { ...raised, screen: "/12" },
      { ...raised, screen: undefined },
      { ...raised, build: "0123456789AB" },
      { ...raised, build: `${BUILD}0` },
      { ...raised, detail: "TypeError" },
      { ...raised, place: crash.place },
      { ...raised, hand: "12" },
      { ...raised, session: 1 },
      { ...crash, detail: undefined },
      { ...crash, detail: "Cannot read properties of undefined" },
      ...["index.js:1:2", "https://site.example/assets/a.js:1:2", "assets/a.js:0:2", "assets/a.js:1:2 ", "assets/a.js:1:2\n", "assets/../a.js:1:2", "assets/a.js#key:1:2", `assets/${"a".repeat(81)}.js:1:2`, "assets/a.js:1:12345678", 7].map((place) => ({ ...crash, place })),
    ];
    for (const value of bad) expect({ value, read: readEvent(value) }).toEqual({ value, read: undefined });
  });
});

describe("the server", () => {
  test("adds one to a counter of the day and keeps nothing else of the request", async () => {
    const { post, days, kept, ends } = server();
    expect([await post(raised), await post(raised), await post(crash)]).toEqual([204, 204, 204]);
    expect([...days.keys()]).toEqual([dayKey(DAY)]);
    expect(kept(dayKey(DAY))).toEqual({ "raised|||raise|": 2, [`crash|TypeError|${SCRIPT}:1:2345|hand|${BUILD}`]: 1 });
    expect([...ends]).toEqual([[dayKey(DAY), Date.parse("2028-01-18T00:00:00Z") / 1_000]]);
  });

  test("a counter names the build for a crash alone, and no screen for a login", () => {
    const own = { build: BUILD, scripts: [SCRIPT] };
    for (const [name, list] of Object.entries(EVENTS)) {
      const event = { name, screen: "raise", build: BUILD, ...(list.length > 0 ? { detail: list[0] } : {}) } as CountEvent;
      const member = memberOf(event, own);
      expect({ name, build: member.includes(BUILD), screen: member.endsWith("raise|") || member.endsWith(`raise|${BUILD}`) }).toEqual({ name, build: name === "crash", screen: name !== "logged-in" });
    }
    expect(memberOf({ name: "logged-in", screen: "give", build: BUILD, detail: "passkey" }, own)).toBe("logged-in|passkey|||");
  });

  test("answers with nothing, whatever it counted", async () => {
    const { handle } = server();
    const answer = await handle(new Request("https://site.example/api/count", { method: "POST", body: JSON.stringify(raised) }));
    expect({ status: answer.status, body: await answer.text(), headers: answer.headers.toJSON() }).toEqual({ status: 204, body: "", headers: { "cache-control": "no-store" } });
  });

  test("a crash of another build is \"older\", and its place or a script this build has not is not kept", async () => {
    const { post, kept } = server();
    await post({ ...crash, build: "ffffffffffff" });
    await post({ ...crash, place: "assets/evil-1.js:1:2" });
    expect(kept(dayKey(DAY))).toEqual({ "crash|TypeError||hand|older": 1, [`crash|TypeError||hand|${BUILD}`]: 1 });
  });

  test("whatever is sent, a day takes so many events, and a full one is asked of the store once", async () => {
    let asked = 0;
    let now = NOW;
    const store = memoryStore();
    const { post } = server({ now: () => now, store: (...args) => (asked++, store.command(...args)) });
    for (let column = 1; column <= MAX_EVENTS; column++) expect(await post({ ...crash, place: `${SCRIPT}:1:${column}` })).toBe(204);
    expect([await post(raised), await post(raised), await post(crash)]).toEqual([429, 429, 429]);
    expect([asked, Object.keys(store.kept(dayKey(DAY))).length]).toEqual([MAX_EVENTS + 1, MAX_EVENTS]);
    // The texts have a room of their own, and the next day has its own.
    expect(await post(detailsText(details), "/api/count/details")).toBe(204);
    now += 86_400_000;
    expect(await post(raised)).toBe(204);
  });

  test("a month of full days stays inside the free plan's commands, were those inside a script counted too", () => {
    const anEvent = 1 + (ADD.match(/'ZINCRBY'/g) ?? []).length;
    expect(anEvent).toBe(3);
    expect(31 * (anEvent * (MAX_EVENTS + MAX_DETAILS) + 2)).toBeLessThan(500_000);
  });

  test("refuses what is not an event, another method, another path and a long body", async () => {
    const { post, handle, days } = server();
    expect(await post({ ...raised, hand: "12" })).toBe(400);
    expect(await post("not JSON")).toBe(400);
    expect(await post("x".repeat(MAX_BODY + 1))).toBe(413);
    expect(await post(raised, "/api/count/other")).toBe(404);
    const get = await handle(new Request("https://site.example/api/count"));
    expect([get.status, get.headers.get("allow")]).toEqual([405, "POST"]);
    expect(days.size).toBe(0);
  });

  test("with no store answers 503, with one that fails 502", async () => {
    expect(await server({ store: undefined }).post(raised)).toBe(503);
    expect(await server({ store: () => Promise.reject(new Error("max requests limit exceeded")) }).post(raised)).toBe(502);
  });

  test("writes no log line", async () => {
    const said: unknown[] = [];
    const before = { log: console.log, error: console.error, warn: console.warn };
    Object.assign(console, { log: (...all: unknown[]) => said.push(all), error: (...all: unknown[]) => said.push(all), warn: (...all: unknown[]) => said.push(all) });
    try {
      const { post } = server();
      await post(raised);
      await post("not JSON");
      await post(detailsText(details), "/api/count/details");
      await server({ store: () => Promise.reject(new Error("down")) }).post(raised);
    } finally {
      Object.assign(console, before);
    }
    expect(said).toEqual([]);
  });
});

describe("the details of a crash", () => {
  test("the text reads back as what it was written from", () => {
    for (const one of [details, { ...details, words: "" }, { ...details, places: [] }, { ...details, browser: "Another browser" }, ...ERROR_CLASSES.map((error) => ({ ...details, error }))]) expect(readDetails(detailsText(one))).toEqual(one);
    expect(detailsText(details)).toBe(`TypeError\n${SCRIPT}:1:2345\n${SCRIPT}:1:99\nbuild ${BUILD}\nChrome 143\n\nI pressed Thank\nand it fell`);
  });

  test("a text of any other shape is refused", () => {
    const text = detailsText(details);
    for (const bad of ["", "hello", text.replace("TypeError", "My error"), text.replace("Chrome 143", "Mozilla/5.0 (X11; Linux)"), text.replace(`build ${BUILD}`, "build x"), text.replace("\n\n", "\n"), `${text}${"x".repeat(500)}`, `${text}\u001b[2J`, detailsText({ ...details, words: "", places: Array.from({ length: 11 }, () => details.places[0]!) })]) {
      expect({ bad, read: readDetails(bad) }).toEqual({ bad, read: undefined });
    }
  });

  test("are kept for thirty days, so many a day, and then refused", async () => {
    const { post, kept, ends, days } = server();
    const text = detailsText(details);
    for (let i = 0; i < MAX_DETAILS; i++) expect(await post(text, "/api/count/details")).toBe(204);
    expect(await post(text, "/api/count/details")).toBe(429);
    expect(await post("anything", "/api/count/details")).toBe(400);
    expect(kept(detailsKey(DAY))).toEqual({ [text]: MAX_DETAILS });
    expect([...ends]).toEqual([[detailsKey(DAY), Date.parse("2027-01-13T00:00:00Z") / 1_000]]);
    expect([...days.keys()]).toEqual([detailsKey(DAY)]);
  });
});
