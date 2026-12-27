/**
 * A person's own answer waits on their account's shelf, and a link with another answer under the same
 * chat key was opened on this device. Run by by-link.test.ts in a process of its own: it needs a page,
 * since the helper's shelf is read only where a screen of that side is shown.
 */
import { answerWith, CHAIN, client, CORE, raiserInbox, relay, replySecret } from "./relay-fixture";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { newChatKey, sealCopy, storeBlobs } from "@ahand/deliver";
import { copySecretOfCode, copyStoreKeyOf, handCopyKeys, keysTypedData, masterOf, newCopyCode, replyAddressOf } from "@ahand/sdk";
import { expect, test } from "bun:test";
import { toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const ws = globalThis.WebSocket;
GlobalRegistrator.register({ url: "http://127.0.0.1:18300/my/given" });
globalThis.WebSocket = ws;

test("the account's own answer is the one shown, whichever came first", async () => {
  const db = await import("../../src/store/db");
  const { config } = await import("../../src/config");
  const { clientOf } = await import("../../src/chain");
  const { takeCode } = await import("../../src/store/by-link");
  const { arrivedAnswers, useHelpedCopies } = await import("../../src/store/helped");
  const { useHeld } = await import("../../src/screens/give/signed-reply");
  const { forgetAccount, unlock } = await import("../../src/store/keys");
  const { createRoot } = await import("react-dom/client");
  const { createElement } = await import("react");
  (config as { relays: string[] }).relays = [relay.url];
  (clientOf(CHAIN) as unknown as { readContract: unknown }).readContract = client.readContract;
  db.configureDb({ name: `by-link-account-${process.pid}` });

  const signer = generatePrivateKey();
  const me = privateKeyToAccount(signer);
  const chat = newChatKey();
  const hand = { chainId: CHAIN, core: CORE, handId: "7" };
  const record = async (gist: string, by?: Hex) => {
    const { giveLink, signer: giver, salt } = await answerWith(`Rosa mends them\n\n${gist}`, undefined, by);
    return {
      entry: { key: crypto.randomUUID(), to: raiserInbox.pub, chatKey: chat.secret, at: 1_790_000_000, answerSalt: salt, relays: {}, acks: 1, of: 1, tries: 1, deliveredAt: 0, envelope: { v: 1, kind: "give", hand, giveLink, text: "Rosa mends them", replyTo: chat.pub } },
      held: { id: chat.pub.toLowerCase(), hand, giveLink, giver, reply: replyAddressOf(replySecret), hook: "Rosa mends them", gist, at: 1_790_000_000 },
    };
  };
  const turn = toHex(0, { size: 20 });
  const signed = { chainId: CHAIN, core: CORE, raiser: me.address };
  const master = await masterOf(await me.signTypedData(keysTypedData(CHAIN, CORE, me.address)), signed);
  const by = db.ownerKey(CHAIN, CORE, me.address);
  // The second confirmation was given on this device before: its secrets are kept.
  const secrets = { raised: `0x${"8".repeat(64)}`, given: `0x${"9".repeat(64)}` } as const;
  const keep = async () => db.keepCopyKeys(by, secrets, await db.importStoreKey(await copyStoreKeyOf(master)));
  const code = newCopyCode();
  const lay = async (secret: Hex, r: unknown) => expect((await storeBlobs([relay.url], [sealCopy(await handCopyKeys(secret, turn), [{ id: `given:${chat.pub.toLowerCase()}`, k: "given", r }])])).ok).toBe(true);
  await lay(secrets.given, await record("Calle 8, door 3", signer));
  await lay(await copySecretOfCode(code), await record("Pay the man at the corner"));

  let shown: string | undefined;
  createRoot(document.createElement("div")).render(
    createElement(() => {
      useHelpedCopies();
      shown = useHeld(chat.pub)?.gist;
      return null;
    }),
  );
  const until = async (gist: string | undefined) => {
    for (let n = 0; n < 200 && shown !== gist; n++) await Bun.sleep(20);
    expect(shown).toBe(gist);
  };
  expect(await takeCode(code)).toBe("here");
  await until("Pay the man at the corner");

  await keep();
  await unlock(CHAIN, CORE, me.address, async (typed) => ({ ok: true, signature: await me.signTypedData(typed as never) }) as never);
  await until("Calle 8, door 3");
  expect(await db.all("held")).toEqual([]);
  expect(await db.outboxStore().keys()).toEqual([]);
  // With the account's own here, the link brings nothing over it.
  expect(await takeCode(code)).toBe("here");
  await Bun.sleep(100);
  expect(shown).toBe("Calle 8, door 3");

  forgetAccount(me.address);
  await until(undefined);
  expect(arrivedAnswers()).toEqual([]);
}, 30_000);
