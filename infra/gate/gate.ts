/**
 * The gate, `bun run check`: every check of the repository, in lanes that run side by side.
 *
 *   bun infra/gate/gate.ts              # the whole gate (bun run check)
 *   bun infra/gate/gate.ts typecheck    # every TypeScript project, side by side (bun run typecheck)
 *   bun infra/gate/gate.ts typecheck --jobs 4
 *
 * Each step is a script of the root package.json, run as `bun run <script>`, so a step run by
 * hand is the step the gate runs. The order that matters:
 *
 *   first   one after another: Core is unchanged; forge build; the ABI package regenerated
 *           (check:abi writes packages/abi/src/generated.ts); the SDK's fixtures rewritten from
 *           Core (test:vectors writes contracts/test/fixtures/*.json). Every later step reads what
 *           these wrote, so none of them runs while they write, and none runs when one of them
 *           failed.
 *   lanes   side by side, each lane's steps one after another (LANES below). Lanes share no port:
 *           each package's tests take ports of their own range or free ones, and the stand's tests
 *           take the slots in STAND_TEST_SLOTS. The steps of a lane do not depend on each other:
 *           a lane goes on past a step that failed.
 *   last    Core is still unchanged, whatever failed before.
 *
 * A step's output is printed whole when the step ends, under its name and time. The table at the
 * end names every step: passed, failed, or not run (after a failure in `first`). The gate fails
 * when any step failed or did not run.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");

/** The TypeScript projects, `tsc --noEmit -p <project>` each: the slowest first, so it is never left to run alone at the end. */
export const PROJECTS = [
  "apps/web",
  "packages/sdk/tests",
  "apps/view",
  "apps/notify",
  "apps/count",
  "apps/sponsor",
  "tests/e2e",
  "infra/stand",
  "tools",
  "tests/demo",
  "packages/sdk",
  "packages/abi",
  "packages/deliver",
  "packages/card",
  "infra/relay",
  "infra/short-relay",
  "infra/watch",
  "infra/bitsocial-node",
  "infra/gate",
] as const;

export const FIRST = ["check:core", "build:contracts", "check:abi", "test:vectors"] as const;

/** Side by side after FIRST; within a lane, in order. */
export const LANES: readonly (readonly string[])[] = [
  ["typecheck"],
  ["test:contracts"],
  ["test:exit"],
  ["test:sdk", "test:abi"],
  ["test:deliver", "test:card", "test:relay", "test:short-relay"],
  ["test:view", "test:notify", "test:count", "test:sponsor"],
  ["test:web", "build"],
  ["test:stand"],
  ["test:tools", "test:watch", "test:bitsocial-node"],
  ["check:addresses", "check:catalogue", "check:atlas", "test:gate", "test:docs", "test:records"],
];

export const LAST = ["check:core"] as const;

export interface Step {
  name: string;
  command: string;
  args: string[];
}

export interface Ran {
  name: string;
  ok: boolean;
  seconds: number;
  output: string;
}

/**
 * How long a step's output is still read after the step exited. A process the step started and
 * left behind (a test's server, after an assertion failed before its cleanup) keeps the step's
 * output open; without this limit the lane would wait for it for ever, printing nothing.
 */
export const DRAIN_MS = 2_000;

/** The steps running now, each the leader of a process group of its own. */
const running = new Set<ChildProcess>();

/** The signal the gate was stopped with; once set, no step starts. */
let interruptedBy: (typeof STOPPING)[number] | undefined;
let interruptedAt = 0;

/** Sends `signal` to the process group of every running step. */
function toSteps(signal: NodeJS.Signals): void {
  for (const child of running) {
    try {
      if (child.pid) process.kill(-child.pid, signal);
    } catch {
      // already gone
    }
  }
}

const STOPPING = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;

/**
 * The steps run in process groups of sessions of their own, so a signal from the terminal reaches
 * the gate only; the gate passes it on.
 *
 * On SIGINT, SIGTERM, SIGHUP (a closed terminal) or SIGQUIT: no further step starts, the signal
 * goes to the process group of every running step (its tests and the servers they started), and
 * each of those steps ends and is reported with whatever output it had; the table then names the
 * steps that did not run, and the gate exits with 128 + the signal's number. A second signal, a
 * second or more after the first, kills the process group of every step still running (SIGKILL)
 * and exits at once: a step that caught the first one and is slow to end is not left behind. A
 * process a step started in a session of its own (a stand's services) is in no step's group and
 * gets neither signal.
 *
 * Ctrl-Z (SIGTSTP) stops the running steps with SIGSTOP and then the gate; SIGCONT (fg, bg)
 * goes on to the steps too.
 */
export function stopOnSignals(): void {
  for (const signal of STOPPING) {
    process.on(signal, () => {
      // From a terminal the signal comes twice at once: to the gate, and passed on by `bun run`.
      // Only one that comes later is a second signal.
      if (interruptedBy) {
        if (performance.now() - interruptedAt > 1_000) {
          process.stderr.write(`\n${signal} again: killing the ${running.size} steps still running\n`);
          toSteps("SIGKILL");
          process.exit(exitCodeOf(false));
        }
        return;
      }
      interruptedBy = signal;
      interruptedAt = performance.now();
      process.stderr.write(`\n${signal}: no further step starts; stopping the ${running.size} running\n`);
      toSteps(signal);
    });
  }
  process.on("SIGTSTP", () => {
    toSteps("SIGSTOP");
    process.kill(process.pid, "SIGSTOP");
  });
  process.on("SIGCONT", () => toSteps("SIGCONT"));
}

/** 0 when everything passed, 1 when anything failed, 128 + the signal's number after a signal. */
export function exitCodeOf(ok: boolean): number {
  if (interruptedBy) return 128 + { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGTERM: 15 }[interruptedBy];
  return ok ? 0 : 1;
}

/**
 * Runs one step to its end, its output kept rather than printed. The step ends when its process
 * exits: its output is read for at most `drainMs` more, and when something it started still holds
 * the output then, the gate closes the pipes, does not wait for that process, and the report says
 * so. The gate does not kill it; with its output closed it may end at its next write.
 */
export function run(step: Step, drainMs = DRAIN_MS): Promise<Ran> {
  const started = performance.now();
  return new Promise((done) => {
    // A process group of its own (detached), so that a signal to the gate reaches all of the step.
    const child = spawn(step.command, step.args, { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    running.add(child);
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => chunks.push(chunk));
    let ended = false;
    const end = (ok: boolean, extra = "") => {
      if (ended) return;
      ended = true;
      running.delete(child);
      done({ name: step.name, ok, seconds: (performance.now() - started) / 1000, output: Buffer.concat(chunks).toString("utf8") + extra });
    };
    child.on("error", (error) => end(false, `\n${error.message}\n`));
    // Both events carry the exit; "close" also says every holder of the output let it go.
    const verdict = (code: number | null, signal: NodeJS.Signals | null) => ({ ok: code === 0, stopped: signal ? `\nstopped by ${signal}\n` : "" });
    child.on("close", (code, signal) => {
      const { ok, stopped } = verdict(code, signal);
      end(ok, stopped);
    });
    child.on("exit", (code, signal) => {
      const { ok, stopped } = verdict(code, signal);
      setTimeout(() => {
        if (ended) return;
        child.stdout.destroy();
        child.stderr.destroy();
        end(ok, `${stopped}\n(the step exited; a process it started still held its output ${drainMs / 1000} s later: the gate closed the pipes and did not wait for it)\n`);
      }, drainMs).unref();
    });
  });
}

function report(ran: Ran): void {
  const head = `── ${ran.name} ${ran.ok ? "passed" : "FAILED"} in ${ran.seconds.toFixed(1)} s`;
  process.stdout.write(`\n${head}\n${ran.output}${ran.output.endsWith("\n") || ran.output === "" ? "" : "\n"}`);
}

/**
 * How many threads each of the three steps that would take every core may use while the gate runs
 * them beside the other lanes: a quarter of the cores each. The machine is shared rather than
 * overrun: with all three at full width, or the SDK's tests on half the cores, the load stood at
 * twice the cores, and tests that watch a chain or a relay within a deadline (a reorg seen before
 * the block is safe, a relay's answer within 300 ms) failed. Run alone, each step still takes
 * every core.
 */
export function shares(cores: number): Record<string, string[]> {
  const quarter = String(Math.max(2, Math.floor(cores / 4)));
  return {
    typecheck: ["--jobs", quarter],
    "test:contracts": ["--threads", quarter],
    "test:sdk": ["--maxWorkers", quarter, "--minWorkers", "1"],
  };
}

const SHARES = shares(availableParallelism());

/**
 * Steps that only compute, with no clock in any check: they run at a lower priority (nice 10), so
 * the lanes beside them whose tests wait for a relay's answer or a block within a deadline get
 * the CPU when they need it. Under a full machine a relay's 300 ms answer came late otherwise.
 */
export const BACKGROUND = new Set(["typecheck", "test:contracts", "test:sdk"]);

/** `bun run <name>`, with its share of the machine when it has one (bun run passes the arguments on). */
function script(name: string): Step {
  const args = ["run", name, ...(SHARES[name] ?? [])];
  return BACKGROUND.has(name) ? { name, command: "nice", args: ["-n", "10", process.execPath, ...args] } : { name, command: process.execPath, args };
}

/**
 * Runs `steps` one after another; true when every one passed. With `stopAtFailure` the steps after
 * a failed one are not run and their names go to `notRun`.
 */
export async function inOrder(
  steps: readonly Step[],
  all: Ran[],
  options: { stopAtFailure: boolean; notRun: string[]; onEnd?: (ran: Ran) => void },
): Promise<boolean> {
  let ok = true;
  for (const [index, step] of steps.entries()) {
    if (interruptedBy) {
      options.notRun.push(...steps.slice(index).map((later) => later.name));
      return false;
    }
    const ran = await run(step);
    (options.onEnd ?? report)(ran);
    all.push(ran);
    ok &&= ran.ok;
    if (!ran.ok && options.stopAtFailure) {
      options.notRun.push(...steps.slice(index + 1).map((later) => later.name));
      break;
    }
  }
  return ok;
}

/** Runs `steps` with at most `limit` at once; true when every one passed. */
export async function sideBySide(
  steps: readonly Step[],
  limit: number,
  all: Ran[],
  onEnd: (ran: Ran) => void = report,
  notRun: string[] = [],
): Promise<boolean> {
  let next = 0;
  let ok = true;
  const worker = async () => {
    while (next < steps.length) {
      if (interruptedBy) {
        notRun.push(...steps.slice(next).map((step) => step.name));
        next = steps.length;
        ok = false;
        return;
      }
      const ran = await run(steps[next++]);
      onEnd(ran);
      all.push(ran);
      ok &&= ran.ok;
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, steps.length) }, worker));
  return ok;
}

/** The table at the end: every step that ran with its time, then every step that did not. */
export function summaryText(all: readonly Ran[], notRun: readonly string[], seconds: number, ok: boolean): string {
  const lines = [
    ...all.map((ran) => `  ${ran.ok ? "ok    " : "FAILED"} ${ran.seconds.toFixed(1).padStart(6)} s  ${ran.name}`),
    ...notRun.map((name) => `  not run           ${name}`),
  ];
  const verdict = interruptedBy ? `INTERRUPTED by ${interruptedBy}` : ok ? "passed" : "FAILED";
  return `\n${lines.join("\n")}\n${verdict} in ${seconds.toFixed(1)} s\n`;
}

function summary(all: Ran[], notRun: string[], seconds: number, ok: boolean): void {
  process.stdout.write(summaryText(all, notRun, seconds, ok));
}

async function typecheck(jobs: number): Promise<boolean> {
  const tsc = resolve(ROOT, "node_modules/.bin/tsc");
  const all: Ran[] = [];
  const started = performance.now();
  const steps = PROJECTS.map((project) => ({ name: `tsc -p ${project}`, command: tsc, args: ["--noEmit", "-p", project] }));
  const notRun: string[] = [];
  const ok = await sideBySide(steps, jobs, all, report, notRun);
  summary(all, notRun, (performance.now() - started) / 1000, ok);
  return ok;
}

/** What the gate runs: `first` in order, then the lanes side by side, then `last`. */
export interface Plan {
  first: readonly Step[];
  lanes: readonly (readonly Step[])[];
  last: readonly Step[];
}

/** Runs a plan as the gate does and prints the table; true when every step ran and passed. */
export async function runPlan(plan: Plan): Promise<boolean> {
  const all: Ran[] = [];
  const notRun: string[] = [];
  const started = performance.now();
  let ok = await inOrder(plan.first, all, { stopAtFailure: true, notRun });
  if (ok) {
    const lanes = await Promise.all(plan.lanes.map((lane) => inOrder(lane, all, { stopAtFailure: false, notRun })));
    ok = lanes.every(Boolean);
  } else {
    notRun.push(...plan.lanes.flat().map((step) => step.name));
  }
  ok = (await inOrder(plan.last, all, { stopAtFailure: false, notRun })) && ok;
  summary(all, notRun, (performance.now() - started) / 1000, ok);
  return ok;
}

const gate = () => runPlan({ first: FIRST.map(script), lanes: LANES.map((lane) => lane.map(script)), last: LAST.map(script) });

/** The gate as a program: the exit code it should end with. */
export async function main(argv: readonly string[]): Promise<number> {
  const [what, flag, value] = argv;
  // tsc checks on one thread: by default as many at once as there are cores, at most six, which is
  // about all a laptop's memory carries; --jobs N when the gate shares the machine.
  const jobs = flag === "--jobs" && /^[1-9][0-9]*$/.test(value ?? "") ? Number(value) : Math.min(6, availableParallelism());
  if (!(what === undefined || (what === "typecheck" && (flag === undefined || jobs === Number(value))))) {
    process.stderr.write("usage: bun infra/gate/gate.ts [typecheck [--jobs N]]\n");
    return 2;
  }
  return exitCodeOf(await (what === "typecheck" ? typecheck(jobs) : gate()));
}

if (import.meta.main) {
  stopOnSignals();
  // An exit code and a normal end, not process.exit(): Bun drops what is still queued for a slow
  // pipe at process.exit(), the table and its FAILED lines included.
  process.exitCode = await main(process.argv.slice(2));
}
