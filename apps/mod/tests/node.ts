/**
 * A JSON-RPC node and a silent relay on this machine, remembering what they were asked: for the
 * tests of the enclave image's scripts and of a start from its compose.
 */
import { encodeAbiParameters, toFunctionSelector, zeroAddress, zeroHash, type Address, type Hex } from "viem";

const sel = (signature: string) => toFunctionSelector(signature);
const word = (address: Address) => encodeAbiParameters([{ type: "address" }], [address]);

export interface Seen {
  methods: string[];
  /** `to` of every eth_call. */
  calls: string[];
}

/**
 * Starts a node of chain `chainId`. `code` lists the addresses with code; `core`, `usdc` and
 * `reader` are what a guard factory's core(), measure() and NAMES() answer; `balance` is every
 * account's. The same port takes a relay's WebSocket and says nothing on it.
 */
export function node(o: { chainId: number; code?: Address[]; reader?: Address; core?: Address; usdc?: Address; balance?: bigint }) {
  const seen: Seen = { methods: [], calls: [] };
  const answer = (method: string, params: unknown[]): unknown => {
    seen.methods.push(method);
    if (method === "eth_chainId") return `0x${o.chainId.toString(16)}`;
    if (method === "eth_blockNumber") return "0x10";
    if (method === "eth_getBlockByNumber") return { number: "0x10", timestamp: "0x69000000", hash: zeroHash, parentHash: zeroHash, transactions: [] };
    if (method === "eth_getCode") return (o.code ?? []).some((a) => a.toLowerCase() === String(params[0]).toLowerCase()) ? "0x60" : "0x";
    if (method === "eth_getBalance") return `0x${(o.balance ?? 0n).toString(16)}`;
    if (method === "eth_call") {
      const call = params[0] as { to: string; data: Hex };
      seen.calls.push(call.to.toLowerCase());
      if (call.data.startsWith(sel("core()"))) return word(o.core!);
      if (call.data.startsWith(sel("measure()"))) return word(o.usdc!);
      if (call.data.startsWith(sel("NAMES()"))) return word(o.reader ?? zeroAddress);
      return "0x";
    }
    throw new Error(method);
  };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req, srv) {
      if (srv.upgrade(req)) return undefined;
      const body = (await req.json()) as { id: number; method: string; params: unknown[] };
      try {
        return Response.json({ jsonrpc: "2.0", id: body.id, result: answer(body.method, body.params) });
      } catch {
        return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "no such method" } });
      }
    },
    websocket: { message() {} },
  });
  return { seen, url: `http://127.0.0.1:${server.port}`, relay: `ws://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}
