import { useRef, useState, type ReactNode } from "react";
import { checkQuote } from "@ahand/sdk";
import type { Address } from "viem";

import { clientOf, useNow } from "../../chain";
import { LINK_OPTIONS } from "../../chain/paths";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { chainName } from "../../i18n/common/chain";
import { Busy, ChipRow, CopyRow, ErrorBand, Proof, QuietButton, StepList, SwipeButton, minute, money, moneyExact } from "../../ui";
import { Compose, ComposeText } from "../../ui/Compose";
import { Go, Section, Sectioned, SectionedScreen } from "../../ui/Sectioned";
import { ConnectSheet, ownWindow, useSend, useTypedSigner, useWallet } from "../../wallet";
import { onStand, pinnedRecords, verifyQuote } from "../give/seal";
import { raiseGuarded, sendRule, type GuardedContext, type GuardedProblem, type GuardedStep, type GuardedUp } from "./flow";
import { FACT_KINDS, ITEMS, MAX_FACT_CHARS, MAX_FACTS, ruleProblem, type Fact, type FactKind, type Item } from "./rule";
import { RGTID } from "./testids";

/**
 * /raise/guarded: a hand with a mod, raised by the person logged in. The same frame and pieces as
 * /raise (sections, one in the light, the one action in reach): what they are looking for, the
 * security question (one or two facts the right helper knows), what the mod also checks, the
 * reward, and how long answers are taken with what happens if nobody is thanked by then. The swipe
 * checks the mod at the address the build pins, makes the person's guard if it has none, sets the
 * reward aside, raises the hand and hands the security question to the mod (flow.ts). Then the two
 * links, as tools/guard.ts prints them: the one for helpers and the raiser's own page.
 *
 * Offered only where the configuration pins a mod (`guard.pinned`); routes.ts does not route here
 * otherwise. The links live in this tab only: nothing of them is kept on the device.
 */

const REWARDS = ["5", "20", "50"] as const;
const DAYS = [1, 3, 7] as const;
const TOKEN = config.tokens.find((token) => token.kind === "usdc") ?? config.tokens.find((token) => token.kind === "usd") ?? config.tokens[0]!;
const CORE: Address = config.cores.canonical ?? config.cores.trusted[0]!.core;

type Phase = { kind: "compose" } | { kind: "working"; step: GuardedStep | "connect" } | { kind: "up"; up: GuardedUp; k: Address };

export default function RaiseGuardedScreen() {
  const lang = useLang();
  const now = useNow();
  const wallet = useWallet();
  const tx = useSend();
  const signer = useTypedSigner();
  const pinned = config.guard?.pinned;

  const [question, setQuestion] = useState("");
  const [facts, setFacts] = useState<Fact[]>([{ kind: "pet_name", value: "" }]);
  const [items, setItems] = useState<Item[]>(["has_contact"]);
  const [rewardKey, setRewardKey] = useState<string>(REWARDS[0]);
  const [days, setDays] = useState<number>(DAYS[1]);
  const [autoAward, setAutoAward] = useState(true);
  const [phase, setPhase] = useState<Phase>({ kind: "compose" });
  const [problem, setProblem] = useState<GuardedProblem | undefined>();
  const [connectAsk, setConnectAsk] = useState<{ answer: (address: Address | undefined) => void } | undefined>();
  const [again, setAgain] = useState(false);
  const busy = useRef(false);

  if (!pinned) return null;

  const reward = BigInt(rewardKey) * 10n ** BigInt(TOKEN.decimals);
  const deadline = now ? now.timestamp + days * 86_400 : undefined;
  const waiting = ruleProblem({ question, facts });
  const working = phase.kind === "working";
  const canSwipe = phase.kind === "compose" && !waiting && deadline !== undefined;

  const ctx: GuardedContext = {
    client: clientOf(config.chain.id),
    chainId: config.chain.id,
    core: CORE,
    token: TOKEN.address,
    factory: pinned.factory,
    endpoint: pinned.endpoint,
    jId: pinned.jId,
    site: config.site,
    options: LINK_OPTIONS,
    // The helper's line 3 with the records the build pins: nothing is sent to a mod whose quote does not pass.
    quote: (endpoint) => checkQuote({ endpoint, ens: pinnedRecords(config) ?? {}, verify: verifyQuote }),
    stand: onStand(),
  };

  const ensureWallet = async (): Promise<Address | undefined> => {
    if (wallet.status === "connected" && wallet.address) return wallet.address;
    setPhase({ kind: "working", step: "connect" });
    return new Promise<Address | undefined>((answer) => setConnectAsk({ answer }));
  };

  const swipe = async () => {
    if (busy.current || !canSwipe || deadline === undefined) return;
    busy.current = true;
    setProblem(undefined);
    try {
      const owner = await ensureWallet();
      if (!owner) return setPhase({ kind: "compose" });
      const outcome = await raiseGuarded({ question, facts, items, deadline, autoAward, reward }, ctx, {
        owner,
        send: (calls, steps) => tx.send(calls, { steps }),
        onStep: (step) => setPhase({ kind: "working", step }),
      });
      if (outcome.ok) setPhase({ kind: "up", up: outcome.up, k: outcome.up.letter.k });
      else {
        setProblem(outcome.problem);
        setPhase({ kind: "compose" });
      }
    } finally {
      busy.current = false;
    }
  };

  const band = problem ? (
    <div data-testid={RGTID.error} data-value={problem.id}>
      <ErrorBand what={t(problem.id, { network: chainName(config.chain) })} {...(problem.code ? { code: problem.code } : {})} />
    </div>
  ) : null;

  /* ── the two links ── */
  if (phase.kind === "up") {
    const { up } = phase;
    const resend = async () => {
      setAgain(true);
      const taken = await sendRule(up.letter);
      setAgain(false);
      setPhase({ kind: "up", up: { ...up, ruleTaken: taken }, k: phase.k });
    };
    return (
      <section className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-10 md:px-10" data-screen="raise-guarded" data-testid={RGTID.up} data-hand={up.handId.toString()} data-rule={up.ruleTaken ? "taken" : "not-taken"}>
        <h1 className="m-0 text-[length:var(--fs-title-m-sm)] font-extrabold leading-[1.06] tracking-[-0.03em]">{t("raise-guarded.up.title")}</h1>
        {up.ruleTaken ? null : (
          <ErrorBand
            what={t("raise-guarded.error.rule")}
            action={
              <QuietButton compact disabled={again} data-testid={RGTID.ruleAgain} onClick={() => void resend()}>
                {t("raise-guarded.rule.again")}
              </QuietButton>
            }
          />
        )}
        <Piece label={t("raise-guarded.up.live")} line={t("raise.share.line")}>
          <div data-testid={RGTID.live}>
            <CopyRow value={up.live} />
          </div>
        </Piece>
        <Piece label={t("raise-guarded.up.page")} line={t("raise-guarded.up.pageLine")}>
          <div data-testid={RGTID.page}>
            <CopyRow value={up.raiserPage} link={false} />
          </div>
        </Piece>
        <Proof>
          <span className="ah-meta ah-meta--exact break-all">{t("raise-guarded.up.lens.hand", { id: up.handId.toString(), guard: up.guard, k: phase.k })}</span>
        </Proof>
      </section>
    );
  }

  const setFact = (index: number, fact: Partial<Fact>) => setFacts((list) => list.map((each, i) => (i === index ? { ...each, ...fact } : each)));
  const toggle = (item: Item) => setItems((list) => (list.includes(item) ? list.filter((each) => each !== item) : [...list, item]));
  const until = deadline !== undefined ? minute(deadline, lang) : undefined;

  const side = (
    <>
      {working ? (
        <Busy label={t("raise-guarded.working")} testId={RGTID.busy}>
          <Steps phase={phase} needsConnect={wallet.status !== "connected"} asking={ownWindow(wallet) && (signer.asking || tx.state.phase === "asking")} />
        </Busy>
      ) : null}
      <section className="ah-sided__state flex flex-col gap-4 empty:hidden">{band}</section>
      <Go>
        {waiting ? (
          <p id="raise-guarded-swipe-note" className="ah-label m-0">
            {t(waiting)}
          </p>
        ) : null}
        <SwipeButton gesture="raise" variant="amber" data-testid={RGTID.swipe} disabled={!canSwipe} {...(waiting ? { "aria-describedby": "raise-guarded-swipe-note" } : {})} onClick={() => void swipe()} className="w-full">
          {t("raise.swipe.amount", { amount: moneyExact(reward, TOKEN.decimals, lang) })}
        </SwipeButton>
      </Go>
    </>
  );

  return (
    <SectionedScreen name="raise-guarded" gesture="raise">
      <Sectioned
        label={t("raise-guarded.nav.label")}
        testId={RGTID.nav}
        sections={[
          { id: "raise-guarded-ask", label: t("raise.nav.ask") },
          { id: "raise-guarded-check", label: t("raise-guarded.check.label") },
          { id: "raise-guarded-learn", label: t("raise-guarded.learn.label") },
          { id: "raise-guarded-reward", label: t("raise.reward.label"), value: money(reward, TOKEN.decimals, lang) },
          { id: "raise-guarded-until", label: t("raise-guarded.until.label"), value: t("raise-guarded.until.days", { n: days }) },
        ]}
        side={side}
        locked={working}
      >
        <Section id="raise-guarded-ask" heading="h1" label={<label htmlFor="raise-guarded-what">{t("raise.what")}</label>}>
          <Compose>
            <ComposeText id="raise-guarded-what" face="title" value={question} onChange={(event) => setQuestion(event.target.value)} aria-describedby="raise-guarded-what-hint" data-testid={RGTID.question} />
          </Compose>
          <p id="raise-guarded-what-hint" className="ah-label m-0">
            {t("raise-guarded.what.hint")}
          </p>
        </Section>

        <Section id="raise-guarded-check" label={t("raise-guarded.check.label")}>
          {facts.map((fact, index) => (
            <div key={index} className="flex flex-col gap-2" data-testid={RGTID.fact} data-index={index}>
              <ChipRow
                label={t("raise-guarded.check.kind")}
                testId={RGTID.factKind}
                selectedKey={fact.kind}
                onSelect={(key) => setFact(index, { kind: key as FactKind })}
                options={FACT_KINDS.map((kind) => ({ key: kind, label: t(`give.guard.slot.${kind}`) }))}
              />
              <div className="ah-field">
                <label htmlFor={`raise-guarded-fact-${index}`} className="ah-field__label">
                  {t(`give.guard.slot.${fact.kind}`)}
                </label>
                <input
                  id={`raise-guarded-fact-${index}`}
                  className="ah-input"
                  value={fact.value}
                  maxLength={MAX_FACT_CHARS}
                  spellCheck={false}
                  autoComplete="off"
                  data-testid={RGTID.factValue}
                  onChange={(event) => setFact(index, { value: event.target.value })}
                />
              </div>
              {index > 0 ? (
                <QuietButton compact variant="text" className="self-start" data-testid={RGTID.factRemove} onClick={() => setFacts((list) => list.filter((_, i) => i !== index))}>
                  {t("raise-guarded.check.remove")}
                </QuietButton>
              ) : null}
            </div>
          ))}
          {facts.length < MAX_FACTS ? (
            <QuietButton compact className="self-start" data-testid={RGTID.factAdd} onClick={() => setFacts((list) => [...list, { kind: FACT_KINDS.find((kind) => !list.some((each) => each.kind === kind)) ?? "pet_name", value: "" }])}>
              {t("raise-guarded.check.add")}
            </QuietButton>
          ) : null}
          <p className="ah-label m-0">{t("raise-guarded.check.hint")}</p>
        </Section>

        <Section id="raise-guarded-learn" label={t("raise-guarded.learn.label")}>
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("raise-guarded.learn.label")}>
            {ITEMS.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={items.includes(item)}
                className={items.includes(item) ? "ah-chip ah-chip--selected" : "ah-chip"}
                data-testid={RGTID.item}
                data-value={item}
                onClick={() => toggle(item)}
              >
                {t(`give.guard.public.${item}`)}
              </button>
            ))}
          </div>
        </Section>

        <Section id="raise-guarded-reward" label={t("raise.reward.label")}>
          <ChipRow
            label={t("raise.reward.label")}
            testId={RGTID.reward}
            selectedKey={rewardKey}
            onSelect={setRewardKey}
            options={REWARDS.map((key) => ({ key, label: money(BigInt(key) * 10n ** BigInt(TOKEN.decimals), TOKEN.decimals, lang) }))}
          />
        </Section>

        <Section id="raise-guarded-until" label={t("raise-guarded.until.label")}>
          <ChipRow label={t("raise-guarded.until.label")} testId={RGTID.days} selectedKey={String(days)} onSelect={(key) => setDays(Number(key))} options={DAYS.map((n) => ({ key: String(n), label: t("raise-guarded.until.days", { n }) }))} />
          {until ? <p className="ah-label m-0">{t("raise-guarded.until.line", { when: until })}</p> : null}
          <span className="ah-field__label">{t("raise-guarded.auto.label")}</span>
          <ChipRow
            label={t("raise-guarded.auto.label")}
            testId={RGTID.auto}
            selectedKey={autoAward ? "on" : "off"}
            onSelect={(key) => setAutoAward(key === "on")}
            options={[
              { key: "on", label: t("raise-guarded.auto.on") },
              { key: "off", label: t("raise-guarded.auto.off") },
            ]}
          />
        </Section>
      </Sectioned>
      {connectAsk ? <Connect ask={connectAsk} onDone={() => setConnectAsk(undefined)} /> : null}
    </SectionedScreen>
  );
}

/** One of the two links: its name, the row that copies it, one line under it. */
function Piece({ label, line, children }: { label: string; line: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h2 className="ah-field__label m-0">{label}</h2>
      {children}
      <p className="ah-label m-0">{line}</p>
    </div>
  );
}

/** The raise's steps, in plain words; the lens adds each call's own name. */
function Steps({ phase, needsConnect, asking }: { phase: Extract<Phase, { kind: "working" }>; needsConnect: boolean; asking: boolean }) {
  const items: { key: GuardedStep | "connect"; label: ReactNode }[] = [
    ...(needsConnect || phase.step === "connect" ? [{ key: "connect" as const, label: t("raise.steps.logIn") }] : []),
    { key: "mod", label: t("give.check.guard") },
    {
      // One send: the guard made where the person has none, the reward set aside, the hand raised.
      key: "send",
      label: (
        <>
          {t("raise.steps.up")}
          <Proof>
            {" "}
            <span className="ah-exact">create · approve · raise</span>
          </Proof>
        </>
      ),
    },
    { key: "rule", label: t("raise-guarded.steps.rule") },
  ];
  const at = items.findIndex((item) => item.key === phase.step);
  return <StepList items={items} at={at} asking={asking} label={t("raise.steps.label")} data-testid={RGTID.steps} data-step={phase.step} />;
}

function Connect({ ask, onDone }: { ask: { answer: (address: Address | undefined) => void }; onDone: () => void }) {
  const answered = useRef(false);
  const answer = (address: Address | undefined) => {
    if (answered.current) return;
    answered.current = true;
    onDone();
    ask.answer(address);
  };
  return <ConnectSheet onClose={() => answer(undefined)} onConnected={(address) => answer(address)} />;
}
