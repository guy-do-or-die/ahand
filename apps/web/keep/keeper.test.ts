import { createHash } from "node:crypto";

import { describe, expect, test } from "bun:test";

import { GONE_MS, answer, forgetAll, fromKept, keepBuild, newestKept, type KeepDeps } from "./keeper";
import { MARK_PATH, SHA_HEADER, setName } from "./logic";

/** Cache Storage with what the keeper uses of it: named sets of path → answer. */
function store() {
  const sets = new Map<string, Map<string, Response>>();
  const pathOf = (key: RequestInfo | URL) => new URL(typeof key === "string" ? key : key instanceof URL ? key.href : key.url, "http://site.test").pathname;
  const open = (name: string) => {
    if (!sets.has(name)) sets.set(name, new Map());
    const set = sets.get(name)!;
    return {
      match: async (key: RequestInfo | URL) => set.get(pathOf(key))?.clone(),
      put: async (key: RequestInfo | URL, response: Response) => void set.set(pathOf(key), response),
    } as unknown as Cache;
  };
  const caches = { keys: async () => [...sets.keys()], open: async (name: string) => open(name), delete: async (name: string) => sets.delete(name) } as unknown as CacheStorage;
  return { sets, caches };
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** A site: its files, the record that names them, and how many times each path was asked for. */
function site(built: Record<string, string>, hash: string, extra: Record<string, unknown> = {}) {
  const files = { ...built };
  const asked: string[] = [];
  const record = { hash, files: Object.entries(files).map(([path, text]) => ({ path, sha256: sha(text), bytes: text.length })), ...extra };
  let up = true;
  const serve = async (input: Request | string): Promise<Response> => {
    const path = new URL(typeof input === "string" ? input : input.url, "http://site.test").pathname;
    asked.push(path);
    if (!up) throw new TypeError("no route to the site");
    if (path === "/build.json") return Response.json(record);
    const text = files[path.slice(1)] ?? (path.slice(path.lastIndexOf("/") + 1).includes(".") ? undefined : files["index.html"]);
    return text === undefined ? new Response("not found", { status: 404 }) : new Response(text, { headers: { "content-type": "text/plain", "content-encoding": "gzip" } });
  };
  return { asked, record, files, serve, down: () => (up = false), back: () => (up = true) };
}

function deps(caches: CacheStorage, fetch: KeepDeps["fetch"], more: Partial<KeepDeps> = {}): KeepDeps {
  let clock = 1_000;
  return {
    caches,
    fetch,
    digest: async (bytes) => createHash("sha256").update(new Uint8Array(bytes)).digest().buffer as ArrayBuffer,
    now: () => clock++,
    savingData: () => false,
    gone: { until: 0 },
    ...more,
  };
}

const H1 = "1".repeat(64);
const H2 = "2".repeat(64);
const BUILD_1 = { "index.html": "<p>one</p>", "assets/app-1.js": "one()", "assets/font.woff2": "font" };
const BUILD_2 = { "index.html": "<p>two</p>", "assets/app-2.js": "two()", "assets/font.woff2": "font" };
const get = (path: string) => new Request(`http://site.test${path}`);

describe("keeping a build", () => {
  test("every file the record names is stored under its path, and the set says what it holds", async () => {
    const { sets, caches } = store();
    const one = site(BUILD_1, H1);
    expect(await keepBuild(deps(caches, one.serve))).toBe("kept");
    const set = sets.get(setName(H1))!;
    expect([...set.keys()].sort()).toEqual(["/.ahand-kept", "/assets/app-1.js", "/assets/font.woff2", "/build.json", "/index.html"]);
    // The record itself is kept as it was read, so the build can still be named with the server gone.
    expect(await set.get("/build.json")!.clone().json()).toEqual(one.record);
    expect(await set.get("/assets/app-1.js")!.clone().text()).toBe("one()");
    expect(set.get("/index.html")!.headers.get(SHA_HEADER)).toBe(sha("<p>one</p>"));
    expect(set.get("/index.html")!.headers.has("content-encoding")).toBe(false);
    expect(await newestKept(caches)).toEqual({ hash: H1, files: 3, bytes: 19, at: expect.any(Number) });
  });

  test("the copy people download, which the record names, is not stored", async () => {
    const { sets, caches } = store();
    const one = site({ ...BUILD_1, "ahand.html": "<p>the whole app</p>" }, H1, { copy: { file: "ahand.html" } });
    expect(await keepBuild(deps(caches, one.serve))).toBe("kept");
    expect(sets.get(setName(H1))!.has("/ahand.html")).toBe(false);
    expect(one.asked).not.toContain("/ahand.html");
  });

  test("a build already kept whole costs one look at the record", async () => {
    const { caches } = store();
    const one = site(BUILD_1, H1);
    await keepBuild(deps(caches, one.serve));
    one.asked.length = 0;
    expect(await keepBuild(deps(caches, one.serve))).toBe("already");
    expect(one.asked).toEqual(["/build.json"]);
  });

  test("a file whose bytes are not the record's stops the set: it answers no page", async () => {
    const { sets, caches } = store();
    const one = site(BUILD_1, H1);
    one.files["assets/app-1.js"] = "someone else's code";
    expect(await keepBuild(deps(caches, one.serve))).toBe("mismatch");
    expect(sets.get(setName(H1))!.has(MARK_PATH)).toBe(false);
    expect(await newestKept(caches)).toBeUndefined();
    expect(await fromKept(caches, "/thank", true)).toBeUndefined();
  });

  test("an unfinished set is finished on the next try without fetching what it holds", async () => {
    const { caches } = store();
    const one = site(BUILD_1, H1);
    let fail = true;
    const flaky: KeepDeps["fetch"] = async (input) => {
      const path = new URL(typeof input === "string" ? input : input.url, "http://site.test").pathname;
      if (fail && path === "/assets/font.woff2") return new Response("busy", { status: 503 });
      return one.serve(input);
    };
    expect(await keepBuild(deps(caches, flaky))).toBe("failed");
    fail = false;
    one.asked.length = 0;
    expect(await keepBuild(deps(caches, flaky))).toBe("kept");
    expect(one.asked).toEqual(["/build.json", "/assets/font.woff2"]);
  });

  test("the next build fetches only what changed, and the set before it stays", async () => {
    const { sets, caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve));
    const two = site(BUILD_2, H2);
    expect(await keepBuild(deps(caches, two.serve, { now: () => 5_000 }))).toBe("kept");
    expect(two.asked).toEqual(["/build.json", "/index.html", "/assets/app-2.js"]);
    expect([...sets.keys()].sort()).toEqual([setName(H1), setName(H2)]);
    expect((await newestKept(caches))!.hash).toBe(H2);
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
    expect(await newestKept(caches)).toEqual({ hash: H1, files: 3, bytes: 19, at: 3_000 });
    // With the server gone, the store answers with the build the site serves, not the one it left.
    one.down();
    const gone = deps(caches, one.serve, { now: () => 4_000 });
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

  test("forgetting removes every set and nothing else", async () => {
    const { sets, caches } = store();
    await keepBuild(deps(caches, site(BUILD_1, H1).serve));
    sets.set("someone-else", new Map());
    expect(await forgetAll(caches)).toBe(1);
    expect([...sets.keys()]).toEqual(["someone-else"]);
  });
});

describe("answering", () => {
  async function kept() {
    const { caches } = store();
    const one = site(BUILD_1, H1);
    const with1 = deps(caches, one.serve);
    await keepBuild(with1);
    return { caches, one, with1 };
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

  test("a host that answers every address with an error page: the kept page and files", async () => {
    const { caches } = await kept();
    const parked = deps(caches, async () => new Response("parked", { status: 404 }));
    expect(await (await answer(parked, get("/thank"), { page: true })).text()).toBe("<p>one</p>");
    expect(await (await answer(parked, get("/assets/app-1.js"), { page: false })).text()).toBe("one()");
    // An error page is an answer: the server is not taken as gone, so the next page asks it again.
    expect(parked.gone.until).toBe(0);
  });

  test("a server that takes too long: the kept answer after the limit", async () => {
    const { caches } = await kept();
    const slow = deps(caches, () => new Promise<Response>(() => undefined));
    const page = await answer(slow, get("/thank"), { page: true, limitMs: 5 });
    expect(await page.text()).toBe("<p>one</p>");
  });

  test("once the server did not answer, files come from the store at once, and a page still asks the server", async () => {
    const { one, with1 } = await kept();
    one.down();
    await answer(with1, get("/thank"), { page: true });
    one.asked.length = 0;
    await answer(with1, get("/assets/app-1.js"), { page: false });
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
    const with2 = deps(caches, two.serve, { now: () => 9_000 });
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
    expect(await fromKept(with1.caches, "/exit.html", true)).toBeUndefined();
  });
});
