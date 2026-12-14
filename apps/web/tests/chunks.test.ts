import { expect, test } from "bun:test";

import { chunksOf } from "../chunks.ts";

/** A small app: what each module imports, and after the bar what it loads later. */
const MODULES: Record<string, string> = {
  "/w/src/main.tsx": "/w/src/routes.ts /w/src/i18n.ts /w/node_modules/react/index.js",
  "/w/src/i18n.ts": "\0virtual:ahand-config",
  "/w/src/routes.ts": "| /w/src/screens/landing/index.tsx /w/src/screens/raise/index.tsx /w/src/screens/give/index.tsx /w/src/wallet/state.ts /w/node_modules/sdk/index.js",
  "/w/src/screens/landing/index.tsx": "/w/src/here.ts /w/src/i18n.ts /w/src/only-landing.ts",
  "/w/src/screens/raise/index.tsx": "/w/src/here.ts /w/src/money.ts /w/src/only-raise.ts /w/node_modules/viem/index.js",
  "/w/src/screens/give/index.tsx": "/w/src/money.ts /w/node_modules/viem/index.js",
  "/w/src/wallet/state.ts": "| /w/src/wallet/privy-host.tsx /w/src/wallet/dev.ts",
  "/w/src/wallet/privy-host.tsx": "/w/src/only-raise.ts /w/src/privy-look.ts",
  "/w/src/wallet/dev.ts": "/w/src/privy-look.ts",
};
const graph = (id: string) => {
  const [now = "", later = ""] = (MODULES[id] ?? "").split("|");
  const list = (text: string) => text.split(" ").filter(Boolean);
  return { importedIds: list(now), dynamicallyImportedIds: list(later) };
};

test("the app's own modules go into the files that a page asks for once", () => {
  const chunk = chunksOf("/w/src/main.tsx", graph);
  expect(Object.fromEntries(["/w/src/main.tsx", "/w/src/routes.ts", "\0virtual:ahand-config", "/w/src/here.ts", "/w/src/money.ts"].map((id) => [id, chunk(id)]))).toEqual({
    "/w/src/main.tsx": null, // it starts the app: no file that others import may carry it
    "/w/src/routes.ts": "app",
    "\0virtual:ahand-config": "app",
    "/w/src/here.ts": "app", // the start page needs it too, and loads no `shared`
    "/w/src/money.ts": "shared",
  });
});

test("a module one screen needs, a library, and what only Privy or the dev wallet needs are left to the bundler", () => {
  const chunk = chunksOf("/w/src/main.tsx", graph);
  for (const id of ["/w/src/only-landing.ts", "/w/src/only-raise.ts", "/w/src/privy-look.ts", "/w/src/wallet/dev.ts", "/w/node_modules/viem/index.js", "/w/node_modules/react/index.js"]) expect(chunk(id), id).toBeNull();
});
