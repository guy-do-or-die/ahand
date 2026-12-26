import { expect, test } from "bun:test";

import { startRelay } from "../relay.ts";

/** The stand's stand-in for the index of names the app asks (apps/web/src/names.ts). */
const MILA = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";

test("the relay answers a batch of names from its table, to any page, and nothing for an account it does not name", async () => {
  const relay = startRelay({ port: 0, log: () => {}, names: { [MILA]: { farcaster: "mila", ens: "mila.eth" } } });
  const ask = (ids: unknown) => fetch(`http://127.0.0.1:${relay.port}/ns/batch/${encodeURIComponent(typeof ids === "string" ? ids : JSON.stringify(ids))}`);
  try {
    const answer = await ask([`farcaster,${MILA}`, `ens,${MILA}`, `basenames,${MILA}`, "ens,0x00000000000000000000000000000000000000aa"]);
    expect(answer.headers.get("access-control-allow-origin")).toBe("*");
    expect((await answer.json()) as unknown).toEqual([
      { address: MILA, identity: "mila", platform: "farcaster", displayName: "mila", aliases: ["farcaster,mila", `farcaster,${MILA}`] },
      { address: MILA, identity: "mila.eth", platform: "ens", displayName: "mila.eth", aliases: ["ens,mila.eth", `ens,${MILA}`] },
    ]);
    expect((await (await ask("not a list")).json()) as unknown).toEqual([]);
  } finally {
    await relay.stop();
  }
});

test("a Farcaster account's number stands among its aliases, as the index writes it", async () => {
  const relay = startRelay({ port: 0, log: () => {}, names: { [MILA]: { farcaster: "mila", ens: "mila.eth", farcasterFid: 7 } } });
  try {
    const answer = await fetch(`http://127.0.0.1:${relay.port}/ns/batch/${encodeURIComponent(JSON.stringify([`farcaster,${MILA}`, `ens,${MILA}`]))}`);
    expect((await answer.json()) as unknown).toEqual([
      { address: MILA, identity: "mila", platform: "farcaster", displayName: "mila", aliases: ["farcaster,mila", `farcaster,${MILA}`, "farcaster,#7"] },
      { address: MILA, identity: "mila.eth", platform: "ens", displayName: "mila.eth", aliases: ["ens,mila.eth", `ens,${MILA}`] },
    ]);
  } finally {
    await relay.stop();
  }
});
