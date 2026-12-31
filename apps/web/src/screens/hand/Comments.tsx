import type { HandRef } from "@ahand/deliver";
import type { WhyKeys } from "@ahand/sdk";
import { generatePrivateKey } from "viem/accounts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bytesToHex, isAddressEqual, keccak256, sliceHex, type Address, type Hex } from "viem";

import { config } from "../../config";
import { nameLabel, nameOnScreen, routeNames } from "../../default-name";
import { t } from "../../i18n";
import { listingOf, refKey, type Comment, type Listing, type Thread } from "../../lists";
import { useNames } from "../../names";
import { showPerson } from "../../shell/person";
import { answered } from "../../store/answered";
import { deviceClock, get, handKey, put, type VoiceRecord } from "../../store/db";
import { TID } from "../../testids";
import { Chat, ChatBox, ChipRow, ErrorBand, OPENED, Proof, Row, shortAddress, useOpenOne, useWords, type ChatLine } from "../../ui";
import { PersonDisc } from "../../ui/PersonDisc";
import { Section } from "../../ui/Sectioned";
import { WindowWhy } from "../../ui/WindowWhy";
import { ownWindow, signText, useWallet } from "../../wallet";
import { onPersonGone } from "../../wallet/who";
import { drawnComments, readWhys, recordOfComment, type Why } from "../down/why";

/**
 * What everyone says of a public Hand (src/lists.ts): on the Hand's own page and on its raiser's.
 * It is a place to ask and to think aloud, and a reader's field says so itself, with no line beside it: "Ask a question in public".
 * "Write a comment" was taken for the place to answer. An answer for the reward goes the private way.
 *
 * Only a public Hand has it. The screens draw this for no other, so no list is ever asked about a
 * Hand that hides something. A Hand no list has, or a list that does not answer, draws nothing, and
 * neither does one that takes no more comments and has none.
 *
 * Each comment is shown when its author's signature holds. An author who put their account on it goes
 * by that account's name (names.ts), with its mark, and the name opens the person. Anyone else goes by
 * a name worked out from the comment's key (default-name.ts): it is new under every Hand and opens
 * nothing, since nobody is known behind it. The raiser is told by the Hand's own inbox key, or by the
 * account Core records.
 *
 * Under any Hand that ended, whatever it hides, stand the words of the 👎 put on its raiser or its
 * helper (screens/down/why.ts), each under the account that put it, with 👎 beside: read from the
 * relays with the Hand's own words keys (`whys`), never from a list, so no list hears of a Hand
 * that hides something. Each is proven by its 👎's receipt before it is drawn. Words come only from
 * /down: nothing here writes them. Under a public Hand they join its comments; elsewhere they stand
 * alone, under their own title.
 */

const LISTINGS = (config.lists ?? []).map(listingOf);
/** A thread on screen is asked for again this often. */
const EVERY_MS = 10_000;
/** The longest comment, as the lists' nodes take it (COMMENT_MAX of the SDK). */
const MOST = 1_000;

/** Keys of this tab, for a device that keeps none (a private window). */
const voices = new Map<string, VoiceRecord>();

/** The key this device comments with under one Hand, or the one an account there puts its name on; made with the first comment. A store that says nothing is not waited for without end (store/answered.ts). */
async function voiceOf(hand: string): Promise<VoiceRecord | undefined> {
  return voices.get(hand) ?? (await answered(get("voices", hand)));
}

/** Keeps a key in this tab and on the device, unless the device holds another there: one its store gave too late to be used now. */
async function keepVoice(voice: VoiceRecord): Promise<VoiceRecord> {
  voices.set(voice.hand, voice);
  await answered(get("voices", voice.hand).then((kept) => (kept && kept.secret !== voice.secret ? undefined : put("voices", voice))));
  return voice;
}

/** The raiser as a reader sees them: the account Core records, and what opens it as a person. */
export interface Asker {
  account: Address;
  onPerson: () => void;
}

/** The raiser's own way in: the post's key where it is derived, and the inbox secret that proves who writes. */
export interface AsRaiser {
  inboxSecret: Hex;
  post?: (kind: string) => Promise<Hex>;
}

export function Comments({ hand, inbox, raiser, asker, silent = false, row = false, onSeen, whys, listed: asked = true }: { hand: HandRef; /** The Hand's words keys, once it ended: the whys of its 👎 are read with them. */ whys?: WhyKeys | undefined; /** Whether the lists are asked about the Hand: only a public Hand's, never one that hides something. */ listed?: boolean; /** On the raiser's own page, whose work is the answers: one row of the page's list that says how many there are and opens them under itself. */ row?: boolean; /** What stands on screen now: how many the list counts, and the newest one's id. */ onSeen?: ((count: number, newest: string | undefined) => void) | undefined; inbox?: Hex | undefined; raiser?: AsRaiser | undefined; asker?: Asker | undefined; /** Read only: this page is the raiser's and the raiser is not let in yet. */ silent?: boolean }) {
  const [found, setFound] = useState<{ listing: Listing; thread: Thread }>();
  const key = refKey(hand);
  const said = useWhys(hand, whys, found?.thread);
  // Who reads: the raiser on their own page, else the account that is in.
  const wallet = useWallet();
  const reader = raiser ? asker?.account : wallet.address;
  const read = useCallback(async () => {
    if (!asked) return undefined;
    for (const listing of LISTINGS) {
      const thread = await listing.thread(hand, inbox).catch(() => undefined);
      if (thread) return { listing, thread };
    }
    return undefined;
  }, [key, inbox, asked]); // `key` carries the Hand
  // What the last read found is kept while a later one fails.
  const again = useCallback(() => read().then((value) => value && setFound(value)), [read]);
  useEffect(() => {
    let live = true;
    const ask = () => void (document.visibilityState === "visible" && read().then((value) => live && value && setFound(value)));
    ask();
    const timer = setInterval(ask, EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [read]);
  const [count, newest] = [found?.thread.count, found?.thread.last];
  // A row is shut until it is pressed, and comments under a shut row were not seen. Opened, the
  // thread is brought into view, and kept there while it loads, until the reader moves the page.
  const fold = useOpenOne("comments", { local: true, grows: true });
  const opened = fold.open;
  const shown = !row || opened;
  useEffect(() => {
    if (count !== undefined && shown) onSeen?.(count, newest);
  }, [count, newest, onSeen, shown]);
  // Nothing was said and nothing can be: a closed Hand has no place for it, unless a 👎 was put with words.
  const listed = found && (found.thread.open || found.thread.comments.length > 0) ? found : undefined;
  if (!listed && said.length === 0) return null;
  const talk = listed ? <Talk key={key} {...listed} hand={hand} raiser={raiser} asker={asker} silent={silent} again={again} bare={row} said={said} /> : <Said said={said} bare={row} reader={reader} />;
  if (!row) return talk;
  // What is drawn: the comments and the whys, each once.
  const many = (listed ? drawnComments(listed.thread.comments).length : 0) + said.length;
  return (
    <div className={opened ? `${OPENED} flex flex-col gap-3` : "contents"}>
      <Row ref={fold.headRef} label={t(listed ? "hand.comments.title" : "hand.whys.title")} {...(many > 0 ? { value: String(many) } : {})} expanded={opened} {...(opened ? { controls: fold.id } : {})} onPress={fold.toggle} testId={TID.hand.commentsRow} />
      {opened ? (
        <div {...fold.body} className="flex flex-col gap-3">
          {talk}
        </div>
      ) : null}
    </div>
  );
}

/** The whys of a Hand's 👎 that hold, read once its words keys are known, from the relays and from the list's comments that name a 👎; none before. */
function useWhys(hand: HandRef, keys: WhyKeys | undefined, thread: Thread | undefined): Why[] {
  const [said, setSaid] = useState<Why[]>([]);
  const place = refKey(hand);
  const at = { chainId: hand.chainId, core: hand.core, handId: BigInt(hand.handId) };
  const listed = (thread?.comments ?? []).flatMap((one) => recordOfComment(at, one) ?? []);
  const named = listed.map((one) => `${one.tx}:${one.log}`).join(",");
  useEffect(() => {
    if (!keys) return setSaid([]);
    let live = true;
    void readWhys(at, keys, listed).then(
      (found) => live && setSaid(found),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [place, keys?.key, named]);
  return said;
}

/** A why as a line of the conversation: the account that put the 👎 by its name, which opens the person, and 👎 under the words; on the reader's own side when the reader put it. */
function whyLine(why: Why, accounts: ReturnType<typeof useNames>, written: (name: { name: string; another?: boolean }) => string, reader: Address | undefined): ChatLine {
  const person = why.down.from;
  const name = accounts.get(person.toLowerCase());
  return {
    id: `why:${why.record.tx}:${why.record.log}`,
    mine: reader !== undefined && isAddressEqual(reader, person),
    ...(why.at === undefined ? {} : { at: why.at }),
    who: (
      <>
        {name && name.source !== "address" ? null : <PersonDisc address={person} size={16} className="ah-route__mark" />}
        {name ? written(name) : t("common.person.other")}
      </>
    ),
    onWho: () => showPerson(person, { role: "comment", ...(name ? { name: name.name, nameFrom: name.source } : {}) }),
    text: why.record.text,
    note: "👎",
  };
}

/** The whys alone, where no list carries the Hand: read only, under their own title. */
function Said({ said, bare, reader }: { said: Why[]; bare: boolean; /** Who reads: their own why stands on their side. */ reader: Address | undefined }) {
  const another = useWords().routeProofs.another;
  const accounts = useNames(useMemo(() => said.map((why) => why.down.from), [said]), true);
  const written = (name: { name: string; another?: boolean }) => (name.another ? another(name.name) : name.name);
  const body = (
    <>
      <Chat lines={said.map((why) => whyLine(why, accounts, written, reader))} label={t("hand.whys.title")} their="" peer="other" />
      <Proof>
        <p className="ah-meta ah-meta--exact m-0 break-all">{said.map((why) => `${shortAddress(why.down.from)} · ${why.record.tx}`).join(" · ")}</p>
      </Proof>
    </>
  );
  if (bare)
    return (
      <div className="flex flex-col gap-3" data-testid={TID.hand.whys} data-value={said.length}>
        {body}
      </div>
    );
  return (
    <Section rule label={t("hand.whys.title")} testId={TID.hand.whys}>
      {body}
    </Section>
  );
}

/** The default name of an author: worked out from their key as an account's is from its address. */
const accountOf = (publicKey: Uint8Array): Address => sliceHex(keccak256(bytesToHex(publicKey)), 12) as Address;

function Talk({ listing, thread, hand, raiser, asker, silent, again, bare, said }: { listing: Listing; thread: Thread; hand: HandRef; raiser: AsRaiser | undefined; asker: Asker | undefined; silent: boolean; again: () => Promise<void>; /** Under its own row, which already names it: no heading and no rule. */ bare: boolean; /** The whys of the Hand's 👎, after its comments. */ said: Why[] }) {
  const another = useWords().routeProofs.another;
  const wallet = useWallet();
  const [draft, setDraft] = useState("");
  const [going, setGoing] = useState<{ text: string; at: number }>();
  const [failed, setFailed] = useState<"hand.comments.failed" | "hand.comments.noName">();
  // The account's window is open: it is asked once under each Hand.
  const [asking, setAsking] = useState(false);
  // Which comments are this device's own, and so stand on its side: those of this Hand's keys, or all of the raiser's to the raiser.
  const [me, setMe] = useState<readonly string[]>([]);
  // A name is put on only by choice: everybody sees whose comment it then is.
  const [chosen, setChosen] = useState<boolean>();
  const [before, setBefore] = useState(false);
  const place = handKey(hand.chainId, hand.core, hand.handId);
  const account = raiser ? undefined : wallet.address;
  const ownPlace = account && `${place}#${account.toLowerCase()}`;
  const named = account !== undefined && (chosen ?? before);
  const busy = useRef(false);
  /** Who wrote the comment on its way is gone. */
  const writerGone = useRef(false);
  // Words not said go with the person, and so does their choice of a name; an account that only fell away finds both.
  useEffect(
    () =>
      onPersonGone(() => {
        writerGone.current = true;
        setDraft("");
        setChosen(undefined);
      }),
    [],
  );
  useEffect(() => {
    let live = true;
    setBefore(false);
    if (!raiser)
      void Promise.all([voiceOf(place), ownPlace ? voiceOf(ownPlace) : undefined]).then(async ([plain, own]) => {
        const { bitsocialAuthorOf } = await import("@ahand/sdk");
        if (!live) return;
        setMe([plain, own].flatMap((voice) => (voice ? [bitsocialAuthorOf(voice.secret).address] : [])));
        // Who put their name on a comment here goes on under it.
        setBefore(own?.wallet !== undefined);
      });
    return () => {
      live = false;
    };
  }, [place, ownPlace, raiser === undefined]);

  // A list's comment that says a 👎, or names one, is never drawn as a comment: proven, it stands once as the why; not, nowhere.
  const comments = useMemo(() => drawnComments(thread.comments), [thread.comments]);
  const isRaiser = (one: Comment) => one.raiser || (one.account !== undefined && asker !== undefined && isAddressEqual(one.account, asker.account));
  const speaking = raiser ? asker?.account : account;
  const shown = useMemo(() => [...comments.flatMap((one) => (one.account ? [one.account] : [])), ...said.map((why) => why.down.from), ...(speaking ? [speaking] : [])], [comments, said, speaking]);
  const accounts = useNames(shown, true);
  const keys = useMemo(() => routeNames(comments.filter((one) => !one.raiser && !one.account).map((one) => accountOf(one.publicKey))), [comments]);
  const written = (name: { name: string; another?: boolean }) => (name.another ? another(name.name) : name.name);
  const whoOf = (one: Comment): Pick<ChatLine, "who" | "onWho"> => {
    if (isRaiser(one)) return { who: t("give.thread.raiser"), ...(asker ? { onWho: asker.onPerson } : {}) };
    if (!one.account) return { who: written(keys.get(accountOf(one.publicKey).toLowerCase())!) };
    const person = one.account;
    const name = accounts.get(person.toLowerCase());
    return {
      who: (
        <>
          {name && name.source !== "address" ? null : <PersonDisc address={person} size={16} className="ah-route__mark" />}
          {name ? written(name) : t("common.person.other")}
        </>
      ),
      onWho: () => showPerson(person, { role: "comment", ...(name ? { name: name.name, nameFrom: name.source } : {}) }),
    };
  };
  const myName = speaking && accounts.get(speaking.toLowerCase())?.name;

  /** The key to comment with, and with a name on it the account's own word, asked for once. */
  async function voice(): Promise<VoiceRecord | undefined> {
    const at = named ? ownPlace! : place;
    const kept = (await voiceOf(at)) ?? { hand: at, secret: generatePrivateKey() };
    if (!named) return keepVoice(kept);
    if (kept.wallet) return kept;
    const claim = listing.claim(kept.secret, account!);
    setAsking(true);
    const answer = await signText(claim.text).finally(() => setAsking(false));
    if (!answer.ok) return undefined;
    const said = claim.read(answer.signature);
    if (!said) {
      setFailed("hand.comments.noName");
      return undefined;
    }
    return keepVoice({ ...kept, wallet: said });
  }

  async function send() {
    const text = draft.trim();
    if (!text || busy.current) return;
    writerGone.current = false;
    busy.current = true;
    setDraft("");
    setFailed(undefined);
    setGoing({ text, at: Math.floor(deviceClock() / 1000) });
    try {
      const by = raiser?.post ? { secret: await raiser.post(listing.kind) } : await voice();
      if (!by) throw new Error("not signed");
      const key = by.secret;
      const name = raiser || named ? myName : nameOnScreen(nameLabel(accountOf((await import("@ahand/sdk")).bitsocialAuthorOf(key).publicKey)));
      const said = await listing.say(hand, thread.entry, text, { secret: key, ...(name ? { name } : {}), ...("wallet" in by && by.wallet ? { wallet: by.wallet } : {}), ...(raiser ? { inboxSecret: raiser.inboxSecret } : {}) });
      if (!said.ok) throw new Error(said.detail ?? said.reason);
      setMe((mine) => [...new Set([...mine, said.author])]);
      await again().catch(() => undefined);
    } catch {
      // Not said: the words go back to the field, unless their writer is gone.
      if (!writerGone.current) setDraft((now) => now || text);
      setFailed((why) => why ?? "hand.comments.failed");
    }
    setGoing(undefined);
    busy.current = false;
  }

  const lines: ChatLine[] = [
    ...comments.map((one, index) => ({
      id: one.id,
      mine: raiser ? isRaiser(one) : me.includes(one.author),
      text: one.text,
      at: one.at,
      // One author's comments in a row carry the name once.
      ...(comments[index - 1]?.author === one.author ? {} : whoOf(one)),
    })),
    ...said.map((why) => whyLine(why, accounts, written, speaking)),
  ];
  const writes = thread.open && !silent;
  const body = (
    <>
      {lines.length === 0 && !going ? (
        // The field says it all by itself; with none, the words say why the place is empty.
        writes ? null : <p className="ah-label ah-label--dim m-0">{t("hand.comments.none")}</p>
      ) : (
        <Chat lines={going ? [...lines, { id: "going", mine: true, text: going.text, at: going.at, state: "waiting" as const }] : lines} label={t("hand.comments.title")} their="" peer="other" />
      )}
      {writes ? (
        <div className="flex flex-col gap-2">
          {account && myName ? (
            // As at Send: the press leaves the caret in the field, or the pinned bar comes back and moves the choice from under the finger.
            <div className="flex flex-col gap-1.5" onMouseDown={(event) => event.preventDefault()}>
              <ChipRow
                quiet
                label={t("hand.comments.as")}
                testId={TID.hand.commentAs}
                options={[
                  { key: "own", label: myName, named: true },
                  { key: "none", label: t("shake.name.none") },
                ]}
                selectedKey={named ? "own" : "none"}
                onSelect={(key) => {
                  setChosen(key === "own");
                  setFailed(undefined);
                }}
              />
              <p className="ah-label ah-label--dim m-0" aria-live="polite">
                {t(named ? "hand.comments.as.own" : "hand.comments.as.none")}
              </p>
            </div>
          ) : null}
          {failed ? <ErrorBand what={t(failed)} /> : null}
          <ChatBox value={draft} onChange={setDraft} onSend={() => void send()} busy={going !== undefined} label={t(raiser ? "hand.comments.write" : "hand.comments.ask")} maxLength={MOST} inputTestId={TID.hand.commentInput} sendTestId={TID.hand.commentSend} />
          {asking && ownWindow(wallet) ? <WindowWhy>{t("hand.comments.window")}</WindowWhy> : null}
        </div>
      ) : null}
      <Proof>
        <p className="ah-meta ah-meta--exact m-0 break-all">
          {listing.name} {listing.elsewhere.at} · {thread.entry}
          {[...new Set(comments.map((one) => one.author))].map((author) => ` · ${shortAddress(author as Address)}`)}
          {[...new Set(comments.flatMap((one) => one.account ?? []))].map((one) => ` · ${shortAddress(one)}`)}
        </p>
      </Proof>
    </>
  );
  if (bare)
    return (
      <div className="flex flex-col gap-3" data-testid={TID.hand.comments} data-state={thread.open ? "open" : "closed"}>
        {body}
      </div>
    );
  return (
    <Section rule label={t("hand.comments.title")} testId={TID.hand.comments} state={thread.open ? "open" : "closed"}>
      {body}
    </Section>
  );
}
