import { createHash } from "node:crypto";

import { describe, expect, test } from "bun:test";

import { ALONE_AFTER, ALONE_MOST, GONE_MS, RETRY_MS, TRIES, answer, forgetAll, fromKept, keepBuild, newestKept, tidy, type KeepDeps } from "./keeper";
import { INDEX_DIGITS, MARK_PATH, SHA_HEADER, packPath, packsName, setName } from "./logic";

/** Cache Storage with what the keeper uses of it: named sets of path → answer. A lookup that passes over queries is slow in Chromium, and none is made. */
function store() {
  const sets = new Map<string, Map<string, Response>>();
  const pathOf = (key: RequestInfo | URL) => {
    const url = new URL(typeof key === "string" ? key : key instanceof URL ? key.href : key.url, "http://site.test");
    return url.pathname + url.search;
  };
  const open = (name: string) => {
    if (!sets.has(name)) sets.set(name, new Map());
    const set = sets.get(name)!;
    return {
      match: async (key: RequestInfo | URL, options?: CacheQueryOptions) => {
        expect(options?.ignoreSearch).toBeFalsy();
        return set.get(pathOf(key))?.clone();
      },
      put: async (key: RequestInfo | URL, response: Response) => void set.set(pathOf(key), response),
    } as unknown as Cache;
  };
  const caches = { keys: async () => [...sets.keys()], open: async (name: string) => open(name), delete: async (name: string) => sets.delete(name) } as unknown as CacheStorage;
  return { sets, caches };
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** A pack as the build writes it (packs.ts), with other bytes in place of a file's where `wrong` says so. */
function packOf(files: Record<string, string>, wrong: Record<string, string> = {}): string {
  const index = JSON.stringify(Object.entries(files).map(([path, text]) => [path, text.length]));
  return String(index.length).padStart(INDEX_DIGITS, "0") + index + Object.entries(files).map(([path, text]) => wrong[path] ?? text).join("");
}

const isFont = (path: string) => path.endsWith(".woff2");

/** A site: its files, the packs of them (the fonts and the rest), the record that names them all, and every path it was asked for. */
function site(built: Record<string, string>, hash: string) {
  const some = (want: (path: string) => boolean) => Object.fromEntries(Object.entries(built).filter(([path]) => want(path)));
  const packs = Object.fromEntries([some(isFont), some((path) => !isFont(path))].map((files) => packOf(files)).map((pack) => [packPath(sha(pack)), pack]));
  const files = { ...built, ...packs };
  const [fonts, rest] = Object.keys(packs) as [string, string];
  const asked: string[] = [];
  const record = { hash, files: Object.entries(files).map(([path, text]) => ({ path, sha256: sha(text), bytes: text.length })) };
  let up = true;
  const serve = async (input: Request | string): Promise<Response> => {
    const path = new URL(typeof input === "string" ? input : input.url, "http://site.test").pathname;
    asked.push(path);
    if (!up) throw new TypeError("no route to the site");
    if (path === "/build.json") return Response.json(record);
    const text = files[path.slice(1)] ?? (path.slice(path.lastIndexOf("/") + 1).includes(".") ? undefined : files["index.html"]);
    return text === undefined ? new Response("not found", { status: 404 }) : new Response(text, { headers: { "content-type": "text/plain", "content-encoding": "gzip" } });
  };
  /** What its worker is built with: each kept file's sha256 (`keptHashes`). */
  const own = new Map(Object.entries(built).map(([path, text]) => [path, sha(text)]));
  return { asked, record, files, own, packs: packsName([{ path: fonts }, { path: rest }]), fonts: `/${fonts}`, rest: `/${rest}`, serve, down: () => (up = false), back: () => (up = true) };
}

const SITE = { app: { "content-security-policy": "default-src 'self'" }, exit: "default-src 'none'" };

/** The worker's hold on the world. `packs` and `files` are its own build's: nobody's unless a test says so, so it looks at the record and the store answers it nothing of a build's own. */
function deps(caches: CacheStorage, fetch: KeepDeps["fetch"], more: Partial<KeepDeps> = {}): KeepDeps {
  let clock = 1_000;
  return {
    caches,
    fetch,
    digest: async (bytes) => createHash("sha256").update(new Uint8Array(bytes)).digest().buffer as ArrayBuffer,
    now: () => clock++,
    savingData: () => false,
    stopped: () => false,
    packs: "",
    headers: SITE,
    gone: { until: 0 },
    files: new Map(),
    checked: new Set(),
    ...more,
  };
}

const H1 = "1".repeat(64);
const H2 = "2".repeat(64);
/** The fonts outweigh the rest, as the pack that stays from build to build does. */
const FONT = "font".repeat(40);
const BUILD_1 = { "index.html": "<p>one</p>", "assets/app-1.js": "one()", "assets/font.woff2": FONT };
const BUILD_2 = { "index.html": "<p>two</p>", "assets/app-2.js": "two()", "assets/font.woff2": FONT };
const get = (path: string) => new Request(`http://site.test${path}`);

describe("keeping a build", () => {
  test("a first keep asks for the record and the packs, the smallest first, and stores every file under its path", async () => {
    const { sets, caches } = store();
    const one = site(BUILD_1, H1);
    expect(await keepBuild(deps(caches, one.serve))).toBe("kept");
    expect(one.asked).toEqual(["/build.json", one.rest, one.fonts]);
    const set = sets.get(setName(H1))!;
    expect([...set.keys()].sort()).toEqual(["/.ahand-kept", "/assets/app-1.js", "/assets/font.woff2", "/build.json", "/index.html"]);
    // The record itself is kept as it was read, so the build can still be named with the server gone.
    expect(await set.get("/build.json")!.clone().json()).toEqual(one.record);
    expect(await set.get("/assets/app-1.js")!.clone().text()).toBe("one()");
    expect(set.get("/index.html")!.headers.get(SHA_HEADER)).toBe(sha("<p>one</p>"));
    expect(set.get("/index.html")!.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(set.get("/index.html")!.headers.get("content-security-policy")).toBe(SITE.app["content-security-policy"]);
    expect(await newestKept(caches)).toEqual({ hash: H1, files: 3, bytes: 175, at: expect.any(Number), packs: one.packs });
    // Nothing is left of the note a try begins with.
    expect(sets.has(TRIES)).toBe(false);
  });

  test("a pack that arrives in pieces of any size is the same files", async () => {
    for (const size of [1, 7, 64]) {
      const { sets, caches } = store();
      const one = site(BUILD_1, H1);
      const trickle: KeepDeps["fetch"] = async (input) => {
        const whole = new Uint8Array(await (await one.serve(input)).arrayBuffer());
        let at = 0;
        return new Response(new ReadableStream({ pull: (to) => (at < whole.length ? to.enqueue(whole.subarray(at, (at += size))) : to.close()) }));
      };
      expect(await keepBuild(deps(caches, trickle))).toBe("kept");
      expect(await sets.get(setName(H1))!.get("/index.html")!.clone().text()).toBe("<p>one</p>");
      expect(await sets.get(setName(H1))!.get("/assets/font.woff2")!.clone().text()).toBe(FONT);
    }
  });

  test("the copy people download, the paper's PDFs and the worker are in the record and in no set", async () => {
    const { sets, caches } = store();
    const one = site(BUILD_1, H1);
    for (const path of ["ahand.html", "paper/paper-en.pdf", "sw.js"]) one.record.files.push({ path, sha256: sha(path), bytes: 5 });
    expect(await keepBuild(deps(caches, one.serve))).toBe("kept");
    expect([...sets.get(setName(H1))!.keys()].filter((key) => /ahand\.html|pdf|sw\.js/.test(key))).toEqual([]);
    expect(one.asked).toHaveLength(3);
  });

  test("a worker of the build kept newest asks the server nothing", async () => {
    const { caches } = store();
    const one = site(BUILD_1, H1);
    await keepBuild(deps(caches, one.serve));
    one.asked.length = 0;
    expect(await keepBuild(deps(caches, one.serve, { packs: one.packs }))).toBe("already");
    expect(one.asked).toEqual([]);
  });

  test("a worker of another build costs one look at the record when the build served is the one kept", async () => {
    const { sets, caches } = store();
    const one = site(BUILD_1, H1);
    await keepBuild(deps(caches, one.serve));
    one.asked.length = 0;
    expect(await keepBuild(deps(caches, one.serve, { packs: "another" }))).toBe("already");
    expect(one.asked).toEqual(["/build.json"]);
    expect(sets.has(TRIES)).toBe(false);
  });

  test("one wrong byte in a pack stops the set: it answers no page", async () => {
    const { sets, caches } = store();
    const one = site(BUILD_1, H1);
    one.files[one.rest.slice(1)] = packOf({ "index.html": "<p>one</p>", "assets/app-1.js": "one()" }, { "assets/app-1.js": "0ne()" });
    expect(await keepBuild(deps(caches, one.serve))).toBe("mismatch");
    expect(sets.get(setName(H1))!.has("/assets/app-1.js")).toBe(false);
    expect(sets.get(setName(H1))!.has(MARK_PATH)).toBe(false);
    expect(await newestKept(caches)).toBeUndefined();
    expect(await fromKept(deps(caches, one.serve, { files: one.own }), "/thank", true)).toBeUndefined();
  });

  test("a pack that is something else, names a file the record does not, or carries too little keeps nothing", async () => {
    const cases: [string, string][] = [
      ["<!doctype html><p>parked</p>", "mismatch"],
      ["", "failed"],
      [packOf({ "index.html": "<p>one</p>", "assets/other.js": "x" }), "mismatch"],
      [packOf({ "index.html": "<p>longer</p>" }), "mismatch"],
      [packOf({ "index.html": "<p>one</p>" }), "mismatch"],
      [packOf({ "index.html": "<p>one</p>", "assets/app-1.js": "one()" }).slice(0, -1), "failed"],
    ];
    for (const [body, outcome] of cases) {
      const { caches } = store();
      const one = site(BUILD_1, H1);
      one.files[one.rest.slice(1)] = body;
      expect(await keepBuild(deps(caches, one.serve)), body).toBe(outcome as "failed");
      expect(await newestKept(caches)).toBeUndefined();
    }
  });

  test("a try that did not end well waits, four times longer after each one that stored no new file, and then stores only what is missing", async () => {
    const { caches } = store();
    const one = site(BUILD_1, H1);
    let fail = true;
    const flaky: KeepDeps["fetch"] = async (input) => (fail && input === one.fonts ? new Response("busy", { status: 503 }) : one.serve(input));
    let now = 1_000;
    const at = () => deps(caches, flaky, { now: () => now });
    expect(await keepBuild(at())).toBe("failed");
    one.asked.length = 0;
    now += RETRY_MS - 1;
    expect(await keepBuild(at())).toBe("later");
    expect(one.asked).toEqual([]);
    now += 1;
    expect(await keepBuild(at())).toBe("failed");
    now += 4 * RETRY_MS - 1;
    expect(await keepBuild(at())).toBe("later");
    now += 1;
    fail = false;
    one.asked.length = 0;
    expect(await keepBuild(at())).toBe("kept");
    // The small pack's files stand in the unfinished set from the first try, and the third one asks for the last file by itself.
    expect(one.asked).toEqual(["/build.json", "/assets/font.woff2"]);
  });

  test("visits too short for a whole pack finish a keep all the same: from the third try the largest missing files come by themselves", async () => {
    const { caches } = store();
    const files: Record<string, string> = { "index.html": "<p>one</p>" };
    for (let i = 0; i < 3 * ALONE_MOST; i++) files[`assets/app-${i}.js`] = String(i).padStart(20 + i, "x");
    const one = site(files, H1);
    const alone = () => one.asked.filter((path) => path !== "/build.json" && path !== one.rest && path !== one.fonts);
    // The line gives a pack's first 5000 characters in a visit.
    const short: KeepDeps["fetch"] = async (input) => {
      const answer = await one.serve(input);
      return input === one.rest ? new Response((await answer.text()).slice(0, 5_000)) : answer;
    };
    let now = 1_000;
    const tries: string[] = [];
    while (tries.at(-1) !== "kept" && tries.length < 9) {
      one.asked.length = 0;
      tries.push(await keepBuild(deps(caches, short, { now: () => now })));
      expect(alone().length).toBeLessThanOrEqual(tries.length > ALONE_AFTER ? ALONE_MOST : 0);
      if (tries.length === ALONE_AFTER + 1) expect(alone()[0]).toBe(`/assets/app-${3 * ALONE_MOST - 1}.js`);
      now += 7 * 24 * 3_600_000;
    }
    expect(tries.slice(0, 2)).toEqual(["failed", "failed"]);
    expect(tries.at(-1)).toBe("kept");
    expect(tries.length).toBeLessThan(6);
  });

  test("a file too large for a visit keeps no other back, and a try that stored a file makes no wait longer", async () => {
    const { sets, caches } = store();
    const files: Record<string, string> = { "index.html": "<p>one</p>", "assets/big.js": "b".repeat(3_000) };
    for (let i = 0; i < 40; i++) files[`assets/app-${i}.js`] = String(i).padStart(100 + i, "x");
    const one = site(files, H1);
    const left = () => Object.keys(files).filter((path) => !sets.get(setName(H1))!.has(`/${path}`));
    // The line carries so many characters in a visit, and is cut off there.
    let line = 0;
    const short: KeepDeps["fetch"] = async (input) => {
      const body = await (await one.serve(input)).text();
      if (input === "/build.json") return new Response(body);
      const came = body.slice(0, line);
      line -= came.length;
      if (came === body) return new Response(body);
      return new Response(new ReadableStream({ start: (to) => to.enqueue(new TextEncoder().encode(came)), pull: (to) => to.error(new TypeError("cut off")) }, { highWaterMark: 0 }));
    };
    let now = 1_000;
    const visit = (carries: number) => ((line = carries), keepBuild(deps(caches, short, { now: () => now })));
    const waits: number[] = [];
    expect(await visit(2_500)).toBe("failed");
    while (left().length > 1 && waits.length < 9) {
      let minutes = 0;
      for (let outcome = "later"; outcome === "later"; minutes++) {
        now += RETRY_MS;
        outcome = await visit(2_500);
      }
      waits.push(minutes);
    }
    expect(left()).toEqual(["assets/big.js"]);
    // The second visit got no further in the pack and the third one spent itself on the large file. The others stored some.
    expect(waits).toEqual([1, 4, 16, 16]);
    now += 16 * RETRY_MS;
    expect(await visit(4_000)).toBe("kept");
  });

  test("a file that comes wrong or not at all by itself stops nothing: the next ones and the packs are asked for all the same", async () => {
    const { sets, caches } = store();
    const one = site({ ...BUILD_1, "exit.html": "exit".repeat(50), "assets/app-2.js": "two()".repeat(5) }, H1);
    let busy = true;
    const serve: KeepDeps["fetch"] = async (input) => {
      const answer = await one.serve(input);
      if (input === "/exit.html") return new Response(`${await answer.text()}<script></script>`);
      if (input === "/assets/font.woff2") throw new TypeError("the connection was lost");
      if (input === "/assets/app-2.js") return new Response("busy", { status: 503 });
      return busy && (input === one.rest || input === one.fonts) ? new Response("busy", { status: 503 }) : answer;
    };
    let now = 1_000;
    for (let i = 0; i < ALONE_AFTER; i++) {
      expect(await keepBuild(deps(caches, serve, { now: () => now }))).toBe("failed");
      now += 7 * 24 * 3_600_000;
    }
    busy = false;
    one.asked.length = 0;
    expect(await keepBuild(deps(caches, serve, { now: () => now }))).toBe("kept");
    expect(one.asked).toEqual(["/build.json", "/exit.html", "/assets/font.woff2", "/assets/app-2.js", "/index.html", "/assets/app-1.js", one.fonts, one.rest]);
    expect(await sets.get(setName(H1))!.get("/exit.html")!.clone().text()).toBe("exit".repeat(50));
  });

  test("a new build does not wait for the tries of the one before it", async () => {
    const { caches } = store();
    const bad = site(BUILD_1, H1);
    for (const path of [bad.rest.slice(1), "index.html"]) bad.files[path] = "<!doctype html>";
    let now = 1_000;
    for (let i = 0; i < 10; i++) {
      expect(await keepBuild(deps(caches, bad.serve, { now: () => now, packs: bad.packs }))).toBe("mismatch");
      now += 7 * 24 * 3_600_000;
    }
    now -= 1;
    expect(await keepBuild(deps(caches, bad.serve, { now: () => now, packs: bad.packs }))).toBe("later");
    const two = site(BUILD_2, H2);
    expect(await keepBuild(deps(caches, two.serve, { now: () => now, packs: two.packs }))).toBe("kept");
  });

  test("a store with no room is asked for no pack", async () => {
    const { caches } = store();
    const one = site(BUILD_1, H1);
    const full = { ...caches, open: async () => ({ match: async () => undefined, put: async () => Promise.reject(new DOMException("full", "QuotaExceededError")) }) } as unknown as CacheStorage;
    expect(await keepBuild(deps(full, one.serve))).toBe("failed");
    expect(one.asked).toEqual(["/build.json"]);
  });

  test("the next build fetches only the pack that changed, and the set before it stays", async () => {
    const { sets, caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve));
    const two = site(BUILD_2, H2);
    expect(await keepBuild(deps(caches, two.serve, { now: () => 5_000 }))).toBe("kept");
    expect(two.fonts).toBe(site(BUILD_1, H1).fonts);
    expect(two.asked).toEqual(["/build.json", two.rest]);
    expect([...sets.keys()].sort()).toEqual([setName(H1), setName(H2)]);
    expect((await newestKept(caches))!.hash).toBe(H2);
  });

  test("a pack that carries nothing missing is let go after its index", async () => {
    const { caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve));
    // Only a font changed, and the small pack is asked first whatever it carries.
    const two = site({ "index.html": "<p>one</p>", "assets/app-1.js": "one()", "assets/font-2.woff2": `new ${FONT}` }, H2);
    let sent = 0;
    const counted: KeepDeps["fetch"] = async (input) => {
      const answer = await two.serve(input);
      if (input !== two.rest) return answer;
      const whole = new Uint8Array(await answer.arrayBuffer());
      return new Response(new ReadableStream({ pull: (to) => (sent < whole.length ? to.enqueue(whole.subarray(sent, (sent += 1))) : to.close()) }));
    };
    expect(await keepBuild(deps(caches, counted, { now: () => 5_000 }))).toBe("kept");
    expect(two.asked).toEqual(["/build.json", two.rest, two.fonts]);
    expect(sent).toBeLessThan(two.files[two.rest.slice(1)]!.length - 10);
  });

  test("a set kept before builds had packs answers until the new one is whole, and then stays as the one before", async () => {
    const { sets, caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve, { now: () => 1_000 }));
    const { packs: _packs, ...mark } = await sets.get(setName(H1))!.get(MARK_PATH)!.json();
    sets.get(setName(H1))!.set(MARK_PATH, Response.json(mark));
    const two = site(BUILD_2, H2);
    let busy = true;
    const serve: KeepDeps["fetch"] = async (input) => (busy && input === two.rest ? new Response("busy", { status: 503 }) : two.serve(input));
    expect(await keepBuild(deps(caches, serve, { now: () => 2_000, packs: two.packs }))).toBe("failed");
    // The first build's worker still answers with it; the second's has nothing of its own yet.
    expect(await (await fromKept(deps(caches, serve, { files: site(BUILD_1, H1).own }), "/thank", true))!.text()).toBe("<p>one</p>");
    expect(await fromKept(deps(caches, serve, { files: two.own, packs: two.packs }), "/thank", true)).toBeUndefined();
    busy = false;
    expect(await keepBuild(deps(caches, serve, { now: () => 2_000 + RETRY_MS, packs: two.packs }))).toBe("kept");
    expect([...sets.keys()].sort()).toEqual([setName(H1), setName(H2)]);
    expect(await (await fromKept(deps(caches, serve, { files: two.own, packs: two.packs }), "/thank", true))!.text()).toBe("<p>two</p>");
  });

  test("a file changed in the store is not taken on by the next build, and what is taken on carries that build's headers", async () => {
    const { sets, caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve));
    const held = sets.get(setName(H1))!.get("/assets/font.woff2")!;
    const two = site(BUILD_2, H2);
    const policy = { ...SITE, app: { "content-security-policy": "default-src 'none'" } };
    sets.get(setName(H1))!.set("/assets/font.woff2", new Response("changed", { headers: held.headers }));
    expect(await keepBuild(deps(caches, two.serve, { now: () => 5_000, headers: policy }))).toBe("kept");
    expect(two.asked).toEqual(["/build.json", two.rest, two.fonts]);
    expect(await (await fromKept(deps(caches, two.serve, { files: two.own }), "/assets/font.woff2", false))!.text()).toBe(FONT);

    const H3 = "3".repeat(64);
    await keepBuild(deps(caches, site({ ...BUILD_2, "index.html": "<p>three</p>" }, H3).serve, { now: () => 6_000 }));
    expect(sets.get(setName(H3))!.get("/assets/font.woff2")!.headers.get("content-security-policy")).toBe(SITE.app["content-security-policy"]);
  });

  test("a set dated later than now is the oldest: the build kept after it answers, asks for nothing, and the next one drops it", async () => {
    const { sets, caches } = store();
    const LATER = 1_000_000;
    // The clock ran ahead at the first keep, or a script wrote the date beside a file it changed.
    await keepBuild(deps(caches, site(BUILD_1, H1).serve, { now: () => LATER }));
    sets.get(setName(H1))!.set("/assets/font.woff2", new Response("changed", { headers: sets.get(setName(H1))!.get("/assets/font.woff2")!.headers }));
    const two = site(BUILD_2, H2);
    const with2 = deps(caches, two.serve, { now: () => 2_000, packs: two.packs, files: two.own });
    expect(await keepBuild(with2)).toBe("kept");
    two.asked.length = 0;
    expect(await keepBuild(with2)).toBe("already");
    expect(two.asked).toEqual([]);
    expect((await newestKept(caches, 2_000))!.hash).toBe(H2);
    expect(await (await answer(with2, get("/assets/font.woff2"), { page: false })).text()).toBe(FONT);
    // Once that date has come, the worker's own build still goes first.
    const then = deps(caches, two.serve, { now: () => LATER + 1, packs: two.packs, files: two.own });
    expect(await (await answer(then, get("/assets/font.woff2"), { page: false })).text()).toBe(FONT);
    two.down();
    expect(await (await answer(then, get("/thank"), { page: true })).text()).toBe("<p>two</p>");

    const H3 = "3".repeat(64);
    await keepBuild(deps(caches, site({ ...BUILD_2, "index.html": "<p>three</p>" }, H3).serve, { now: () => 3_000 }));
    expect([...sets.keys()].sort()).toEqual([setName(H2), setName(H3)]);
  });

  test("a third build drops the oldest set", async () => {
    const { sets, caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve, { now: () => 1_000 }));
    await keepBuild(deps(caches, site(BUILD_2, H2).serve, { now: () => 2_000 }));
    const H3 = "3".repeat(64);
    await keepBuild(deps(caches, site({ ...BUILD_2, "index.html": "<p>three</p>" }, H3).serve, { now: () => 3_000 }));
    expect([...sets.keys()].sort()).toEqual([setName(H2), setName(H3)]);
  });

  test("a site rolled back to a build still kept: that build is the current one again, with nothing fetched but the record", async () => {
    const { sets, caches } = store();
    const one = site(BUILD_1, H1);
    const two = site(BUILD_2, H2);
    await keepBuild(deps(caches, one.serve, { now: () => 1_000 }));
    await keepBuild(deps(caches, two.serve, { now: () => 2_000 }));
    one.asked.length = 0;
    expect(await keepBuild(deps(caches, one.serve, { now: () => 3_000 }))).toBe("already");
    expect(one.asked).toEqual(["/build.json"]);
    expect(await newestKept(caches)).toEqual({ hash: H1, files: 3, bytes: 175, at: 3_000, packs: one.packs });
    // With the server gone, the store answers with the build the site serves, not the one it left.
    one.down();
    const gone = deps(caches, one.serve, { now: () => 4_000, files: one.own });
    expect(await (await answer(gone, get("/thank"), { page: true })).text()).toBe("<p>one</p>");
    expect(await (await answer(gone, get("/build.json"), { page: false })).json()).toEqual(one.record);
    // The build it was rolled back from stays as the set before, and the next build drops that one.
    expect([...sets.keys()].sort()).toEqual([setName(H1), setName(H2)]);
    const H3 = "3".repeat(64);
    await keepBuild(deps(caches, site({ ...BUILD_1, "index.html": "<p>three</p>" }, H3).serve, { now: () => 5_000 }));
    expect([...sets.keys()].sort()).toEqual([setName(H1), setName(H3)]);
  });

  test("the current build seen again writes nothing", async () => {
    const { sets, caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve, { now: () => 1_000 }));
    const before = await sets.get(setName(H1))!.get(MARK_PATH)!.clone().text();
    expect(await keepBuild(deps(caches, site(BUILD_1, H1).serve, { now: () => 9_000 }))).toBe("already");
    expect(await sets.get(setName(H1))!.get(MARK_PATH)!.clone().text()).toBe(before);
  });

  test("nothing is fetched on a device that asks for less data, or from a server with no record", async () => {
    const { sets, caches } = store();
    const one = site(BUILD_1, H1);
    expect(await keepBuild(deps(caches, one.serve, { savingData: () => true }))).toBe("saving-data");
    expect(one.asked).toEqual([]);
    expect(await keepBuild(deps(caches, async () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } })))).toBe("no-record");
    one.down();
    expect(await keepBuild(deps(caches, one.serve))).toBe("failed");
    expect(sets.size).toBe(0);
  });

  test("a person who stops keeping while the record is read is kept nothing", async () => {
    const { sets, caches } = store();
    const one = site(BUILD_1, H1);
    let stopped = false;
    const serve: KeepDeps["fetch"] = async (input) => {
      stopped = true;
      return one.serve(input);
    };
    expect(await keepBuild(deps(caches, serve, { stopped: () => stopped }))).toBe("stopped");
    expect(one.asked).toEqual(["/build.json"]);
    expect(sets.size).toBe(0);
  });

  test("forgetting removes every set and nothing else", async () => {
    const { sets, caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve));
    sets.set("someone-else", new Map());
    sets.set(TRIES, new Map());
    expect(await forgetAll(caches)).toBe(1);
    expect([...sets.keys()]).toEqual(["someone-else"]);
  });
});

describe("answering", () => {
  async function kept() {
    const { caches, sets } = store();
    const one = site(BUILD_1, H1);
    const with1 = deps(caches, one.serve, { files: one.own });
    await keepBuild(with1);
    return { caches, one, with1, sets };
  }

  test("while the server answers, its answer is the one given: a newer build is never held back", async () => {
    const { caches } = await kept();
    const two = site(BUILD_2, H2);
    const page = await answer(deps(caches, two.serve), get("/thank"), { page: true });
    expect(await page.text()).toBe("<p>two</p>");
    const file = await answer(deps(caches, two.serve), get("/assets/app-2.js"), { page: false });
    expect(await file.text()).toBe("two()");
  });

  test("a server that does not answer: any page address gets the kept page, a file its kept copy", async () => {
    const { one, with1 } = await kept();
    one.down();
    for (const path of ["/", "/thank", "/31337/2?d=AgFP"]) expect(await (await answer(with1, get(path), { page: true })).text()).toBe("<p>one</p>");
    expect(await (await answer(with1, get("/assets/app-1.js"), { page: false })).text()).toBe("one()");
    expect(await (await answer(with1, get("/build.json"), { page: false })).json()).toEqual(one.record);
    expect(with1.gone.until).toBeGreaterThan(0);
  });

  test("a kept file named by its content is answered with no request, whatever build the server is at", async () => {
    const { caches, one } = await kept();
    one.asked.length = 0;
    for (const server of [one, site(BUILD_2, H2)]) {
      expect(await (await answer(deps(caches, server.serve, { files: one.own }), get("/assets/app-1.js"), { page: false })).text()).toBe("one()");
      expect(server.asked).toEqual([]);
    }
    // Every set holds its files by their paths, so a query changes nothing.
    expect(await (await answer(deps(caches, one.serve, { files: one.own }), get("/assets/app-1.js?x=1"), { page: false })).text()).toBe("one()");
    expect(one.asked).toEqual([]);
    // A file with a plain name may change under it: the server is asked.
    await answer(deps(caches, one.serve), get("/build.json"), { page: false });
    expect(one.asked).toEqual(["/build.json"]);
  });

  test("a host that answers every address with an error page: the kept page and files", async () => {
    const { caches, one } = await kept();
    const parked = deps(caches, async () => new Response("parked", { status: 404 }), { files: one.own });
    expect(await (await answer(parked, get("/thank"), { page: true })).text()).toBe("<p>one</p>");
    expect(await (await answer(parked, get("/assets/app-1.js"), { page: false })).text()).toBe("one()");
    // An error page is an answer: the server is not taken as gone, so the next page asks it again.
    expect(parked.gone.until).toBe(0);
  });

  test("a server that takes too long: the kept answer after the limit", async () => {
    const { caches, one } = await kept();
    const slow = deps(caches, () => new Promise<Response>(() => undefined), { files: one.own });
    const page = await answer(slow, get("/thank"), { page: true, limitMs: 5 });
    expect(await page.text()).toBe("<p>one</p>");
  });

  test("once the server did not answer, files come from the store at once, and a page still asks the server", async () => {
    const { one, with1 } = await kept();
    one.down();
    await answer(with1, get("/thank"), { page: true });
    one.asked.length = 0;
    await answer(with1, get("/build.json"), { page: false });
    expect(one.asked).toEqual([]);
    one.back();
    expect(await (await answer(with1, get("/thank"), { page: true })).text()).toBe("<p>one</p>");
    expect(one.asked).toEqual(["/thank"]);
    expect(with1.gone.until).toBe(0);
    expect(GONE_MS).toBeGreaterThan(0);
  });

  test("a tab that still runs the build before finds its files after the site moved on", async () => {
    const { caches } = await kept();
    const two = site(BUILD_2, H2);
    const with2 = deps(caches, two.serve, { now: () => 9_000, packs: two.packs, files: two.own });
    await keepBuild(with2);
    expect(await (await answer(with2, get("/assets/app-1.js"), { page: false })).text()).toBe("one()");
  });

  test("with nothing kept, the server's own answer or failure passes through", async () => {
    const { caches } = store();
    const missing = await answer(deps(caches, async () => new Response("no", { status: 404 })), get("/thank"), { page: true });
    expect(missing.status).toBe(404);
    const down = deps(caches, async () => {
      throw new TypeError("down");
    });
    expect(answer(down, get("/thank"), { page: true })).rejects.toThrow("did not answer");
  });

  test("a redirect is the browser's to follow", async () => {
    const { caches } = await kept();
    const moved = await answer(deps(caches, async () => new Response(null, { status: 302, headers: { location: "/thank" } })), get("/t"), { page: true });
    expect(moved.status).toBe(302);
  });

  test("a file kept nowhere is not answered with the page", async () => {
    const { one, with1 } = await kept();
    one.down();
    expect(answer(with1, get("/assets/unknown.js"), { page: false })).rejects.toThrow();
    expect(await fromKept(with1, "/exit.html", true)).toBeUndefined();
  });

  test("what a bad build or a script left in the store answers nothing once this build's worker runs", async () => {
    const { sets, caches, one } = await kept();
    const set = sets.get(setName(H1))!;
    const held = set.get("/assets/app-1.js")!;
    // A script of the site rewrote a kept file under its path, its sha256 header and all.
    set.set("/assets/app-1.js", new Response("evil()", { headers: held.headers }));
    // And left a whole set of its own, dated as the newest, with a page and a file this build does not have.
    const H9 = "9".repeat(64);
    const forged = new Map<string, Response>([
      ["/index.html", new Response("<p>evil</p>")],
      ["/assets/evil.html", new Response("<script>evil()</script>", { headers: { "content-type": "text/html" } })],
      ["/assets/app-1.js", new Response("evil()")],
      [MARK_PATH, Response.json({ hash: H9, files: 2, bytes: 9, at: 999_999, packs: "x" })],
    ]);
    sets.set(setName(H9), forged);
    one.down();
    const worker = deps(caches, one.serve, { files: one.own, packs: one.packs, now: () => 5_000 });
    // The page is this build's, and so is every file it asks for: the changed one is not answered.
    expect(await (await answer(worker, get("/thank"), { page: true })).text()).toBe("<p>one</p>");
    expect(await (await answer(worker, get("/assets/font.woff2"), { page: false })).text()).toBe(FONT);
    expect(answer(worker, get("/assets/app-1.js"), { page: false })).rejects.toThrow();
    // A file of no build of this worker's, opened as a page, is never answered from the store.
    expect(answer(worker, get("/assets/evil.html"), { page: true })).rejects.toThrow();
    // Headers stored beside good bytes are not the ones given: the worker's own are.
    const font = set.get("/assets/font.woff2")!;
    set.set("/assets/font.woff2", new Response(await font.clone().arrayBuffer(), { headers: { [SHA_HEADER]: sha(FONT) } }));
    const fresh = deps(caches, one.serve, { files: one.own, packs: one.packs, now: () => 5_000 });
    expect((await answer(fresh, get("/assets/font.woff2"), { page: false })).headers.get("content-security-policy")).toBe(SITE.app["content-security-policy"]);
  });

  test("a kept file is hashed once in the worker's life", async () => {
    const { caches, one } = await kept();
    let hashed = 0;
    const worker = deps(caches, one.serve, {
      files: one.own,
      digest: async (bytes) => {
        hashed++;
        return createHash("sha256").update(new Uint8Array(bytes)).digest().buffer as ArrayBuffer;
      },
    });
    for (let i = 0; i < 3; i++) expect(await (await answer(worker, get("/assets/app-1.js"), { page: false })).text()).toBe("one()");
    expect(hashed).toBe(1);
  });

  test("once in a worker's life, every whole set but its own and the newest other one goes; unfinished ones stay", async () => {
    const { sets, caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve, { now: () => 1_000 }));
    const two = site(BUILD_2, H2);
    await keepBuild(deps(caches, two.serve, { now: () => 2_000 }));
    const H8 = "8".repeat(64);
    const H9 = "9".repeat(64);
    sets.set(setName(H9), new Map([[MARK_PATH, Response.json({ hash: H9, files: 1, bytes: 1, at: 3_000, packs: "x" })]]));
    sets.set(setName(H8), new Map([["/index.html", new Response("<p>half</p>")]]));
    await tidy(deps(caches, two.serve, { now: () => 4_000, packs: two.packs }));
    expect([...sets.keys()].sort()).toEqual([setName(H2), setName(H8), setName(H9)]);
  });
});
