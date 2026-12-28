import type { Hex } from "viem";

import { walletSaid } from "./said";
import { connectedWallet } from "./state";
import { rejected } from "./useTypedSigner";

export type TextOutcome = { ok: true; signature: Hex } | { ok: false; reason: "no-wallet" | "rejected" | "failed"; said?: string };

/**
 * A plain text signed by the connected account (`personal_sign`), in three places. A name put on a
 * public comment (screens/hand/Comments.tsx): the text is the comment network's own (BSIP-22) and
 * its clients read no typed data. It names its purpose and one comment key, so it is good for nothing
 * else. The account's keys (store/keys.ts), whose signature is a secret, and the word that they changed
 * (store/turn.ts), which is none: both in the shape of EIP-4361, so that a wallet compares the site
 * they name with the one that asks. A Shake, a Give and every permission are typed data
 * (useTypedSigner.ts), which a text can never stand in for.
 */
export async function signText(text: string): Promise<TextOutcome> {
  const wallet = await connectedWallet();
  if (!wallet) return { ok: false, reason: "no-wallet" };
  try {
    return { ok: true, signature: await wallet.signMessage({ account: wallet.account, message: text }) };
  } catch (error) {
    const said = walletSaid(error);
    return { ok: false, reason: rejected(error) ? "rejected" : "failed", ...(said ? { said } : {}) };
  }
}
