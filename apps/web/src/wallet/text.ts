import type { Hex } from "viem";

import { walletSaid } from "./said";
import { connectedWallet } from "./state";
import { rejected } from "./useTypedSigner";

export type TextOutcome = { ok: true; signature: Hex } | { ok: false; reason: "no-wallet" | "rejected" | "failed"; said?: string };

/**
 * A plain text signed by the connected account (`personal_sign`), in two places. A name put on a
 * public comment (screens/hand/Comments.tsx): the text is the comment network's own (BSIP-22) and
 * its clients read no typed data. It names its purpose and one comment key, so it is good for nothing
 * else. And the second confirmation of the account's copies (store/copies.ts `askSecond`), which is a
 * secret and in the shape of EIP-4361, so that a wallet compares the site it names with the one that
 * asks. A Shake, a Give, the keys and every permission are typed data (useTypedSigner.ts), which a
 * text can never stand in for.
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
