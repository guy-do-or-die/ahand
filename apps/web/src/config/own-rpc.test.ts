import { describe, expect, test } from "bun:test";

import { parseConfig } from "./load";
import { isCopy, ownRpcProblem, withOwnRpc } from "./own-rpc";
import example from "./config.example.json";

describe("a kept copy's own network address", () => {
  test("https anywhere, plain http only on this machine, and nothing with a login or a fragment in it", () => {
    for (const fine of ["https://rpc.example", " https://rpc.example/v1/abc ", "http://127.0.0.1:8545", "http://localhost:8545"]) expect(ownRpcProblem(fine), fine).toBeUndefined();
    expect(ownRpcProblem("   ")).toBe("empty");
    for (const bad of ["rpc.example", "http://rpc.example", "ws://localhost:8545", "https://user:word@rpc.example", "https://rpc.example/#x", "javascript:alert(1)"]) expect(ownRpcProblem(bad), bad).toBe("bad");
  });

  test("stands first, with the build's own addresses after it and none of them twice", () => {
    const built = parseConfig(example);
    expect(withOwnRpc(built, undefined)).toBe(built);
    const own = withOwnRpc(built, "https://rpc.example");
    expect(own.chain.rpcUrls).toEqual(["https://rpc.example", ...built.chain.rpcUrls]);
    expect(withOwnRpc(built, `${built.chain.rpcUrls[0]}/`).chain.rpcUrls).toEqual([`${built.chain.rpcUrls[0]}/`, ...built.chain.rpcUrls.slice(1)]);
    // Only the addresses move: the contract, the network and the tokens are the build's.
    expect({ ...own, chain: { ...own.chain, rpcUrls: built.chain.rpcUrls } }).toEqual(built);
  });

  test("a page is a copy only by the mark in its head", () => {
    const page = (found: boolean) => ({ querySelector: (selector: string) => (found && selector === 'meta[name="ahand-copy"]' ? ({} as Element) : null) });
    expect(isCopy(page(true))).toBe(true);
    expect(isCopy(page(false))).toBe(false);
    expect(isCopy(undefined)).toBe(false);
  });
});
