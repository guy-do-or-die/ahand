import { useMemo, useState } from "react";
import type { TypedDataDefinition } from "viem";

import type { KeysSigner } from "../store/keys";
import { signText } from "./text";
import { useTypedSigner } from "./useTypedSigner";

/** How the connected account is asked for its keys (store/keys.ts): the text, and the typed data of its first form. `asking`: true while the wallet is being asked. */
export function useKeysSigner(): { sign: KeysSigner; asking: boolean } {
  const typed = useTypedSigner();
  // Requests still unanswered, as in useTypedSigner.
  const [open, setOpen] = useState(0);
  const sign = useMemo<KeysSigner>(
    () => ({
      text: async (text) => {
        setOpen((n) => n + 1);
        return signText(text).finally(() => setOpen((n) => n - 1));
      },
      typed: (message) => typed.sign(message as unknown as TypedDataDefinition),
    }),
    [typed.sign],
  );
  return { sign, asking: open > 0 || typed.asking };
}
