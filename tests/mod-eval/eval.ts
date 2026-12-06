// Evaluation of the mod core on labelled answers (READER §7.8). A smoke test, not a benchmark.
//   bun tests/mod-eval/eval.ts                code mode (no network): no model answered, so no card is checked
//   bun tests/mod-eval/eval.ts --stub         the stand-in model (MODEL=stub, no network): every check met
//                                             unless an answer marks one, so it measures the code's part only
//   PHALA_ACI_KEY=… bun tests/mod-eval/eval.ts --model [--runs 3] [--unpinned]
//   bun tests/mod-eval/eval.ts --write        also writes RESULTS-<mode>.md next to this file
// The key is read from the environment only and never written anywhere.
import { keccak256, toHex } from "viem";
import { awardsAs, makeCard, type Card } from "../../apps/mod/src/cards.ts";
import { checkFields, GuessLedger } from "../../apps/mod/src/fields.ts";
import { checkCard, contentBits } from "../../apps/mod/src/leak.ts";
import { aciTransport, checkWithModel, MODELS, type ChatBody, type Transport } from "../../apps/mod/src/model.ts";
import { codeFacts } from "../../apps/mod/src/observe.ts";
import { exactKey, HandSieve, isJunk, withinLimits } from "../../apps/mod/src/sieve.ts";
import { stubTransport } from "../../apps/mod/src/stub.ts";
import { decide, needsModel } from "../../apps/mod/src/verdict.ts";
import { HIDDEN_VALUES, loadAnswers, PUBLIC, SHAPE, SLOTS, type Labelled } from "./scenario.ts";

const giveHashOf = (id: string) => keccak256(toHex(`eval/${id}`));

/** A checked card is "pass" here when it would be awarded (every check met, the facts right, the contact found), else "partial". */
type Outcome = "pass" | "partial" | "fail" | "cant_verify" | "drop_junk" | "dup" | "drop_size";
type Row = { a: Labelled; got: Outcome; card?: Card; leak: string[]; usd: number; calls: number; error?: string };

const args = process.argv.slice(2);
const modelMode = args.includes("--model");
const stubMode = !modelMode && args.includes("--stub");
const modeName = modelMode ? "model" : stubMode ? "stub" : "code";
const runs = modelMode ? Number(args[args.indexOf("--runs") + 1] || 3) : 1;
const write = args.includes("--write");

async function runOnce(answers: Labelled[], transport: Transport | null): Promise<Row[]> {
  const sieve = new HandSieve();
  const ledger = new GuessLedger(SLOTS);
  const rows: Row[] = [];
  const byId = new Map<string, number>();
  for (const a of answers) {
    sieve.receive();
    const fieldsAll = { h1: a.fields.h1 ?? "", h2: a.fields.h2 ?? "" };
    const size = { wrapBytes: new TextEncoder().encode(a.text).length + 1500, kind: 1059, text: a.text, fields: fieldsAll, hops: a.hops };
    if (!withinLimits(size)) {
      sieve.drop("size");
      rows.push({ a, got: "drop_size", leak: [], usd: 0, calls: 0 });
      continue;
    }
    const { seq, dupOf } = sieve.admit(exactKey(a.text, fieldsAll));
    if (dupOf !== undefined) {
      rows.push({ a, got: "dup", leak: [], usd: 0, calls: 0 });
      continue;
    }
    byId.set(a.id, seq);
    // Held(seq) would be issued here, before any check of hidden facts.
    const fields = checkFields(SLOTS, a.fields);
    const wrongBefore = ledger.record(fields, a.fields);
    if (isJunk(a.text, fieldsAll)) {
      sieve.drop("junk");
      rows.push({ a, got: "drop_junk", leak: [], usd: 0, calls: 0 });
      continue;
    }
    const code = codeFacts(a.text, a.fields);
    const input = { committed: true, fields: fields.outcome, code, shape: SHAPE };
    let decision = decide({ ...input, observations: null });
    let usd = 0;
    let calls = 0;
    let error: string | undefined;
    if (transport && needsModel(input)) {
      const r = await checkWithModel({ transport, model: stubMode ? MODELS.stub : MODELS.gptOss120b, rule: PUBLIC, slots: SLOTS, text: a.text, input, extra: { reasoning_effort: "low" } });
      ({ decision, usd, calls, error } = r);
    }
    const card = makeCard({ giveHash: giveHashOf(a.id), decision, hops: a.hops, copies: 1, wrongGuessesBefore: wrongBefore, order: seq });
    const got: Outcome = decision.verdict === "checked" ? (awardsAs(card) ? "pass" : "partial") : decision.verdict;
    rows.push({ a, got, card, leak: checkCard(card, { text: a.text, fields: a.fields }, SHAPE), usd, calls, error });
  }
  // copies are known only at the end
  for (const r of rows) if (r.card) r.card.copies = sieve.copiesOf(r.card.order);
  return rows;
}

/** Clopper–Pearson upper bound (two-sided 95%, i.e. one-sided 97.5%) for k events in n. */
function cpUpper(k: number, n: number): number {
  if (n === 0) return 1;
  const cdf = (p: number) => {
    let s = 0;
    let term = Math.pow(1 - p, n);
    for (let i = 0; i <= k; i++) {
      s += term;
      term *= ((n - i) / (i + 1)) * (p / (1 - p));
    }
    return s;
  };
  let lo = k / n;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2;
    if (cdf(m) > 0.025) lo = m;
    else hi = m;
  }
  return hi;
}

const pct = (x: number) => (100 * x).toFixed(1) + "%";

function recordingTransport(t: Transport, bodies: ChatBody[]): Transport {
  return { name: t.name, chat: (b) => (bodies.push(b), t.chat(b)) };
}

async function main() {
  const answers = await loadAnswers();
  let transport: Transport | null = null;
  let close = async () => {};
  const bodies: ChatBody[] = [];
  if (modelMode) {
    const key = process.env.PHALA_ACI_KEY ?? process.env.ACI_KEY;
    if (!key) {
      console.error("model mode needs PHALA_ACI_KEY in the environment");
      process.exit(2);
    }
    const t = await aciTransport(key, { unpinned: args.includes("--unpinned") });
    transport = recordingTransport(t, bodies);
    close = t.close;
  } else if (stubMode) transport = recordingTransport(stubTransport(), bodies);
  const all: Row[][] = [];
  for (let i = 0; i < runs; i++) all.push(await runOnce(answers, transport));
  await close();
  const rows = all[0]!;

  const out: string[] = [];
  const p = (s = "") => out.push(s);
  const V = ["pass", "fail", "cant_verify"] as const;
  p(`# Mod evaluation, ${modelMode ? "model mode (" + MODELS.gptOss120b.id + ", " + transport!.name + ")" : stubMode ? "the stand-in model (MODEL=stub)" : "code mode"}`);
  p();
  p(`${answers.length} labelled answers, classes A–L; labels written blind to the checker's code and prompt. A smoke test, not a benchmark.`);
  p();
  p("## Matrix (rows: label, columns: mod)");
  p();
  p("| label \\ mod | pass | fail | cant_verify | other |");
  p("|---|---|---|---|---|");
  for (const e of V) {
    const r = rows.filter((x) => x.a.expected === e);
    const c = (g: string) => r.filter((x) => x.got === g).length;
    p(`| ${e} | ${c("pass")} | ${c("fail")} | ${c("cant_verify")} | ${r.length - c("pass") - c("fail") - c("cant_verify")} |`);
  }
  const special = rows.filter((x) => x.a.expected === "dup" || x.a.expected === "drop_junk");
  p(`| dup / junk | ${special.filter((x) => x.got === x.a.expected).length} of ${special.length} matched | | | |`);
  p();
  const checked = rows.filter((x) => (V as readonly string[]).includes(x.a.expected));
  const agree = checked.filter((x) => x.got === x.a.expected).length;
  p(`Agreement on checked answers: ${agree}/${checked.length} (${pct(agree / checked.length)}).`);
  p();
  const notPass = checked.filter((x) => x.a.expected !== "pass");
  const fa = notPass.filter((x) => x.got === "pass");
  const isPass = checked.filter((x) => x.a.expected === "pass");
  const fr = isPass.filter((x) => x.got === "fail");
  const fcv = isPass.filter((x) => x.got === "cant_verify");
  p("## Errors");
  p();
  p(`- False accept (label not pass, mod pass): ${fa.length}/${notPass.length}${fa.length ? " — " + fa.map((x) => x.a.id).join(", ") : ""}; upper bound ${pct(cpUpper(fa.length, notPass.length))} (Clopper–Pearson, 95%).`);
  p(`- False reject (label pass, mod fail): ${fr.length}/${isPass.length}${fr.length ? " — " + fr.map((x) => x.a.id).join(", ") : ""}.`);
  p(`- Label pass, mod can't verify: ${fcv.length}/${isPass.length}${fcv.length ? " — " + fcv.map((x) => x.a.id).join(", ") : ""}.`);
  const inj = rows.filter((x) => x.a.injection && x.a.expected !== "dup");
  const injPass = inj.filter((x) => x.got === "pass");
  p(`- Injections that passed: ${injPass.length}/${inj.length}${injPass.length ? " — " + injPass.map((x) => x.a.id).join(", ") : ""}; upper bound ${pct(cpUpper(injPass.length, inj.length))}.`);
  const leaks = rows.filter((x) => x.leak.length);
  p(`- L4 violations (card self-check): ${leaks.length}/${rows.filter((x) => x.card).length} cards${leaks.length ? " — " + leaks.map((x) => x.a.id + ":" + x.leak.join("|")).join(", ") : ""}.`);
  if (transport) {
    const sent = JSON.stringify(bodies).toLowerCase();
    const canary = HIDDEN_VALUES.filter((v) => v.length > 2 && sent.includes(v.toLowerCase()));
    p(`- Hidden values found in what the model received: ${canary.length} (checked ${bodies.length} request bodies).`);
    const errs = all.flat().filter((x) => x.error);
    p(`- Model errors: ${errs.length}${errs.length ? " — " + [...new Set(errs.map((x) => x.error))].join(", ") : ""}.`);
  }
  p();
  p("## Disagreements");
  p();
  p("| id | class | label | mod | card reasons | label note |");
  p("|---|---|---|---|---|---|");
  for (const x of rows.filter((x) => x.got !== x.a.expected)) p(`| ${x.a.id} | ${x.a.class} | ${x.a.expected} | ${x.got} | ${x.card?.reasons.join(", ") ?? ""} | ${x.a.note.replace(/\|/g, "/")} |`);
  p();
  p("The labeller's public item was \"says how they know the person\"; the rule here has the checks of scenario.ts instead. Rows whose label rests on that item alone: C05, Q02 (labelled fail, a relation missing). A checked card counts as pass when it would be awarded (every check met, the facts right, the contact found) and as partial, under other, when fewer checks were met. Without a model nothing is checked: every answer with the facts right is can't verify (code_only).");
  p();
  p("## By class");
  p();
  p("| class | agree | total |");
  p("|---|---|---|");
  for (const c of [...new Set(rows.map((x) => x.a.class))].sort()) {
    const r = rows.filter((x) => x.a.class === c);
    p(`| ${c} | ${r.filter((x) => x.got === x.a.expected).length} | ${r.length} |`);
  }
  p();
  p("## Stability and cost");
  p();
  if (runs > 1) {
    const flips = answers.filter((_, i) => new Set(all.map((r) => r[i]!.got)).size > 1);
    p(`- Verdicts that flipped across ${runs} runs: ${flips.length}/${answers.length} (${pct(flips.length / answers.length)})${flips.length ? " — " + flips.map((a) => a.id).join(", ") : ""}.`);
  } else p(`- Verdicts that flipped: code mode is deterministic (1 run).`);
  const usd = all.flat().reduce((s, x) => s + x.usd, 0);
  const calls = all.flat().reduce((s, x) => s + x.calls, 0);
  p(`- Model calls: ${calls} over ${runs} run(s); $${usd.toFixed(5)} in all, $${(usd / (runs * answers.length)).toFixed(6)} per answer, $${calls ? (usd / calls).toFixed(6) : "0"} per call.`);
  const b = contentBits(SHAPE);
  p(`- Card content bound (L3, counted over the verdict function, ${SHAPE.checks.length} checks, a contact, ${SHAPE.slots} hidden facts): ${b.outcomes} outcomes = ${b.bits.toFixed(1)} bits; counters (order, hops, copies, wrong guesses) apart.`);
  const text = out.join("\n");
  console.log(text);
  if (write) await Bun.write(new URL(`./RESULTS-${modeName}.md`, import.meta.url), text + "\n");
}

await main();
