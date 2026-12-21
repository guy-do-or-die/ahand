import { bytesToHex, hexToBytes, keccak256, stringToBytes, type Hex } from "viem";

/**
 * Random choices that repeat: the same label gives the same choices on every machine (xoshiro128**,
 * its state the hash of the label). For tests only, never for a key that holds anything.
 */
export class Chance {
  private readonly state: Uint32Array;

  constructor(label: string) {
    const bytes = hexToBytes(keccak256(stringToBytes(label)));
    this.state = new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + 16));
  }

  private next(): number {
    const s = this.state as Uint32Array & Record<0 | 1 | 2 | 3, number>;
    const turned = Math.imul(s[1], 5);
    const out = Math.imul((turned << 7) | (turned >>> 25), 9) >>> 0;
    const kept = s[1] << 9;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= kept;
    s[3] = (s[3] << 11) | (s[3] >>> 21);
    return out;
  }

  /** A whole number from `low` to `high`, both included. */
  int(low: number, high: number): number {
    return low + Math.floor((this.next() / 2 ** 32) * (high - low + 1));
  }

  /** True this often. */
  often(share: number): boolean {
    return this.next() / 2 ** 32 < share;
  }

  pick<T>(from: readonly T[]): T {
    return from[this.int(0, from.length - 1)]!;
  }

  /** One of the values, each as often as its weight says. */
  weighted<T>(from: readonly (readonly [number, T])[]): T {
    let left = (this.next() / 2 ** 32) * from.reduce((sum, [weight]) => sum + weight, 0);
    for (const [weight, value] of from) if ((left -= weight) < 0) return value;
    return from[from.length - 1]![1];
  }

  fill(bytes: Uint8Array): Uint8Array {
    for (let at = 0; at < bytes.length; ++at) bytes[at] = this.next() >>> 24;
    return bytes;
  }

  hex(bytes: number): Hex {
    return bytesToHex(this.fill(new Uint8Array(bytes)));
  }

  /** A number of up to `bits` bits, small ones as likely as large ones. */
  amount(bits: number): bigint {
    const size = this.int(1, bits);
    return BigInt(this.hex(Math.ceil(size / 8))) & ((1n << BigInt(size)) - 1n);
  }
}
