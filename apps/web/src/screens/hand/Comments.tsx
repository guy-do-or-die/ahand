import type { HandRef } from "@ahand/deliver";
import { generatePrivateKey } from "viem/accounts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bytesToHex, keccak256, sliceHex, type Address, type Hex } from "viem";

import { config } from "../../config";
import { routeNames } from "../../default-name";
import { t } from "../../i18n";
import { listingOf, refKey, type Comment, type Listing, type Thread } from "../../lists";
import { deviceClock, get, handKey, put } from "../../store/db";
import { TID } from "../../testids";
import { Chat, ChatBox, ErrorBand, Proof, shortAddress, useWords } from "../../ui";

/**
 * What everyone says of a public Hand (src/lists.ts): on the Hand's own page and on its raiser's.
 * It is a place to ask and to think aloud. An answer for the reward goes the private way, and the
 * line over the field says so: words written here can be copied by anyone.
 *
 * Only a public Hand has it. The screens draw this for no other, so no list is ever asked about a
 * Hand that hides something. A Hand no list has, or a list that does not answer, draws nothing.
 *
 * Each comment is shown when its author's signature holds. Authors go by the default name of their
 * key (default-name.ts); the raiser is told by the Hand's own inbox key.
 */

const LISTINGS = (config.lists ?? []).map(listingOf);
/** A thread on screen is asked for again this often. */
const EVERY_MS = 10_000;
/** The longest comment, as the lists' nodes take it (COMMENT_MAX of the SDK). */
const MOST = 1_000;

/** Keys of this tab, for a device that keeps none (a private window). */
const voices = new Map<string, Hex>();

/** The key this device comments with under one Hand; made with its first comment there. */
async function voiceOf(hand: string): Promise<Hex | undefined> {
  return voices.get(hand) ?? (await get("voices", hand).catch(() => undefined))?.secret;
}

async function newVoice(hand: string): Promise<Hex> {
  const secret = generatePrivateKey();
  voices.set(hand, secret);
  await put("voices", { hand, secret }).catch(() => undefined);
  return secret;
}

/** The raiser's own way in: the post's key where it is derived, and the inbox secret that proves who writes. */
export interface AsRaiser {
  inboxSecret: Hex;
  post?: (kind: string) => Promise<Hex>;
}

export function Comments({ hand, inbox, raiser, silent = false }: { hand: HandRef; inbox?: Hex | undefined; raiser?: AsRaiser | undefined; /** Read only: this page is the raiser's and the raiser is not let in yet. */ silent?: boolean }) {
  const [found, setFound] = useState<{ listing: Listing; thread: Thread }>();
  const key = refKey(hand);
  const read = useCallback(async () => {
    for (const listing of LISTINGS) {
      const thread = await listing.thread(hand, inbox).catch(() => undefined);
      if (thread) return { listing, thread };
    }
    return undefined;
  }, [key, inbox]); // `key` carries the Hand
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
  if (!found) return null;
  return <Talk key={key} {...found} hand={hand} raiser={raiser} silent={silent} again={again} />;
}

/** The default name of an author: worked out from their key as an account's is from its address. */
const accountOf = (publicKey: Uint8Array): Address => sliceHex(keccak256(bytesToHex(publicKey)), 12) as Address;

function Talk({ listing, thread, hand, raiser, silent, again }: { listing: Listing; thread: Thread; hand: HandRef; raiser: AsRaiser | undefined; silent: boolean; again: () => Promise<void> }) {
  const another = useWords().routeProofs.another;
  const [draft, setDraft] = useState("");
  const [going, setGoing] = useState<{ text: string; at: number }>();
  const [failed, setFailed] = useState(false);
  // Which comments are this device's own, and so stand on its side: those of this Hand's key, or all of the raiser's to the raiser.
  const [me, setMe] = useState<string>();
  const place = handKey(hand.chainId, hand.core, hand.handId);
  const busy = useRef(false);
  useEffect(() => {
    let live = true;
    if (!raiser) void voiceOf(place).then(async (secret) => secret && live && setMe((await import("@ahand/sdk")).bitsocialAuthorOf(secret).address));
    return () => {
      live = false;
    };
  }, [place, raiser === undefined]);

  const { comments } = thread;
  const names = useMemo(() => routeNames(comments.filter((one) => !one.raiser).map((one) => accountOf(one.publicKey))), [comments]);
  const nameOf = (one: Comment) => {
    if (one.raiser) return t("give.thread.raiser");
    const name = names.get(accountOf(one.publicKey).toLowerCase())!;
    return name.another ? another(name.name) : name.name;
  };

  async function send() {
    const text = draft.trim();
    if (!text || busy.current) return;
    busy.current = true;
    setDraft("");
    setFailed(false);
    setGoing({ text, at: Math.floor(deviceClock() / 1000) });
    const secret = raiser?.post ? await raiser.post(listing.kind) : ((await voiceOf(place)) ?? (await newVoice(place)));
    const said = await listing.say(hand, thread.entry, text, { secret, ...(raiser ? { inboxSecret: raiser.inboxSecret } : {}) }).catch(() => ({ ok: false as const }));
    if (said.ok) {
      setMe(said.author);
      await again().catch(() => undefined);
    } else {
      // Not said: the words go back to the field.
      setDraft((now) => now || text);
      setFailed(true);
    }
    setGoing(undefined);
    busy.current = false;
  }

  const lines = comments.map((one, index) => ({
    id: one.id,
    mine: raiser ? one.raiser : one.author === me,
    text: one.text,
    at: one.at,
    // One author's comments in a row carry the name once.
    ...(comments[index - 1]?.author === one.author ? {} : { who: nameOf(one) }),
  }));
  return (
    <section className="flex flex-col gap-4 border-t border-solid border-[color:var(--ink-a10)] pt-5" aria-labelledby="hand-comments" data-testid={TID.hand.comments} data-open={thread.open}>
      <h2 id="hand-comments" className="m-0 text-[length:var(--fs-card-title)] font-extrabold tracking-[-0.02em]">
        {t("hand.comments.title")}
      </h2>
      <Chat lines={going ? [...lines, { id: "going", mine: true, text: going.text, at: going.at, state: "waiting" as const }] : lines} label={t("hand.comments.title")} their="" peer="other" />
      {comments.length === 0 && !going ? <p className="ah-label ah-label--dim m-0">{t("hand.comments.none")}</p> : null}
      {thread.open && !silent ? (
        <div className="flex flex-col gap-2">
          <p className="ah-label m-0">{t(raiser ? "hand.comments.public" : "hand.comments.howto")}</p>
          {failed ? <ErrorBand what={t("hand.comments.failed")} /> : null}
          <ChatBox value={draft} onChange={setDraft} onSend={() => void send()} busy={going !== undefined} label={t("hand.comments.write")} maxLength={MOST} inputTestId={TID.hand.commentInput} sendTestId={TID.hand.commentSend} />
        </div>
      ) : null}
      <Proof>
        <p className="ah-meta ah-meta--exact m-0 break-all">
          {listing.name} {listing.elsewhere.at} · {thread.entry}
          {[...new Set(comments.map((one) => one.author))].map((author) => ` · ${shortAddress(author as Address)}`)}
        </p>
      </Proof>
    </section>
  );
}
