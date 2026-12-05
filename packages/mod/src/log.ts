/**
 * The mod's only logger. It prints codes and numbers, never text: an answer, a rule, a hidden
 * value or a key must not reach the container's log, which the Phala account owner may read.
 *
 * A line is `<iso time> <CODE> [k=v ...]` where each value is a number, a boolean, a 0x hex string
 * of at most 66 characters (a hash, an address, a Hand id) or one of the codes below. Anything else
 * passed as a value is replaced by its type, so a mistaken call cannot leak.
 *
 * `guardProcess()` routes uncaught errors and rejections to a code too: their messages may quote
 * the input that caused them.
 */

export type LogCode =
  | "I_BOOT"
  | "I_KEYS"
  | "I_MODE"
  | "I_LISTEN"
  | "I_RELAY"
  | "I_INSTANCE"
  | "I_RULE"
  | "I_WRAP"
  | "I_HELD"
  | "I_PERSON_CHANGED"
  | "E_NO_MAINNET"
  | "E_MAINNET_READ"
  | "I_PICK"
  | "I_AWARD"
  | "I_THANKED"
  | "I_REVEAL"
  | "I_SPAWN"
  | "I_ENS"
  | "W_RELAY"
  | "W_INSTANCE"
  | "W_ENS"
  | "W_SPAWN"
  | "W_SPAWNER"
  | "I_SPAWNER"
  | "E_SPAWNER_MISMATCH"
  | "W_REVEAL"
  | "W_CHAIN"
  | "E_CONFIG"
  | "E_ENS_MISMATCH"
  | "E_RULE"
  | "E_RULE_HASH"
  | "E_PIPELINE"
  | "E_PICK"
  | "E_AWARD"
  | "E_ACI_RECEIPT"
  | "E_ATTEST"
  | "E_HTTP"
  | "E_UNCAUGHT"
  | "E_REJECTION";

export type LogValue = number | bigint | boolean | string | undefined;

/** Hex up to 32 bytes, or an UPPER_CASE code. No lowercase word passes: a hidden value could be one. */
const SAFE_STRING = /^(0x[0-9a-fA-F]{0,64}|[A-Z][A-Z0-9_]{0,39})$/;

/** What a value is printed as: numbers and booleans as they are, a short hex or code-like string as it is, anything else by its type. */
export function safeValue(value: LogValue): string {
  if (value === undefined) return "-";
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "boolean") return String(value);
  if (typeof value === "string" && SAFE_STRING.test(value)) return value;
  return `<${typeof value}>`;
}

let sink: (line: string) => void = (line) => process.stdout.write(`${line}\n`);

/** Replaces where lines go (tests). */
export function setLogSink(next: (line: string) => void): void {
  sink = next;
}

export function log(code: LogCode, fields: Record<string, LogValue> = {}): void {
  const parts = [new Date().toISOString(), code];
  for (const [key, value] of Object.entries(fields)) {
    if (!/^[a-zA-Z0-9_]{1,24}$/.test(key)) continue;
    parts.push(`${key}=${safeValue(value)}`);
  }
  sink(parts.join(" "));
}

/** A short code for an error: its name if it is a known kind, never its message. */
export function errorCode(error: unknown): string {
  if (error && typeof error === "object") {
    const e = error as { code?: unknown; name?: unknown };
    if (typeof e.code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(e.code)) return e.code.toUpperCase();
    if (typeof e.name === "string" && /^[A-Za-z0-9_]{1,40}$/.test(e.name)) return e.name.toUpperCase();
  }
  return typeof error === "object" ? "OBJECT" : "VALUE";
}

let guarded = false;

/** Uncaught errors print a code and the process goes on (the keys live only in this process). */
export function guardProcess(): void {
  if (guarded) return;
  guarded = true;
  process.on("uncaughtException", (error) => log("E_UNCAUGHT", { kind: errorCode(error) }));
  process.on("unhandledRejection", (error) => log("E_REJECTION", { kind: errorCode(error) }));
}
