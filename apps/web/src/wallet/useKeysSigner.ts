import { useMemo, useState } from "react";
import type { TypedDataDefinition } from "viem";

import type { KeysSigner } from "../store/keys";
import { signText } from "./text";
import { useTypedSigner } from "./useTypedSigner";

/** How the connected account is asked for its keys (store/keys.ts): the text, and the typed data of its first form. `asking`: true while the wallet is being asked. */
export function useKeysSigner(): { sign: KeysSigner; asking: boolean } {
  const typed = useTypedSigner();
  const [asking, setAsking] = useState(false);
  const sign = useMemo<KeysSigner>(
    () => ({
      text: async (text) => {
        setAsking(true);
        return signText(text).finally(() => setAsking(false));
      },
      typed: (message) => typed.sign(message as unknown as TypedDataDefinition),
    }),
    [typed.sign],
  );
  return { sign, asking: asking || typed.asking };
}
