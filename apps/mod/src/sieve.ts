// The cheap, model-free stages of the mod's answer sieve (READER §7.4): size limits,
// the Hand/deadline gate, exact duplicates, the junk filter, and the public counters.
// Signature and fingerprint stages (S1, S4, S5) need keys and chains and live in the service.
import { createHash } from "node:crypto";

/**
 * S0 limits. The text limit holds the Give screen's 1 000 characters in any script (at most four
 * bytes each). The wrap limit holds such a text beside the longest give link the mod reads (4 096
 * characters) and both hidden facts, after the rumor, the seal and the wrap each pad, encrypt and
 * base64 it (about 20 KiB at worst): at 8 KiB a 1 000-character answer in Cyrillic was dropped unheard.
 */
export const LIMITS = {
  wrapBytes: 24 * 1024,
  textBytes: 4 * 1024,
  giveLinkChars: 4096,
  fieldChars: 32,
  routeHops: 8,
  wrapKind: 1059,
} as const;

/** Every reason an answer can be dropped. Public: none of them depends on a hidden value. */
export type DropReason = "size" | "route" | "commit" | "dup" | "late" | "junk";

export type Counts = { received: number; dropped: Record<DropReason, number> };

const INVISIBLE =
  /[­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]|\udb40[\udc00-\udfff]/g;

/** Canonical form for exact duplicates: NFKC, invisible and bidi marks removed, lower case, one space. */
export function canon(text: string): string {
  return text.normalize("NFKC").replace(INVISIBLE, "").toLowerCase().replace(/\s+/g, " ").trim();
}

// Cyrillic (Russian and Kazakh) to Latin, coarse, for matching only (never shown).
const TR: Record<string, string> = {
  а: "a", ә: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "i",
  к: "k", қ: "k", л: "l", м: "m", н: "n", ң: "n", о: "o", ө: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
  ұ: "u", ү: "u", ф: "f", х: "h", һ: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", і: "i", ь: "",
  э: "e", ю: "yu", я: "ya",
};

function foldChar(ch: string): string {
  const c = ch.normalize("NFKC").replace(INVISIBLE, "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  let out = "";
  for (const x of c) out += TR[x] ?? x;
  return out.replace(/[^a-z0-9]/g, " ");
}

/**
 * The folded text with, for every output character, the index of the input code unit it came from.
 * fold() and the redaction before the model (observe.ts) share this one function, so whatever the
 * field check matches the redaction removes.
 */
export function foldMap(text: string): { s: string; at: number[] } {
  let s = "";
  const at: number[] = [];
  let i = 0;
  for (const ch of text) {
    for (const o of foldChar(ch)) {
      if (o === " " && (s === "" || s.endsWith(" "))) continue;
      s += o;
      at.push(i);
    }
    i += ch.length;
  }
  if (s.endsWith(" ")) {
    s = s.slice(0, -1);
    at.pop();
  }
  return { s, at };
}

/** Script-folded text: Cyrillic and Kazakh to Latin, marks and punctuation dropped, one space. */
export function fold(text: string): string {
  return foldMap(text).s;
}

function sha256hex(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** S6 key: the canonical text and the canonical fields. Fields count, so a guess spray never collapses. */
export function exactKey(text: string, fields: Record<string, string> = {}): string {
  const f = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${canon(fields[k] ?? "")}`)
    .join("\n");
  return sha256hex(canon(text) + "\n\u0000\n" + f);
}

export type SizeInput = { wrapBytes: number; kind: number; text: string; fields: Record<string, string>; hops: number };

/** S0: true when the answer is within every limit. */
export function withinLimits(x: SizeInput): boolean {
  if (x.kind !== LIMITS.wrapKind) return false;
  if (x.wrapBytes > LIMITS.wrapBytes) return false;
  if (new TextEncoder().encode(x.text).length > LIMITS.textBytes) return false;
  if (!Number.isInteger(x.hops) || x.hops < 0 || x.hops > LIMITS.routeHops) return false;
  for (const v of Object.values(x.fields)) if (typeof v !== "string" || [...v].length > LIMITS.fieldChars) return false;
  return true;
}

export type GateInput = { linkHand: bigint; envelopeHand: bigint; ruleAccepted: boolean; block: bigint; deadline: bigint };

/** S2: the envelope and the link name the same Hand, its rule is accepted, and Base is before the deadline. */
export function gate(x: GateInput): "ok" | "route" | "late" {
  if (x.linkHand !== x.envelopeHand || !x.ruleAccepted) return "route";
  if (x.block >= x.deadline) return "late";
  return "ok";
}

const KEYBOARD_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "йцукенгшщзхъ", "фывапролджэ", "ячсмитьбю"];
const KEYBOARD_RUNS = new Set(KEYBOARD_ROWS.flatMap((r) => Array.from({ length: Math.max(0, r.length - 4) }, (_, i) => r.slice(i, i + 5))));

/** Mash: a run of five keys along a keyboard row, one letter four times, or a syllable said twice in a row. */
function mashed(raw: string): boolean {
  for (let i = 0; i + 5 <= raw.length; i++) if (KEYBOARD_RUNS.has(raw.slice(i, i + 5))) return true;
  return /(\p{L})\1{3,}/u.test(raw) || /^(\p{L}{2,4})\1+$/u.test(raw);
}

function wordlike(tok: string): boolean {
  if (/^\d{1,15}$/.test(tok)) return true;
  return /^[a-z]+$/.test(tok) && /[aeiouy]/.test(tok) && !/[^aeiouy]{6}/.test(tok);
}

/**
 * S8: junk by the share of word-like tokens (digits are normal). Words of scripts the folding does not
 * cover count as words. A short text is weighed by what it has: the facts travel in the fields.
 */
export function isJunk(text: string, fields: Readonly<Record<string, string>> = {}): boolean {
  const raw = canon(text).split(" ").filter(Boolean);
  if (raw.length === 0) return false;
  // nothing but punctuation, and no field to carry the facts
  if (!/[\p{L}\p{N}]/u.test(text)) return text.trim() !== "" && Object.values(fields).every((v) => fold(v) === "");
  let ok = 0;
  let n = 0;
  for (const r of raw) {
    if (mashed(r.replace(/[^\p{L}]/gu, ""))) {
      n++;
      continue;
    }
    const f = fold(r);
    if (f === "") {
      if (/\p{L}/u.test(r)) {
        ok++;
        n++;
      }
      continue; // pure punctuation or emoji: neither word nor junk
    }
    for (const t of f.split(" ")) {
      n++;
      if (wordlike(t)) ok++;
    }
  }
  if (n === 0) return false;
  return n < 3 ? ok === 0 : ok / n < 0.6;
}

/** Per-Hand sieve state in RAM: arrival order, first of every exact duplicate, and the public counters. */
export class HandSieve {
  private seq = 0;
  private first = new Map<string, number>();
  private copies = new Map<number, number>();
  readonly counts: Counts = { received: 0, dropped: { size: 0, route: 0, commit: 0, dup: 0, late: 0, junk: 0 } };

  receive(): void {
    this.counts.received++;
  }

  drop(why: DropReason): void {
    this.counts.dropped[why]++;
  }

  /** S6: the seq of the earlier answer this one duplicates (and counts the copy), or a fresh seq. */
  admit(key: string): { seq: number; dupOf?: number } {
    const f = this.first.get(key);
    if (f !== undefined) {
      this.copies.set(f, (this.copies.get(f) ?? 1) + 1);
      this.drop("dup");
      return { seq: f, dupOf: f };
    }
    const seq = ++this.seq;
    this.first.set(key, seq);
    return { seq };
  }

  /** How many identical answers arrived, the first included. */
  copiesOf(seq: number): number {
    return this.copies.get(seq) ?? 1;
  }
}
