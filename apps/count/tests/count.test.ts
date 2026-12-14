import { describe, expect, test } from "bun:test";

import { countFunction, MAX_BODY, type CountConfig } from "../src/count.ts";
import { detailsText, ERROR_CLASSES, EVENTS, readDetails, readEvent, SCREENS, type CountEvent, type Details } from "../src/shape.ts";
import { dayKey, detailsKey, KEEP_COUNTS_DAYS, KEEP_DETAILS_DAYS, MAX_DETAILS, MAX_FIELDS } from "../src/store.ts";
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
    let passed = 0;
    for (const [name, list] of Object.entries(EVENTS)) {
      for (const screen of SCREENS) {
        for (const detail of list.length > 0 ? list : [undefined]) {
          const event = { name, screen, build: BUILD, ...(detail ? { detail } : {}) } as CountEvent;
          expect(readEvent(event)).toEqual(event);
          passed++;
        }
      }
    }
    // The most a build can add to a day without places: these for itself and as many for "older".
    expect(passed * 2).toBeLessThan(MAX_FIELDS);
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
    const { post, hashes, lists, lives } = server();
    expect([await post(raised), await post(raised), await post(crash)]).toEqual([204, 204, 204]);
    expect(Object.fromEntries([...hashes].map(([key, hash]) => [key, Object.fromEntries(hash)]))).toEqual({
      [`ahand:count:${DAY}`]: { [`raised|||raise|${BUILD}`]: 2, [`crash|TypeError|${SCRIPT}:1:2345|hand|${BUILD}`]: 1 },
    });
    expect(lists.size).toBe(0);
    expect([...lives]).toEqual([[dayKey(DAY), KEEP_COUNTS_DAYS * 86_400]]);
  });

  test("answers with nothing, whatever it counted", async () => {
    const { handle } = server();
    const answer = await handle(new Request("https://site.example/api/count", { method: "POST", body: JSON.stringify(raised) }));
    expect({ status: answer.status, body: await answer.text(), headers: answer.headers.toJSON() }).toEqual({ status: 204, body: "", headers: { "cache-control": "no-store" } });
  });

  test("another build is \"older\", and its place or a script this build has not is not kept", async () => {
    const { post, hashes } = server();
    await post({ ...crash, build: "ffffffffffff" });
    await post({ ...crash, place: "assets/evil-1.js:1:2" });
    expect([...hashes.get(dayKey(DAY))!.keys()]).toEqual(["crash|TypeError||hand|older", `crash|TypeError||hand|${BUILD}`]);
  });

  test("whatever is sent, a day holds no more than the lists and its room for places", async () => {
    const { post, hashes } = server();
    for (let column = 1; column <= MAX_FIELDS + 50; column++) await post({ ...crash, place: `${SCRIPT}:1:${column}` });
    const day = hashes.get(dayKey(DAY))!;
    expect(day.size).toBe(MAX_FIELDS + 1);
    expect(day.get(`crash|TypeError||hand|${BUILD}`)).toBe(50);
    // A place it has already, and everything of the lists, still count.
    await post({ ...crash, place: `${SCRIPT}:1:1` });
    await post(raised);
    expect([day.get(`crash|TypeError|${SCRIPT}:1:1|hand|${BUILD}`), day.get(`raised|||raise|${BUILD}`)]).toEqual([2, 1]);
  });

  test("refuses what is not an event, another method, another path and a long body", async () => {
    const { post, handle, hashes } = server();
    expect(await post({ ...raised, hand: "12" })).toBe(400);
    expect(await post("not JSON")).toBe(400);
    expect(await post("x".repeat(MAX_BODY + 1))).toBe(413);
    expect(await post(raised, "/api/count/other")).toBe(404);
    const get = await handle(new Request("https://site.example/api/count"));
    expect([get.status, get.headers.get("allow")]).toEqual([405, "POST"]);
    expect(hashes.size).toBe(0);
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
    const { post, lists, lives, hashes } = server();
    const text = detailsText(details);
    for (let i = 0; i < MAX_DETAILS; i++) expect(await post(text, "/api/count/details")).toBe(204);
    expect(await post(text, "/api/count/details")).toBe(429);
    expect(await post("anything", "/api/count/details")).toBe(400);
    expect(lists.get(detailsKey(DAY))).toEqual(Array.from({ length: MAX_DETAILS }, () => text));
    expect([...lives]).toEqual([[detailsKey(DAY), KEEP_DETAILS_DAYS * 86_400]]);
    expect(hashes.size).toBe(0);
  });
});
