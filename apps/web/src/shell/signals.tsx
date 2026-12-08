import { CORE_ABI, readLogWindows, readHand } from "@ahand/sdk";
import { getAbiItem, type AbiEvent, type Address, type PublicClient } from "viem";

import { SIGNALS_ABI } from "../screens/object/model";
import { t } from "../i18n";
import { TID } from "../testids";

/**
 * A person's Signals in their sheet, from AHandSignals beside Core: 🙏 the thanked hands they
 * asked through, 🙌 those whose answer was thanked, 👍 what their donations count, 👎 the
 * objections made against them. Each count is what Signals holds; 👍 and 👎 are the square root
 * of whole dollars, as Signals gives them. A hand is a Signal, never a button.
 *
 * Next to 👎 stand the facts of the hands the person raised, read from Core: how many, how many
 * thanked, how many went back. An honest refund then does not read as theft. They stand only when
 * there is a 👎 to read them against, and only in someone else's sheet: they are for a reader
 * judging a person, and a person knows their own hands. In the calm view a row stands only for what is held; the
 * lens shows every row, zeros too.
 */
export const SIGNAL_ROWS = [
  { id: 4n, hand: "🙏", key: "common.person.signals.thank" },
  { id: 3n, hand: "🙌", key: "common.person.signals.give" },
  { id: 5n, hand: "👍", key: "common.person.signals.up" },
  { id: 6n, hand: "👎", key: "common.person.signals.down" },
] as const;

export interface SignalsRead {
  counts: bigint[];
  /** The hands the person raised, as Core keeps them, once there is a 👎 to read them against. */
  facts?: { raised: number; thanked: number; returned: number };
}

const RAISED = getAbiItem({ abi: CORE_ABI, name: "Raised" }) as AbiEvent;

export async function readSignals(client: PublicClient, signals: Address, core: Address, account: Address, fromBlock: bigint, facts: boolean): Promise<SignalsRead> {
  const counts = (await client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "balanceOfBatch", args: [SIGNAL_ROWS.map(() => account), SIGNAL_ROWS.map((row) => row.id)] })) as bigint[];
  if (!facts || (counts[3] ?? 0n) === 0n) return { counts };
  const head = await client.getBlock();
  // Never scan from block 0 on a live chain when deployBlock was not configured.
  if (fromBlock <= 0n && head.number > 10_000n) return { counts };
  const now = Number(head.timestamp);
  const logs = await readLogWindows(client, { fromBlock, toBlock: head.number }, (from, to) => client.getLogs({ address: core, event: RAISED, args: { raiser: account }, fromBlock: from, toBlock: to, strict: true } as never) as unknown as Promise<{ args: { handId: bigint } }[]>);
  const states = await Promise.all(
    logs.map(async (log) => {
      const read = await readHand(client, core, log.args.handId);
      return read.stateAt(now);
    }),
  );
  return { counts, facts: { raised: logs.length, thanked: states.filter((state) => state === "thanked").length, returned: states.filter((state) => state === "refunded").length } };
}

export function signalsShown(read: SignalsRead | undefined, lens: boolean): boolean {
  return lens || (read?.counts.some((count) => count > 0n) ?? false);
}

export function SignalRows({ read, lens }: { read: SignalsRead | undefined; lens: boolean }) {
  return (
    <div data-testid={TID.shell.personSignals} data-value={read?.counts.join(",") ?? ""}>
      {SIGNAL_ROWS.map((row, index) => {
        const count = read?.counts[index];
        if (!lens && !(count && count > 0n)) return null;
        return (
          <div key={row.key} className="flex flex-col gap-1 py-2">
            <div className="ah-person__row">
              <span>
                <span aria-hidden="true" className="mr-2">
                  {row.hand}
                </span>
                {t(row.key)}
              </span>
              <span className="font-extrabold tabular-nums">{count === undefined ? "…" : count.toString()}</span>
            </div>
            {row.id === 6n && read?.facts ? <span className="ah-label">{t("common.person.signals.facts", { raised: read.facts.raised, thanked: read.facts.thanked, returned: read.facts.returned })}</span> : null}
          </div>
        );
      })}
    </div>
  );
}
